import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Search,
  Play,
  Loader2,
  Copy,
  Check,
  Lock,
  Sparkles,
  Download,
  Globe,
  Terminal,
  Wrench,
  Bot,
  ShoppingBag,
  Shield,
  Server,
  AlertCircle,
  LayoutGrid,
  X,
  ArrowRight,
  Code2,
  ChevronDown,
  RotateCcw,
  Smartphone,
} from 'lucide-react';
import { downloadFile } from '../lib/download';

interface FieldOption {
  value: string;
  label: string;
}

interface FeatureField {
  name: string;
  label: string;
  type: 'text' | 'url' | 'textarea' | 'select' | 'number';
  required?: boolean;
  placeholder?: string;
  defaultValue?: string;
  options?: FieldOption[];
}

interface FeatureItem {
  id: string;
  categoryId: string;
  name: string;
  command: string;
  aliases: string[];
  description: string;
  access: 'public' | 'admin' | 'owner';
  methods: Array<'GET' | 'POST'>;
  defaultMethod: 'GET' | 'POST';
  fields: FeatureField[];
  specialRenderer?: string | null;
}

interface FeatureCategory {
  id: string;
  label: string;
  subtitle: string;
  accent: string;
  count: number;
  features: FeatureItem[];
}

interface CatalogResponse {
  categories: FeatureCategory[];
  totalCategories: number;
  totalFeatures: number;
  prefix: string;
  isAdmin: boolean;
  viewerRole: 'admin' | 'user' | 'guest';
}

interface RunResultMedia {
  type: string;
  mimeType: string;
  fileName: string;
  size: number;
  dataUrl: string;
  downloadUrl?: string;
}

interface FeatureRunState {
  loading: boolean;
  status?: number;
  ok?: boolean;
  method?: 'GET' | 'POST';
  command?: string;
  durationMs?: number;
  reply?: string;
  error?: string;
  media?: RunResultMedia | null;
  buttons?: Array<string | { label?: string; text?: string; id?: string }>;
  rawJson?: string;
  viewMode: 'visual' | 'json';
}

const CATEGORY_ICONS: Record<string, typeof Sparkles> = {
  entertainment: Sparkles,
  mockups: Smartphone,
  downloader: Download,
  utilities: Wrench,
  productivity: Bot,
  system: Terminal,
  business: ShoppingBag,
  administration: Shield,
  dashboard: Server,
};

function isSafeMediaSrc(url: string | undefined | null): boolean {
  if (!url) return false;
  return (
    url.startsWith('/api/') ||
    url.startsWith('data:image/') ||
    url.startsWith('data:video/') ||
    url.startsWith('data:audio/') ||
    url.startsWith('https://') ||
    url.startsWith('http://')
  );
}

function buildEndpointPreview(
  feature: FeatureItem,
  method: 'GET' | 'POST',
  values: Record<string, string>
): string {
  const base = `/api/features/run/${feature.id}`;
  if (method === 'GET') {
    const qs = new URLSearchParams();
    for (const f of feature.fields) {
      const v = values[f.name] ?? '';
      if (v !== '') qs.set(f.name, v.slice(0, 60));
    }
    const q = qs.toString();
    return q ? `${base}?${q}` : base;
  }
  return base;
}

function accessLabel(access: FeatureItem['access']): string {
  if (access === 'owner') return 'Owner';
  if (access === 'admin') return 'Admin';
  return 'Umum';
}

interface FiturNearaViewProps {
  authToken?: string | null;
}

export function FiturNearaView({ authToken }: FiturNearaViewProps) {
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  // Category & filter state: 'all' shows all categories, any categoryId shows only that category
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [accessFilter, setAccessFilter] = useState<'all' | 'public' | 'privileged'>('all');

  // Focused tester modal/sheet state
  const [activeFeatureId, setActiveFeatureId] = useState<string | null>(null);
  const [showApiDetails, setShowApiDetails] = useState(false);

  const [fieldValues, setFieldValues] = useState<Record<string, Record<string, string>>>({});
  const [selectedMethods, setSelectedMethods] = useState<Record<string, 'GET' | 'POST'>>({});
  const [results, setResults] = useState<Record<string, FeatureRunState>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const contentTopRef = useRef<HTMLDivElement | null>(null);

  const authHeaders = useMemo(() => {
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    return headers;
  }, [authToken]);

  const loadCatalog = useCallback(async () => {
    setLoadingCatalog(true);
    setCatalogError(null);
    try {
      const res = await fetch('/api/features/catalog', { headers: authHeaders });
      const json = (await res.json()) as CatalogResponse & { error?: string };
      if (!res.ok) throw new Error(json.error || 'Gagal memuat daftar fitur.');
      setCatalog(json);

      setFieldValues((prev) => {
        const next = { ...prev };
        for (const cat of json.categories) {
          for (const feat of cat.features) {
            if (!next[feat.id]) {
              const vals: Record<string, string> = {};
              for (const f of feat.fields) {
                vals[f.name] = f.defaultValue ?? '';
              }
              next[feat.id] = vals;
            }
          }
        }
        return next;
      });
      setSelectedMethods((prev) => {
        const next = { ...prev };
        for (const cat of json.categories) {
          for (const feat of cat.features) {
            if (!next[feat.id]) next[feat.id] = feat.defaultMethod;
          }
        }
        return next;
      });
    } catch (err) {
      setCatalogError(err instanceof Error ? err.message : 'Gagal memuat katalog fitur.');
    } finally {
      setLoadingCatalog(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  // Close tester modal on Escape and lock body scroll cleanly
  useEffect(() => {
    if (!activeFeatureId) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveFeatureId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [activeFeatureId]);

  const copyText = useCallback((key: string, text: string) => {
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedKey(key);
        window.setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1500);
      })
      .catch(() => {});
  }, []);

  const handleSelectCategory = useCallback((catId: string) => {
    setSelectedCategory(catId);
    // Gentle scroll to top of catalog list on desktop/mobile when switching categories
    contentTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const resetFilters = useCallback(() => {
    setSelectedCategory('all');
    setQuery('');
    setAccessFilter('all');
  }, []);

  // Counts per category respecting accessFilter and query
  const categoryCounts = useMemo(() => {
    if (!catalog) return { total: 0, byId: {} as Record<string, number> };
    const q = query.trim().toLowerCase();
    const byId: Record<string, number> = {};
    let total = 0;

    for (const cat of catalog.categories) {
      const count = cat.features.filter((f) => {
        if (accessFilter === 'public' && f.access !== 'public') return false;
        if (accessFilter === 'privileged' && f.access === 'public') return false;
        if (!q) return true;
        return (
          f.name.toLowerCase().includes(q) ||
          f.command.toLowerCase().includes(q) ||
          f.description.toLowerCase().includes(q) ||
          f.aliases.some((a) => a.toLowerCase().includes(q)) ||
          cat.label.toLowerCase().includes(q)
        );
      }).length;
      byId[cat.id] = count;
      total += count;
    }

    return { total, byId };
  }, [accessFilter, catalog, query]);

  // Visible categories based strictly on selectedCategory ('all' vs single category)
  const visibleCategories = useMemo(() => {
    if (!catalog) return [];
    const q = query.trim().toLowerCase();
    return catalog.categories
      .filter((cat) => selectedCategory === 'all' || cat.id === selectedCategory)
      .map((cat) => {
        const features = cat.features.filter((f) => {
          if (accessFilter === 'public' && f.access !== 'public') return false;
          if (accessFilter === 'privileged' && f.access === 'public') return false;
          if (!q) return true;
          return (
            f.name.toLowerCase().includes(q) ||
            f.command.toLowerCase().includes(q) ||
            f.description.toLowerCase().includes(q) ||
            f.aliases.some((a) => a.toLowerCase().includes(q)) ||
            cat.label.toLowerCase().includes(q)
          );
        });
        return { ...cat, features };
      })
      .filter((cat) => cat.features.length > 0);
  }, [accessFilter, catalog, query, selectedCategory]);

  const totalVisibleFeatures = useMemo(
    () => visibleCategories.reduce((acc, cat) => acc + cat.features.length, 0),
    [visibleCategories]
  );

  const activeFeature = useMemo(() => {
    if (!catalog || !activeFeatureId) return null;
    for (const cat of catalog.categories) {
      const found = cat.features.find((f) => f.id === activeFeatureId);
      if (found) return { feature: found, category: cat };
    }
    return null;
  }, [activeFeatureId, catalog]);

  const runFeature = async (feature: FeatureItem) => {
    const method = selectedMethods[feature.id] || feature.defaultMethod;
    const vals = fieldValues[feature.id] || {};
    setResults((prev) => ({
      ...prev,
      [feature.id]: {
        ...(prev[feature.id] || { viewMode: 'visual' }),
        loading: true,
        error: undefined,
      },
    }));

    try {
      let url = `/api/features/run/${encodeURIComponent(feature.id)}`;
      const init: RequestInit = {
        method,
        headers: { ...authHeaders },
      };

      if (method === 'GET') {
        const qs = new URLSearchParams();
        for (const f of feature.fields) {
          qs.set(f.name, vals[f.name] ?? '');
        }
        const qStr = qs.toString();
        if (qStr) url += `?${qStr}`;
      } else {
        (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
        const body: Record<string, string> = {};
        for (const f of feature.fields) {
          body[f.name] = vals[f.name] ?? '';
        }
        init.body = JSON.stringify(body);
      }

      const res = await fetch(url, init);
      const json = await res.json();
      setResults((prev) => ({
        ...prev,
        [feature.id]: {
          loading: false,
          status: res.status,
          ok: res.ok && json.ok !== false,
          method,
          command: json.command || `${catalog?.prefix || '.'}${feature.command}`,
          durationMs: json.durationMs,
          reply: json.reply,
          error: json.error,
          media: json.media || null,
          buttons: Array.isArray(json.buttons) ? json.buttons : [],
          rawJson: JSON.stringify(
            {
              ...json,
              media: json.media
                ? {
                    ...json.media,
                    dataUrl:
                      typeof json.media.dataUrl === 'string' && json.media.dataUrl.startsWith('data:')
                        ? `${json.media.dataUrl.slice(0, 64)}... (${json.media.size || 0} bytes)`
                        : json.media.dataUrl,
                  }
                : null,
            },
            null,
            2
          ),
          viewMode: prev[feature.id]?.viewMode || 'visual',
        },
      }));
    } catch (err) {
      setResults((prev) => ({
        ...prev,
        [feature.id]: {
          loading: false,
          status: 0,
          ok: false,
          method,
          error: err instanceof Error ? err.message : 'Gagal menghubungi server.',
          viewMode: 'visual',
        },
      }));
    }
  };

  if (loadingCatalog) {
    return (
      <div className="space-y-5 animate-panel-in">
        <div className="h-24 rounded-xl bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-5">
          <div className="hidden lg:block h-80 rounded-xl bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 animate-pulse" />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="h-36 rounded-xl bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 animate-pulse"
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (catalogError || !catalog) {
    return (
      <div className="max-w-lg mx-auto my-10 p-6 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 text-center space-y-3">
        <AlertCircle className="w-6 h-6 text-red-600 dark:text-red-400 mx-auto" />
        <p className="text-sm font-medium text-red-700 dark:text-red-300">
          {catalogError || 'Katalog fitur belum tersedia.'}
        </p>
        <button
          type="button"
          onClick={() => void loadCatalog()}
          className="px-4 py-2 text-xs font-medium rounded-lg bg-red-600 text-white hover:bg-red-700 cursor-pointer"
        >
          Muat Ulang
        </button>
      </div>
    );
  }

  const hasActiveFilter = selectedCategory !== 'all' || query.trim() !== '' || accessFilter !== 'all';

  return (
    <div ref={contentTopRef} className="space-y-4 sm:space-y-5 animate-panel-in scroll-mt-16">
      {/* Compact Header & Search Toolbar */}
      <section className="space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h1 className="font-display text-2xl sm:text-[28px] font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
              Fitur Neara
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Pilih kategori atau lihat semua, lalu tekan <strong className="font-semibold text-slate-800 dark:text-slate-200">Coba Fitur</strong> untuk langsung mencoba dari web atau salin perintah WhatsApp.
            </p>
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap shrink-0">
            {catalog.totalCategories} kategori · {catalog.totalFeatures} fitur · Akses{' '}
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              {catalog.isAdmin ? 'Admin' : catalog.viewerRole === 'user' ? 'User' : 'Publik'}
            </span>
          </div>
        </div>

        {/* Search & Access Controls */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari fitur atau perintah (misal: .tiktok, .qc, .calc)..."
              className="w-full min-h-[42px] pl-10 pr-9 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11191D] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#0F766E] dark:focus:border-[#2DD4BF]"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  searchInputRef.current?.focus();
                }}
                aria-label="Hapus pencarian"
                className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div
            className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-[#11191D] p-1 shrink-0"
            role="tablist"
            aria-label="Filter akses fitur"
          >
            {[
              { id: 'all' as const, label: 'Semua' },
              { id: 'public' as const, label: 'Umum' },
              { id: 'privileged' as const, label: 'Admin' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={accessFilter === opt.id}
                onClick={() => setAccessFilter(opt.id)}
                className={`flex-1 sm:flex-none min-h-[34px] px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  accessFilter === opt.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Mobile / Tablet Horizontal Category Tabs */}
        <div
          className="flex lg:hidden items-center gap-2 overflow-x-auto no-scrollbar pb-1 -mx-3.5 px-3.5 sm:-mx-6 sm:px-6"
          role="tablist"
          aria-label="Pilih kategori fitur"
        >
          <button
            type="button"
            role="tab"
            aria-selected={selectedCategory === 'all'}
            onClick={() => handleSelectCategory('all')}
            className={`inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              selectedCategory === 'all'
                ? 'bg-[#0F766E] dark:bg-[#14B8A6] text-white border-[#0F766E] dark:border-[#14B8A6]'
                : 'bg-white dark:bg-[#11191D] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>Semua</span>
            <span
              className={`font-mono text-[11px] tabular-nums ${
                selectedCategory === 'all' ? 'text-white/85' : 'text-slate-400 dark:text-slate-500'
              }`}
            >
              {categoryCounts.total}
            </span>
          </button>

          {catalog.categories.map((cat) => {
            const Icon = CATEGORY_ICONS[cat.id] || Wrench;
            const active = selectedCategory === cat.id;
            const cnt = categoryCounts.byId[cat.id] ?? cat.count;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleSelectCategory(cat.id)}
                className={`inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0F766E] dark:bg-[#14B8A6] text-white border-[#0F766E] dark:border-[#14B8A6]'
                    : 'bg-white dark:bg-[#11191D] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{cat.label}</span>
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    active ? 'text-white/85' : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {cnt}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Main Split: Sticky Category Sidebar (Windows/Desktop) + Clean Feature Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-6 items-start">
        {/* Desktop Category Sidebar */}
        <aside
          className="hidden lg:block sticky top-[76px] space-y-1"
          aria-label="Daftar kategori"
        >
          <p className="px-3 pb-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
            Kategori
          </p>

          <button
            type="button"
            onClick={() => handleSelectCategory('all')}
            aria-current={selectedCategory === 'all' ? 'true' : undefined}
            className={`w-full px-3 py-2.5 rounded-lg flex items-center justify-between gap-2 text-left text-sm transition-colors cursor-pointer ${
              selectedCategory === 'all'
                ? 'bg-[#0F766E] dark:bg-[#14B8A6] text-white font-semibold'
                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/70 font-medium'
            }`}
          >
            <span className="inline-flex items-center gap-2.5 min-w-0 truncate">
              <LayoutGrid className="w-4 h-4 shrink-0" />
              <span className="truncate">Semua Kategori</span>
            </span>
            <span
              className={`font-mono text-xs tabular-nums shrink-0 ${
                selectedCategory === 'all' ? 'text-white/85' : 'text-slate-400 dark:text-slate-500'
              }`}
            >
              {categoryCounts.total}
            </span>
          </button>

          <div className="pt-1 space-y-0.5">
            {catalog.categories.map((cat) => {
              const Icon = CATEGORY_ICONS[cat.id] || Wrench;
              const active = selectedCategory === cat.id;
              const cnt = categoryCounts.byId[cat.id] ?? cat.count;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => handleSelectCategory(cat.id)}
                  aria-current={active ? 'true' : undefined}
                  className={`w-full px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-left text-sm transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#0F766E] dark:bg-[#14B8A6] text-white font-semibold'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/70 font-medium'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5 min-w-0 truncate">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{cat.label}</span>
                  </span>
                  <span
                    className={`font-mono text-xs tabular-nums shrink-0 ${
                      active ? 'text-white/85' : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {cnt}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Feature Listing Column */}
        <div className="min-w-0 space-y-7">
          {/* Result context bar */}
          <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
            <span className="truncate">
              Menampilkan{' '}
              <strong className="font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                {totalVisibleFeatures}
              </strong>{' '}
              fitur
              {selectedCategory === 'all'
                ? ' dari semua kategori'
                : ` di ${catalog.categories.find((c) => c.id === selectedCategory)?.label || 'kategori'}`}
            </span>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] dark:text-[#2DD4BF] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            )}
          </div>

          {visibleCategories.length === 0 ? (
            <div className="py-16 px-6 text-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11191D] space-y-3">
              <Search className="w-6 h-6 text-slate-400 mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  Fitur tidak ditemukan
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {query
                    ? `Tidak ada hasil untuk "${query}" pada filter saat ini.`
                    : 'Belum ada fitur pada kategori dan akses yang dipilih.'}
                </p>
              </div>
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#0F766E] dark:bg-[#14B8A6] text-white hover:bg-[#0D5E58] dark:hover:bg-[#0D9488] cursor-pointer"
              >
                Lihat Semua Fitur
              </button>
            </div>
          ) : (
            visibleCategories.map((cat) => {
              const Icon = CATEGORY_ICONS[cat.id] || Wrench;
              return (
                <section key={cat.id} className="space-y-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4.5 h-4.5 text-[#0F766E] dark:text-[#2DD4BF] shrink-0" />
                      <div className="min-w-0">
                        <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white leading-snug">
                          {cat.label}
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {cat.subtitle}
                        </p>
                      </div>
                    </div>
                    <span className="font-mono text-xs tabular-nums text-slate-400 dark:text-slate-500 shrink-0 pt-1">
                      {cat.features.length} fitur
                    </span>
                  </div>

                  {/* Single-elevation clean 2-col desktop / 1-col mobile grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {cat.features.map((feat) => {
                      const locked = feat.access !== 'public' && !catalog.isAdmin;
                      const waCmd = `${catalog.prefix}${feat.command}`;
                      const hasResult = Boolean(results[feat.id] && !results[feat.id].loading);

                      return (
                        <article
                          key={feat.id}
                          onClick={() => {
                            setActiveFeatureId(feat.id);
                            setShowApiDetails(false);
                          }}
                          className="group flex flex-col justify-between gap-3.5 p-4 rounded-xl bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 hover:border-[#0F766E]/55 dark:hover:border-[#2DD4BF]/50 transition-colors cursor-pointer"
                        >
                          <div className="space-y-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <h3 className="font-display text-[15.5px] font-semibold text-slate-900 dark:text-white leading-snug group-hover:text-[#0F766E] dark:group-hover:text-[#2DD4BF] transition-colors">
                                {feat.name}
                              </h3>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  copyText(`cmd-${feat.id}`, waCmd);
                                }}
                                title={`Salin perintah ${waCmd}`}
                                aria-label={`Salin perintah ${waCmd}`}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md font-mono text-[11.5px] font-medium text-[#0F766E] dark:text-[#2DD4BF] bg-slate-100 dark:bg-slate-800/80 hover:bg-slate-200/80 dark:hover:bg-slate-700/80 transition-colors shrink-0 cursor-pointer"
                              >
                                {copiedKey === `cmd-${feat.id}` ? (
                                  <>
                                    <Check className="w-3 h-3" />
                                    <span>Disalin</span>
                                  </>
                                ) : (
                                  <span>{waCmd}</span>
                                )}
                              </button>
                            </div>

                            <p className="text-[13px] leading-relaxed text-slate-600 dark:text-slate-400 line-clamp-2">
                              {feat.description}
                            </p>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800/80">
                            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 min-w-0 truncate">
                              {locked && <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                              <span>{accessLabel(feat.access)}</span>
                              {feat.aliases.length > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="truncate">
                                    {feat.aliases.slice(0, 2).map((a) => `${catalog.prefix}${a}`).join(', ')}
                                  </span>
                                </>
                              )}
                              {hasResult && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span
                                    className={
                                      results[feat.id].ok
                                        ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                        : 'text-red-600 dark:text-red-400 font-medium'
                                    }
                                  >
                                    {results[feat.id].ok ? 'Ada hasil' : 'Gagal'}
                                  </span>
                                </>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setActiveFeatureId(feat.id);
                                setShowApiDetails(false);
                              }}
                              className="inline-flex items-center gap-1 py-1 pl-2 -mr-1 text-xs font-semibold text-[#0F766E] dark:text-[#2DD4BF] whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <span>{locked ? 'Info' : 'Coba Fitur'}</span>
                              <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              );
            })
          )}
        </div>
      </div>

      {/* Focused Feature Tester Drawer / Sheet (portaled to body so always centered in viewport) */}
      {activeFeature && typeof document !== 'undefined' && createPortal((() => {
        const { feature: feat, category: cat } = activeFeature;
        const method = selectedMethods[feat.id] || feat.defaultMethod;
        const vals = fieldValues[feat.id] || {};
        const resState = results[feat.id];
        const locked = feat.access !== 'public' && !catalog.isAdmin;
        const waCmd = `${catalog.prefix}${feat.command}`;
        const endpointPreview = buildEndpointPreview(feat, method, vals);

        return (
          <div
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-0 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="feature-modal-title"
            onClick={() => setActiveFeatureId(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-2xl max-h-[92dvh] sm:max-h-[88dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden animate-panel-in"
            >
              {/* Sticky Sheet Header */}
              <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 shrink-0">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>{cat.label}</span>
                    <span aria-hidden="true">·</span>
                    <span>{accessLabel(feat.access)}</span>
                  </div>
                  <h2
                    id="feature-modal-title"
                    className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-white leading-tight"
                  >
                    {feat.name}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveFeatureId(null)}
                  aria-label="Tutup jendela fitur"
                  className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors shrink-0 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Scrollable Sheet Body */}
              <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5 space-y-5">
                <div className="space-y-2.5">
                  <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                    {feat.description}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-slate-500 dark:text-slate-400">
                    <button
                      type="button"
                      onClick={() => copyText(`modal-cmd-${feat.id}`, waCmd)}
                      className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg font-mono font-semibold text-[#0F766E] dark:text-[#2DD4BF] bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                    >
                      {copiedKey === `modal-cmd-${feat.id}` ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Disalin: {waCmd}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Salin {waCmd}</span>
                        </>
                      )}
                    </button>
                    {feat.aliases.length > 0 && (
                      <span>
                        Alias: {feat.aliases.map((a) => `${catalog.prefix}${a}`).join(', ')}
                      </span>
                    )}
                  </div>
                </div>

                {/* Form Inputs */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!locked && !resState?.loading) void runFeature(feat);
                  }}
                  className="space-y-4"
                >
                  {feat.fields.length > 0 && (
                    <div
                      className={`grid gap-3.5 ${
                        feat.fields.length >= 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
                      }`}
                    >
                      {feat.fields.map((field) => {
                        const val = vals[field.name] ?? '';
                        const inputBase =
                          'w-full min-h-[44px] px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1114] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#0F766E] dark:focus:border-[#2DD4BF] disabled:opacity-60';

                        return (
                          <label
                            key={field.name}
                            className={`block space-y-1.5 ${
                              field.type === 'textarea' && feat.fields.length >= 2
                                ? 'sm:col-span-2'
                                : ''
                            }`}
                          >
                            <span className="flex items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                              <span className="inline-flex items-center gap-1.5">
                                {field.type === 'url' && (
                                  <Globe className="w-3.5 h-3.5 text-slate-400" />
                                )}
                                {field.label}
                              </span>
                              {field.required && (
                                <span className="text-[11px] text-slate-400 dark:text-slate-500">
                                  Wajib
                                </span>
                              )}
                            </span>

                            {field.type === 'select' ? (
                              <select
                                value={val}
                                disabled={locked}
                                onChange={(e) =>
                                  setFieldValues((prev) => ({
                                    ...prev,
                                    [feat.id]: {
                                      ...(prev[feat.id] || {}),
                                      [field.name]: e.target.value,
                                    },
                                  }))
                                }
                                className={inputBase}
                              >
                                {(field.options || []).map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            ) : field.type === 'textarea' ? (
                              <textarea
                                rows={3}
                                value={val}
                                disabled={locked}
                                placeholder={field.placeholder}
                                onChange={(e) =>
                                  setFieldValues((prev) => ({
                                    ...prev,
                                    [feat.id]: {
                                      ...(prev[feat.id] || {}),
                                      [field.name]: e.target.value,
                                    },
                                  }))
                                }
                                className={`${inputBase} resize-y`}
                              />
                            ) : (
                              <input
                                type={
                                  field.type === 'url'
                                    ? 'url'
                                    : field.type === 'number'
                                      ? 'number'
                                      : 'text'
                                }
                                value={val}
                                disabled={locked}
                                placeholder={field.placeholder}
                                onChange={(e) =>
                                  setFieldValues((prev) => ({
                                    ...prev,
                                    [feat.id]: {
                                      ...(prev[feat.id] || {}),
                                      [field.name]: e.target.value,
                                    },
                                  }))
                                }
                                className={`${inputBase} ${field.type === 'url' ? 'font-mono text-xs' : ''}`}
                              />
                            )}
                          </label>
                        );
                      })}
                    </div>
                  )}

                  {locked && (
                    <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2.5">
                      <Lock className="w-4 h-4 text-slate-400 shrink-0" />
                      <span>
                        Fitur ini khusus {accessLabel(feat.access)}. Login sebagai Admin di Panel Hosting untuk mengujinya langsung.
                      </span>
                    </div>
                  )}

                  <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowApiDetails((v) => !v)}
                      className="inline-flex items-center justify-center sm:justify-start gap-1.5 min-h-[40px] px-2 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <Code2 className="w-3.5 h-3.5" />
                      <span>Opsi API</span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${
                          showApiDetails ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    <button
                      type="submit"
                      disabled={locked || Boolean(resState?.loading)}
                      className={`inline-flex items-center justify-center gap-2 min-h-[44px] px-6 py-2.5 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                        locked
                          ? 'bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                          : 'bg-[#0F766E] hover:bg-[#0D5E58] dark:bg-[#14B8A6] dark:hover:bg-[#0D9488] text-white cursor-pointer'
                      }`}
                    >
                      {resState?.loading ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Memproses...</span>
                        </>
                      ) : locked ? (
                        <>
                          <Lock className="w-4 h-4" />
                          <span>Khusus {accessLabel(feat.access)}</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-4 h-4" />
                          <span>Jalankan</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>

                {/* Collapsible Developer API Options */}
                {showApiDetails && (
                  <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#0B1114] border border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        Metode & Endpoint
                      </span>
                      {feat.methods.length > 1 && (
                        <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11191D] p-0.5">
                          {feat.methods.map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() =>
                                setSelectedMethods((prev) => ({ ...prev, [feat.id]: m }))
                              }
                              className={`px-2.5 py-1 text-[11px] font-mono font-bold rounded cursor-pointer ${
                                method === m
                                  ? 'bg-[#0F766E] dark:bg-[#14B8A6] text-white'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {m}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11191D] px-3 py-2">
                      <span className="font-mono text-[11px] font-bold text-slate-500 dark:text-slate-400 shrink-0">
                        {method}
                      </span>
                      <code className="font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate flex-1">
                        {endpointPreview}
                      </code>
                      <button
                        type="button"
                        onClick={() =>
                          copyText(
                            `ep-${feat.id}`,
                            `${window.location.origin}${endpointPreview}`
                          )
                        }
                        className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
                        aria-label="Salin endpoint"
                      >
                        {copiedKey === `ep-${feat.id}` ? (
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {/* Result Panel */}
                {resState && !resState.loading && (
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3 animate-panel-in">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-semibold text-slate-800 dark:text-slate-100">
                          Hasil
                        </span>
                        <span
                          className={`font-semibold ${
                            resState.ok
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {resState.ok ? 'Berhasil' : 'Gagal'}
                        </span>
                        {typeof resState.durationMs === 'number' && (
                          <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                            · {resState.durationMs} ms
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        {resState.rawJson && showApiDetails && (
                          <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1114] p-0.5">
                            {(['visual', 'json'] as const).map((vm) => (
                              <button
                                key={vm}
                                type="button"
                                onClick={() =>
                                  setResults((prev) => ({
                                    ...prev,
                                    [feat.id]: { ...prev[feat.id], viewMode: vm },
                                  }))
                                }
                                className={`px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                                  resState.viewMode === vm
                                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {vm === 'visual' ? 'Tampilan' : 'JSON'}
                              </button>
                            ))}
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            copyText(
                              `res-${feat.id}`,
                              resState.viewMode === 'json' && showApiDetails
                                ? resState.rawJson || ''
                                : resState.reply || resState.error || ''
                            )
                          }
                          className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11191D] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          {copiedKey === `res-${feat.id}` ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-500" />
                              <span>Disalin</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>Salin</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    {resState.viewMode === 'json' && showApiDetails && resState.rawJson ? (
                      <pre className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#0B1114] border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words max-h-80 overflow-y-auto">
                        {resState.rawJson}
                      </pre>
                    ) : (
                      <div className="space-y-3">
                        {resState.error && (
                          <p className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs font-medium text-red-700 dark:text-red-300">
                            {resState.error}
                          </p>
                        )}

                        {resState.media && isSafeMediaSrc(resState.media.dataUrl) && (
                          <div className="space-y-2.5">
                            {(resState.media.type === 'image' ||
                              resState.media.type === 'sticker') && (
                              <img
                                src={resState.media.dataUrl}
                                alt={resState.media.fileName || feat.name}
                                className={`rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 ${
                                  resState.media.type === 'sticker'
                                    ? 'w-44 h-44 object-contain'
                                    : 'max-h-[420px] w-full sm:w-auto object-contain'
                                }`}
                              />
                            )}
                            {resState.media.type === 'video' && (
                              <video
                                src={resState.media.dataUrl}
                                controls
                                className="max-h-72 w-full rounded-xl border border-slate-200 dark:border-slate-700"
                              />
                            )}
                            {resState.media.type === 'audio' && (
                              <audio src={resState.media.dataUrl} controls className="w-full" />
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                void downloadFile(
                                  resState.media!.downloadUrl || resState.media!.dataUrl,
                                  resState.media!.fileName || `${feat.id}.png`
                                )
                              }
                              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1114] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>
                                Unduh {resState.media.fileName} (
                                {(Math.max(1, resState.media.size || 0) / 1024).toFixed(1)} KB)
                              </span>
                            </button>
                          </div>
                        )}

                        {resState.reply && (
                          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#0B1114] border border-slate-200 dark:border-slate-800 text-sm leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words">
                            {resState.reply}
                          </div>
                        )}

                        {Array.isArray(resState.buttons) && resState.buttons.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {resState.buttons.slice(0, 8).map((b, i) => {
                              const label =
                                typeof b === 'string'
                                  ? b
                                  : b.label || b.text || b.id || `Opsi ${i + 1}`;
                              return (
                                <span
                                  key={`${feat.id}-btn-${i}`}
                                  className="text-xs text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2.5 py-1 rounded-md"
                                >
                                  {label}
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })(), document.body)}
    </div>
  );
}
