import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  LayoutDashboard,
  Smartphone,
  Terminal,
  ShoppingBag,
  Puzzle,
  Users,
  FolderCode,
  SlidersHorizontal,
  Sun,
  Moon,
  Menu,
  X,
  Download,
  Search,
  MessageSquareText,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Server,
  LogOut,
  Link2,
  Eye,
  Pause,
  Play,
  Layers,
} from 'lucide-react';
import type { BotState, FaqRule, NavSection } from './types';
import { OverviewView } from './components/OverviewView';
import { WhatsAppPanelView } from './components/WhatsAppPanelView';
import { TerminalView, type ChatMessage } from './components/TerminalView';
import { BusinessView } from './components/BusinessView';
import { PluginsView } from './components/PluginsView';
import { AccessView } from './components/AccessView';
import { SettingsView, type SettingsTab } from './components/SettingsView';
import { FilesView } from './components/FilesView';
import { PreviewView } from './components/PreviewView';
import { FiturNearaView } from './components/FiturNearaView';
import { SignatureView } from './components/SignatureView';
import { LiveSessionPage } from './components/LiveSessionPage';
import { PanelHostingView, type PanelAuthBootstrap } from './components/panel/PanelHostingView';
import { downloadFile } from './lib/download';
import { adminFetch, setAdminToken } from './lib/adminFetch';

function getActiveSessionId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = new URLSearchParams(window.location.search).get('session');
    return val && val.trim() ? val.trim().toUpperCase() : null;
  } catch {
    return null;
  }
}

function isPanelOnlyUrl(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('mode') === 'panel' || window.location.pathname.toLowerCase().startsWith('/panel');
  } catch {
    return false;
  }
}

interface NavGroup {
  title: string;
  items: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Utama',
    items: [
      { id: 'overview', label: 'Ringkasan', icon: LayoutDashboard },
      { id: 'signature', label: 'Neara Signature', icon: Sparkles },
      { id: 'whatsapp', label: 'Panel WhatsApp', icon: Smartphone },
      { id: 'terminal', label: 'Terminal Bot', icon: Terminal },
    ],
  },
  {
    title: 'Operasional',
    items: [
      { id: 'panel', label: 'Panel Hosting', icon: Server },
      { id: 'business', label: 'Bisnis & Toko', icon: ShoppingBag },
      { id: 'plugins', label: 'Manajemen Plugin', icon: Puzzle },
      { id: 'access', label: 'Owner & Akses', icon: Users },
    ],
  },
  {
    title: 'Konfigurasi',
    items: [
      { id: 'settings', label: 'Pengaturan Bot', icon: SlidersHorizontal },
      { id: 'files', label: 'File & Editor', icon: FolderCode },
      { id: 'preview', label: 'Preview', icon: Eye },
      { id: 'features', label: 'Fitur Neara', icon: Layers },
    ],
  },
];

const NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

export default function App() {
  // Keep panel & admin session strictly in React/JS memory (never persisted to storage)
  const [panelSession, setPanelSession] = useState<PanelAuthBootstrap | null>(null);
  const [state, setState] = useState<BotState | null>(null);
  const [section, setSection] = useState<NavSection>(() => (isPanelOnlyUrl() ? 'panel' : 'overview'));
  const [guestView, setGuestView] = useState<'panel' | 'features'>('panel');
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('neara-theme') === 'dark';
    } catch {
      return false;
    }
  });
  const [syncPaused, setSyncPaused] = useState(false);
  const [connStatus, setConnStatus] = useState<'connecting' | 'online' | 'error'>('connecting');
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  const isAdminAuthenticated = Boolean(
    panelSession && panelSession.user.role === 'admin' && panelSession.token
  );

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      window.localStorage.setItem('neara-theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  useEffect(() => {
    if (!isAdminAuthenticated) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
        setPaletteQuery('');
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isAdminAuthenticated]);

  const showNotice = useCallback((kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
    window.setTimeout(() => {
      setNotice((curr) => (curr?.text === text ? null : curr));
    }, 3500);
  }, []);

  const navigateTo = useCallback((nextSection: NavSection, nextSettingsTab?: SettingsTab) => {
    setSection(nextSection);
    if (nextSettingsTab) {
      setSettingsTab(nextSettingsTab);
    }
    setMobileMenuOpen(false);
    setPaletteOpen(false);
  }, []);

  const handleCopyPanelLink = useCallback(() => {
    const link = `${window.location.origin}/?mode=panel`;
    navigator.clipboard
      .writeText(link)
      .then(() => showNotice('ok', 'Link Panel Hosting disalin ke clipboard.'))
      .catch(() => showNotice('err', 'Gagal menyalin link panel.'));
  }, [showNotice]);

  const handlePanelSessionChange = useCallback(
    (nextSession: PanelAuthBootstrap | null) => {
      setPanelSession(nextSession);
      if (nextSession && nextSession.user.role === 'admin' && nextSession.token) {
        setAdminToken(nextSession.token);
        setGuestView('panel');
        setSection(isPanelOnlyUrl() ? 'panel' : 'overview');
      } else {
        setAdminToken(null);
        setState(null);
        setMessages([]);
        setMobileMenuOpen(false);
        setPaletteOpen(false);
        setSyncPaused(false);
        setConnStatus('connecting');
        setLastSyncAt(null);
      }
    },
    []
  );

  const handleAdminLogout = useCallback(async () => {
    const activeToken = panelSession?.token;
    if (activeToken) {
      await fetch('/api/panel/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${activeToken}` },
      }).catch(() => {});
    }
    handlePanelSessionChange(null);
    showNotice('ok', 'Sesi Admin Panel dikunci kembali.');
  }, [handlePanelSessionChange, panelSession, showNotice]);

  const loadState = useCallback(async (silent = false) => {
    if (!isAdminAuthenticated) return;
    setIsSyncing(true);
    try {
      const res = await adminFetch('/api/state');
      if (res.status === 401 || res.status === 403) {
        handlePanelSessionChange(null);
        return;
      }
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal memuat state bot.');
      setState(json);
      setConnStatus('online');
      setLastSyncAt(
        new Date().toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      );
    } catch (err) {
      setConnStatus('error');
      if (!silent) {
        showNotice('err', err instanceof Error ? err.message : 'Gagal terhubung ke server bot.');
      }
    } finally {
      setIsSyncing(false);
    }
  }, [handlePanelSessionChange, isAdminAuthenticated, showNotice]);

  useEffect(() => {
    if (!isAdminAuthenticated) return;
    loadState(false);
  }, [isAdminAuthenticated, loadState]);

  useEffect(() => {
    if (!isAdminAuthenticated || syncPaused) return;
    // Real-time bidirectional sync: reflects WhatsApp setting/order changes inside dashboard
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadState(true);
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [isAdminAuthenticated, syncPaused, loadState]);

  const handleToggleSync = useCallback(() => {
    const nextPaused = !syncPaused;
    setSyncPaused(nextPaused);
    if (!nextPaused) {
      void loadState(true);
    }
  }, [loadState, syncPaused]);

  const sendCommand = async (payload: {
    message: string;
    senderNumber: string;
    senderName: string;
    isGroup: boolean;
    isGroupAdmin: boolean;
  }) => {
    const timeLabel = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    setMessages((prev) => [
      ...prev,
      {
        id: `out-${Date.now()}`,
        direction: 'out',
        senderLabel: payload.senderName || payload.senderNumber,
        text: payload.message,
        timestamp: timeLabel,
      },
    ]);
    setSending(true);
    const startedAt = Date.now();
    try {
      const res = await adminFetch('/api/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal mengeksekusi command.');

      const minTypingMs = Math.min(720, Math.max(460, Math.round(String(json.result?.reply || '').length * 1.1)));
      const elapsed = Date.now() - startedAt;
      if (elapsed < minTypingMs) {
        await new Promise((resolve) => setTimeout(resolve, minTypingMs - elapsed));
      }

      if (json.state) setState(json.state);

      const botReply =
        json.result?.reply ||
        'Pesan diterima (tidak ada command atau keyword FAQ yang cocok).';
      const metaParts: string[] = [];
      if (json.result?.plugin) metaParts.push(`plugin: ${json.result.plugin}`);
      if (json.result?.meta?.role) metaParts.push(`role: ${json.result.meta.role}`);
      if (json.result?.meta?.blocked) metaParts.push(`blocked: ${json.result.meta.blocked}`);
      if (json.result?.meta?.action) metaParts.push(`action: ${json.result.meta.action}`);

      setMessages((prev) => [
        ...prev,
        {
          id: `in-${Date.now()}`,
          direction: 'in',
          senderLabel: 'Neara Bot',
          text: botReply,
          media: json.result?.media || null,
          contacts: json.result?.contacts || null,
          buttons: Array.isArray(json.result?.buttons) ? json.result.buttons : null,
          timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
          meta: metaParts.join(' · ') || undefined,
        },
      ]);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Gagal menjalankan command.');
    } finally {
      setSending(false);
    }
  };

  const handleQuickCommand = async (cmd: string) => {
    if (!state) return;
    navigateTo('terminal');
    await sendCommand({
      message: cmd,
      senderNumber: state.identity.owner.number,
      senderName: state.identity.owner.name,
      isGroup: false,
      isGroupAdmin: true,
    });
  };

  const handleUpdateSettings = async (patch: Partial<BotState['botSettings']>) => {
    const res = await adminFetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const json = await res.json();
    if (!res.ok) {
      showNotice('err', json.error || 'Gagal memperbarui pengaturan.');
      return;
    }
    setState(json.state);
    showNotice('ok', 'Pengaturan bot diperbarui.');
  };

  const handleCreateFaq = async (payload: Omit<FaqRule, 'id' | 'updatedAt'>) => {
    const res = await adminFetch('/api/faq', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) {
      throw new Error(json.error || 'Gagal menambah Auto-Reply FAQ.');
    }
    setState(json.state);
    showNotice('ok', `Auto-Reply "${payload.question}" berhasil ditambahkan.`);
  };

  const handleUpdateFaq = async (
    id: string,
    payload: Partial<Omit<FaqRule, 'id' | 'updatedAt'>>
  ) => {
    const res = await adminFetch(`/api/faq/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) {
      showNotice('err', json.error || 'Gagal memperbarui Auto-Reply FAQ.');
      throw new Error(json.error || 'Gagal memperbarui Auto-Reply FAQ.');
    }
    setState(json.state);
    showNotice('ok', 'Rule Auto-Reply diperbarui.');
  };

  const handleDeleteFaq = async (id: string) => {
    const res = await adminFetch(`/api/faq/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const json = await res.json();
    if (!res.ok) {
      showNotice('err', json.error || 'Gagal menghapus Auto-Reply FAQ.');
      return;
    }
    setState(json.state);
    showNotice('ok', `Auto-Reply "${json.removed?.question || id}" dihapus.`);
  };

  const paletteActions = useMemo(() => {
    const actions: Array<{
      id: string;
      label: string;
      hint: string;
      icon: typeof LayoutDashboard;
      run: () => void;
    }> = [
      ...NAV_ITEMS.map((item) => ({
        id: `nav-${item.id}`,
        label: item.label,
        hint: 'Halaman',
        icon: item.icon,
        run: () => navigateTo(item.id),
      })),
      {
        id: 'sub-autoreply',
        label: 'Auto-Reply & FAQ Keyword',
        hint: 'Pengaturan Bot',
        icon: MessageSquareText,
        run: () => navigateTo('settings', 'autoreply'),
      },
      {
        id: 'sub-ai',
        label: 'Pengaturan Neara AI',
        hint: 'Pengaturan Bot',
        icon: Sparkles,
        run: () => navigateTo('settings', 'ai'),
      },
      {
        id: 'toggle-theme',
        label: darkMode ? 'Ganti ke Mode Terang' : 'Ganti ke Mode Gelap',
        hint: 'Tampilan',
        icon: darkMode ? Sun : Moon,
        run: () => {
          setDarkMode((prev) => !prev);
          setPaletteOpen(false);
        },
      },
    ];
    if (state) {
      actions.push(
        {
          id: 'cmd-shop',
          label: `Jalankan ${state.botSettings.prefix}shop`,
          hint: 'Terminal',
          icon: Terminal,
          run: () => handleQuickCommand(`${state.botSettings.prefix}shop`),
        },
        {
          id: 'cmd-stats',
          label: `Jalankan ${state.botSettings.prefix}stats`,
          hint: 'Terminal',
          icon: Terminal,
          run: () => handleQuickCommand(`${state.botSettings.prefix}stats`),
        }
      );
    }
    const q = paletteQuery.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) => a.label.toLowerCase().includes(q) || a.hint.toLowerCase().includes(q)
    );
  }, [darkMode, navigateTo, paletteQuery, state]);

  const activeNav = NAV_ITEMS.find((n) => n.id === section) || NAV_ITEMS[0];

  // Direct public route for Interactive Web Sessions (/?session=NRA-XXXXXX)
  const liveSessionId = getActiveSessionId();
  if (liveSessionId) {
    return (
      <LiveSessionPage
        sessionId={liveSessionId}
        onExit={() => {
          window.location.href = window.location.pathname;
        }}
      />
    );
  }

  // Locked Standalone View: Anyone without an authenticated Admin Panel session
  // only sees Panel Hosting (login or their assigned renter panel).
  if (!isAdminAuthenticated) {
    return (
      <div className="min-h-screen bg-[#F4F7F6] dark:bg-[#0B1114] text-[#11181C] dark:text-slate-100 flex flex-col">
        <header className="sticky top-0 z-20 bg-white/95 dark:bg-[#11191D]/95 backdrop-blur-xs border-b border-slate-200 dark:border-slate-800 px-3.5 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#0F766E]/10 dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#2DD4BF] flex items-center justify-center shrink-0">
              {guestView === 'features' ? <Layers className="w-4 h-4" /> : <Server className="w-4 h-4" />}
            </div>
            <span className="font-display font-semibold text-slate-900 dark:text-white truncate">
              {guestView === 'features' ? 'Fitur Neara Bot' : 'Neara Panel Hosting'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1114] p-0.5 shrink-0"
              role="tablist"
              aria-label="Navigasi halaman publik"
            >
              <button
                type="button"
                role="tab"
                aria-selected={guestView === 'panel'}
                onClick={() => setGuestView('panel')}
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  guestView === 'panel'
                    ? 'bg-white dark:bg-[#11191D] text-[#0F766E] dark:text-[#2DD4BF] shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Server className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Panel Hosting</span>
                <span className="sm:hidden">Panel</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={guestView === 'features'}
                onClick={() => setGuestView('features')}
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  guestView === 'features'
                    ? 'bg-white dark:bg-[#11191D] text-[#0F766E] dark:text-[#2DD4BF] shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Fitur Neara</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setDarkMode((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1114] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title={darkMode ? 'Ganti ke mode terang' : 'Ganti ke mode gelap'}
            >
              {darkMode ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{darkMode ? 'Terang' : 'Gelap'}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-3.5 sm:p-6 max-w-[1320px] w-full mx-auto">
          {notice && (
            <div
              className={`mb-5 max-w-md mx-auto px-4 py-2.5 text-xs font-medium rounded-lg border flex items-center justify-between gap-3 animate-toast-in ${
                notice.kind === 'ok'
                  ? 'bg-[#E6F4F1] dark:bg-[#14B8A6]/15 border-[#0F766E]/25 dark:border-[#2DD4BF]/30 text-[#0F766E] dark:text-[#2DD4BF]'
                  : 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                {notice.kind === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                )}
                {notice.text}
              </span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer"
                aria-label="Tutup notifikasi"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {guestView === 'features' ? (
            <FiturNearaView authToken={panelSession?.token || null} />
          ) : (
            <PanelHostingView
              onNotify={showNotice}
              initialSession={panelSession}
              onSessionChange={handlePanelSessionChange}
              onCopyPanelLink={handleCopyPanelLink}
            />
          )}
        </main>
      </div>
    );
  }

  if (!state) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F7F6] dark:bg-[#0B1114] px-6">
        <div className="text-center space-y-2">
          <p className="font-display text-lg font-semibold text-slate-900 dark:text-white">Neara Bot</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">Membuka panel kontrol admin...</p>
        </div>
      </div>
    );
  }

  const navCountFor = (id: NavSection): string | undefined => {
    if (id === 'plugins') return `${state.summary.activePlugins}`;
    if (id === 'settings') return `${(state.data.faq || []).length}`;
    if (id === 'business' && state.summary.pendingOrders > 0) return `${state.summary.pendingOrders}`;
    return undefined;
  };

  return (
    <div className="min-h-screen bg-[#F4F7F6] dark:bg-[#0B1114] text-[#11181C] dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-white dark:bg-[#11191D] border-r border-slate-200 dark:border-slate-800 sticky top-0 h-screen">
        <div className="px-6 py-5 border-b border-slate-200 dark:border-slate-800">
          <p className="font-display text-lg font-semibold tracking-tight text-slate-900 dark:text-white leading-tight">
            {state.identity.botName}
          </p>
          <p className="text-xs italic text-slate-500 dark:text-slate-400 mt-0.5">
            {state.identity.tagline}
          </p>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto">
          {NAV_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1">
              <p className="px-3 pb-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                {group.title}
              </p>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                const count = navCountFor(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[#0F766E]/10 dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#2DD4BF]'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {count && (
                      <span className="font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="px-4 py-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="px-1 text-xs text-slate-500 dark:text-slate-400">
            <p className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {panelSession?.user.name || state.identity.owner.name}
            </p>
            <p className="font-mono tabular-nums mt-0.5 truncate">
              {panelSession?.user.idAdmin ? `Admin ${panelSession.user.idAdmin}` : state.identity.owner.number}
            </p>
          </div>
          <div className="space-y-1.5">
            <button
              type="button"
              onClick={handleCopyPanelLink}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Link2 className="w-3.5 h-3.5" />
              Salin Link Panel
            </button>
            <button
              type="button"
              onClick={handleAdminLogout}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30 dark:hover:text-red-400 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Kunci / Keluar Admin
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/50" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative w-64 bg-white dark:bg-[#11191D] h-full border-r border-slate-200 dark:border-slate-800 flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="font-display text-base font-semibold text-slate-900 dark:text-white">
                {state.identity.botName}
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                aria-label="Tutup navigasi"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-4 overflow-y-auto">
              {NAV_GROUPS.map((group) => (
                <div key={group.title} className="space-y-1">
                  <p className="px-3 pb-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                    {group.title}
                  </p>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = section === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => navigateTo(item.id)}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg cursor-pointer ${
                          active
                            ? 'bg-[#0F766E]/10 dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#2DD4BF]'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
            <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  handleCopyPanelLink();
                }}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5" />
                Salin Link Panel
              </button>
              <button
                type="button"
                onClick={handleAdminLogout}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30 dark:hover:text-red-400 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Kunci / Keluar Admin
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Command Palette (Ctrl/Cmd + K) */}
      {paletteOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 dark:bg-black/65 flex items-start justify-center pt-[12vh] px-4"
          onClick={() => setPaletteOpen(false)}
        >
          <div
            className="w-full max-w-lg bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden animate-panel-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                autoFocus
                type="text"
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                placeholder="Cari menu, Auto-Reply, atau perintah cepat..."
                className="flex-1 bg-transparent text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setPaletteOpen(false)}
                className="text-[11px] font-mono text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                Esc
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto py-2">
              {paletteActions.length === 0 ? (
                <p className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  Tidak ada menu atau perintah yang cocok.
                </p>
              ) : (
                paletteActions.map((act) => {
                  const Icon = act.icon;
                  return (
                    <button
                      key={act.id}
                      type="button"
                      onClick={act.run}
                      className="w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2.5 min-w-0">
                        <Icon className="w-4 h-4 text-[#0F766E] dark:text-[#2DD4BF] shrink-0" />
                        <span className="truncate font-medium">{act.label}</span>
                      </span>
                      <span className="text-xs text-slate-400 dark:text-slate-500 shrink-0">
                        {act.hint}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 bg-white/95 dark:bg-[#11191D]/95 backdrop-blur-xs border-b border-slate-200 dark:border-slate-800 px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Buka navigasi"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 truncate">
              <span className="font-display font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Neara Bot
              </span>
              <span className="text-slate-300 dark:text-slate-600">/</span>
              <span className="font-display font-semibold text-slate-900 dark:text-white truncate">
                {activeNav.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1114] divide-x divide-slate-200 dark:divide-slate-700 overflow-hidden shrink-0"
              role="group"
              aria-label="Status koneksi server dan kontrol sinkronisasi"
            >
              <button
                type="button"
                onClick={() => {
                  if (!isSyncing) void loadState(false);
                }}
                className="inline-flex items-center gap-2 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title={
                  syncPaused
                    ? `Sinkronisasi otomatis dijeda${lastSyncAt ? ` · Terakhir ${lastSyncAt}` : ''} · Klik untuk muat ulang manual`
                    : connStatus === 'online'
                      ? `Server live terhubung${lastSyncAt ? ` · Terakhir ${lastSyncAt}` : ''} · Klik untuk sinkronkan sekarang`
                      : connStatus === 'error'
                        ? 'Koneksi server terputus · Klik untuk coba lagi'
                        : 'Menghubungkan ke server...'
                }
              >
                <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                  {!syncPaused && (
                    <span
                      className={`absolute inline-flex h-full w-full rounded-full animate-presence-ring ${
                        connStatus === 'online'
                          ? 'bg-emerald-400'
                          : connStatus === 'error'
                            ? 'bg-red-400'
                            : 'bg-slate-400'
                      }`}
                    />
                  )}
                  <span
                    className={`relative inline-flex h-2 w-2 rounded-full ${
                      syncPaused
                        ? 'bg-amber-500'
                        : connStatus === 'online'
                          ? 'bg-emerald-500'
                          : connStatus === 'error'
                            ? 'bg-red-500'
                            : 'bg-slate-400'
                    }`}
                  />
                </span>
                <span
                  className={`hidden sm:inline ${
                    syncPaused
                      ? 'text-amber-700 dark:text-amber-400'
                      : connStatus === 'online'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : connStatus === 'error'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {syncPaused
                    ? 'Dijeda'
                    : connStatus === 'online'
                      ? 'Live'
                      : connStatus === 'error'
                        ? 'Terputus'
                        : 'Koneksi...'}
                </span>
                {lastSyncAt && !syncPaused && connStatus === 'online' && (
                  <span className="hidden xl:inline font-mono text-[10px] tabular-nums text-slate-400 dark:text-slate-500">
                    {lastSyncAt}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={handleToggleSync}
                aria-pressed={syncPaused}
                aria-label={syncPaused ? 'Lanjutkan sinkronisasi otomatis' : 'Jeda sinkronisasi otomatis'}
                title={syncPaused ? 'Lanjutkan sinkronisasi otomatis (tiap 3 detik)' : 'Jeda sinkronisasi otomatis'}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  syncPaused
                    ? 'text-[#0F766E] dark:text-[#2DD4BF] bg-[#0F766E]/5 dark:bg-[#14B8A6]/10 hover:bg-[#0F766E]/10 dark:hover:bg-[#14B8A6]/20'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {syncPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                <span className="hidden md:inline">{syncPaused ? 'Lanjut' : 'Jeda'}</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setPaletteOpen(true);
                setPaletteQuery('');
              }}
              className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 text-xs text-slate-500 dark:text-slate-400 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1114] hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Pencarian cepat (Ctrl+K)"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Cari menu...</span>
              <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500">⌘K</span>
            </button>
            <button
              type="button"
              onClick={() => setDarkMode((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1114] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title={darkMode ? 'Ganti ke mode terang' : 'Ganti ke mode gelap'}
            >
              {darkMode ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{darkMode ? 'Terang' : 'Gelap'}</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  await downloadFile('/api/export', 'neara-whatsapp-bot.zip');
                  showNotice('ok', 'Backup source bot berhasil diunduh.');
                } catch (err) {
                  showNotice('err', err instanceof Error ? err.message : 'Gagal mengunduh source bot.');
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1114] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Unduh Bot (.zip)</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-3.5 sm:p-6 max-w-[1320px] w-full mx-auto">
          {notice && (
            <div
              className={`mb-5 px-4 py-2.5 text-xs font-medium rounded-lg border flex items-center justify-between gap-3 animate-toast-in ${
                notice.kind === 'ok'
                  ? 'bg-[#E6F4F1] dark:bg-[#14B8A6]/15 border-[#0F766E]/25 dark:border-[#2DD4BF]/30 text-[#0F766E] dark:text-[#2DD4BF]'
                  : 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                {notice.kind === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                )}
                {notice.text}
              </span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer"
                aria-label="Tutup notifikasi"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {section === 'overview' && (
            <OverviewView
              state={state}
              onNavigate={navigateTo}
              onQuickCommand={handleQuickCommand}
              onUpdateSettings={handleUpdateSettings}
            />
          )}

          {section === 'whatsapp' && (
            <WhatsAppPanelView
              ownerNumber={state.identity.owner.number}
              ownerName={state.identity.owner.name}
              configuredPairingNumber={state.botSettings.pairingNumber || ''}
            />
          )}

          {section === 'terminal' && (
            <TerminalView
              state={state}
              messages={messages}
              onSend={sendCommand}
              onClear={() => setMessages([])}
              sending={sending}
            />
          )}

          {section === 'panel' && (
            <PanelHostingView
              onNotify={showNotice}
              initialSession={panelSession}
              onSessionChange={handlePanelSessionChange}
              onCopyPanelLink={handleCopyPanelLink}
            />
          )}

          {section === 'business' && (
            <BusinessView
              state={state}
              onAddProduct={async (payload) => {
                const res = await adminFetch('/api/products', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(payload),
                });
                const json = await res.json();
                if (!res.ok) {
                  showNotice('err', json.error || 'Gagal menambah produk.');
                  return;
                }
                setState(json.state);
                showNotice('ok', `Produk "${payload.id}" tersimpan.`);
              }}
              onUpdateProduct={async (id, payload) => {
                const res = await adminFetch(`/api/products/${encodeURIComponent(id)}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(payload),
                });
                const json = await res.json();
                if (!res.ok) {
                  showNotice('err', json.error || 'Gagal memperbarui produk.');
                  return;
                }
                setState(json.state);
                showNotice('ok', `Produk "${id}" diperbarui.`);
              }}
              onDeleteProduct={async (id) => {
                const res = await adminFetch(`/api/products/${encodeURIComponent(id)}`, {
                  method: 'DELETE',
                });
                const json = await res.json();
                if (!res.ok) {
                  showNotice('err', json.error || 'Gagal menghapus produk.');
                  return;
                }
                setState(json.state);
                showNotice('ok', `Produk "${id}" dihapus.`);
              }}
              onUpdateStock={async (id, stock) => {
                const res = await adminFetch(`/api/products/${encodeURIComponent(id)}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ stock }),
                });
                const json = await res.json();
                if (res.ok && json.state) setState(json.state);
              }}
              onConfirmOrder={async (orderId, reference) => {
                const res = await adminFetch(`/api/orders/${encodeURIComponent(orderId)}/confirm`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ reference }),
                });
                const json = await res.json();
                if (!res.ok) {
                  showNotice('err', json.error || 'Gagal memverifikasi pembayaran.');
                  return;
                }
                setState(json.state);
                showNotice('ok', `Pembayaran pesanan ${orderId} diverifikasi.`);
              }}
              onUpdateOrderStatus={async (orderId, status) => {
                const res = await adminFetch(`/api/orders/${encodeURIComponent(orderId)}/status`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ status }),
                });
                const json = await res.json();
                if (res.ok && json.state) {
                  setState(json.state);
                  showNotice('ok', `Status pesanan ${orderId} diubah ke ${status}.`);
                }
              }}
              onDeleteOrder={async (orderId) => {
                const res = await adminFetch(`/api/orders/${encodeURIComponent(orderId)}`, {
                  method: 'DELETE',
                });
                const json = await res.json();
                if (!res.ok) {
                  showNotice('err', json.error || 'Gagal menghapus pesanan.');
                  return;
                }
                setState(json.state);
                showNotice('ok', `Pesanan ${orderId} dihapus.`);
              }}
              onDeleteCompletedOrders={async () => {
                const res = await adminFetch('/api/orders/completed/all', {
                  method: 'DELETE',
                });
                const json = await res.json();
                if (!res.ok) {
                  showNotice('err', json.error || 'Gagal menghapus pesanan selesai.');
                  return;
                }
                setState(json.state);
                showNotice('ok', `${json.removedCount} pesanan selesai dihapus.`);
              }}
              onDeleteTransaction={async (txId) => {
                const res = await adminFetch(`/api/transactions/${encodeURIComponent(txId)}`, {
                  method: 'DELETE',
                });
                const json = await res.json();
                if (!res.ok) {
                  showNotice('err', json.error || 'Gagal menghapus transaksi.');
                  return;
                }
                setState(json.state);
                showNotice('ok', `Transaksi ${txId} dihapus.`);
              }}
              onDeleteAllTransactions={async () => {
                const res = await adminFetch('/api/transactions', {
                  method: 'DELETE',
                });
                const json = await res.json();
                if (!res.ok) {
                  showNotice('err', json.error || 'Gagal menghapus semua transaksi.');
                  return;
                }
                setState(json.state);
                showNotice('ok', `${json.removedCount} transaksi dihapus.`);
              }}
              onExportTransactions={async (format) => {
                const stamp = new Date().toISOString().slice(0, 10);
                const fileName = `neara-transaksi-${stamp}.${format}`;
                try {
                  await downloadFile(`/api/transactions/export?format=${format}`, fileName);
                  showNotice('ok', `Riwayat transaksi diekspor ke ${fileName}.`);
                } catch (err) {
                  showNotice('err', err instanceof Error ? err.message : 'Gagal mengekspor transaksi.');
                  throw err;
                }
              }}
              onAddQris={async (payload) => {
                const res = await adminFetch('/api/qris', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(payload),
                });
                const json = await res.json();
                if (!res.ok) {
                  showNotice('err', json.error || 'Gagal menambahkan QRIS.');
                  return;
                }
                setState(json.state);
                showNotice('ok', `QRIS "${payload.name}" ditambahkan.`);
              }}
              onSetPrimaryQris={async (id) => {
                const res = await adminFetch(`/api/qris/${encodeURIComponent(id)}/primary`, {
                  method: 'POST',
                });
                const json = await res.json();
                if (!res.ok) {
                  showNotice('err', json.error || 'Gagal mengatur QRIS utama.');
                  return;
                }
                setState(json.state);
                showNotice('ok', `QRIS utama diperbarui ke "${json.qris?.name || id}".`);
              }}
              onDeleteQris={async (id) => {
                const res = await adminFetch(`/api/qris/${encodeURIComponent(id)}`, {
                  method: 'DELETE',
                });
                const json = await res.json();
                if (!res.ok) {
                  showNotice('err', json.error || 'Gagal menghapus QRIS.');
                  return;
                }
                setState(json.state);
                showNotice('ok', `QRIS "${json.removed?.name || id}" dihapus.`);
              }}
            />
          )}

          {section === 'plugins' && (
            <PluginsView
              state={state}
              onTogglePlugin={async (name, enabled) => {
                const res = await adminFetch(`/api/plugins/${encodeURIComponent(name)}/toggle`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ enabled }),
                });
                const json = await res.json();
                if (!res.ok) {
                  showNotice('err', json.error || 'Gagal mengubah status plugin.');
                  return;
                }
                setState(json.state);
                showNotice('ok', `Plugin "${name}" ${enabled ? 'diaktifkan' : 'dinonaktifkan'}.`);
              }}
              onReloadPlugin={async (name) => {
                const res = await adminFetch(`/api/plugins/${encodeURIComponent(name)}/reload`, {
                  method: 'POST',
                });
                const json = await res.json();
                if (!res.ok) {
                  showNotice('err', json.error || 'Gagal memuat ulang plugin.');
                  return;
                }
                setState(json.state);
                showNotice('ok', name === 'all' ? 'Seluruh plugin dimuat ulang.' : `Plugin "${name}" dimuat ulang.`);
              }}
              onInstallPlugin={async (category, filename, sourceCode) => {
                const res = await adminFetch('/api/plugins/install', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ category, filename, sourceCode }),
                });
                const json = await res.json();
                if (!res.ok) {
                  showNotice('err', json.error || 'Gagal memasang plugin.');
                  return;
                }
                setState(json.state);
                showNotice('ok', `Plugin "${json.plugin?.name || filename}" berhasil dipasang.`);
              }}
              onDeletePlugin={async (name) => {
                const res = await adminFetch(`/api/plugins/${encodeURIComponent(name)}`, {
                  method: 'DELETE',
                });
                const json = await res.json();
                if (!res.ok) {
                  showNotice('err', json.error || 'Gagal menghapus plugin.');
                  return;
                }
                setState(json.state);
                showNotice('ok', `Plugin "${name}" dihapus.`);
              }}
              onFetchSource={async (name) => {
                const res = await adminFetch(`/api/plugins/${encodeURIComponent(name)}/source`);
                const json = await res.json();
                return json.source || '';
              }}
            />
          )}

          {section === 'access' && (
            <AccessView
              state={state}
              onAddOwner={async (number, name, role) => {
                const res = await adminFetch('/api/owners', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ number, name, role }),
                });
                const json = await res.json();
                if (!res.ok) {
                  showNotice('err', json.error || 'Gagal menambah owner.');
                  return;
                }
                setState(json.state);
                showNotice('ok', `Owner "${json.owner.name}" ditambahkan.`);
              }}
              onRemoveOwner={async (number) => {
                const res = await adminFetch(`/api/owners/${encodeURIComponent(number)}`, {
                  method: 'DELETE',
                });
                const json = await res.json();
                if (!res.ok) {
                  showNotice('err', json.error || 'Gagal menghapus owner.');
                  return;
                }
                setState(json.state);
                showNotice('ok', `Owner ${number} dihapus.`);
              }}
              onUpdateGroupAccess={async (payload) => {
                const res = await adminFetch('/api/groups/bot-access', {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(payload),
                });
                const json = await res.json();
                if (!res.ok) {
                  showNotice('err', json.error || 'Gagal memperbarui izin grup bot.');
                  return;
                }
                setState(json.state);
                const skippedNote =
                  Array.isArray(json.skipped) && json.skipped.length > 0
                    ? ` (dilewati: ${json.skipped.join(', ')})`
                    : '';
                const msg =
                  payload.mode === 'only'
                    ? `Whitelist diterapkan: ${json.enabledCount} grup aktif, ${json.disabledCount} nonaktif${skippedNote}.`
                    : payload.mode === 'except'
                      ? `Blacklist diterapkan: ${json.enabledCount} grup aktif, ${json.disabledCount} nonaktif${skippedNote}.`
                      : payload.mode === 'all'
                        ? `Semua grup (${json.updatedCount}) di-${payload.enabled ? 'aktifkan' : 'nonaktifkan'}.`
                        : `Izin grup diperbarui: ${json.enabledCount} aktif, ${json.disabledCount} nonaktif${skippedNote}.`;
                showNotice('ok', msg);
              }}
            />
          )}

          {section === 'settings' && (
            <SettingsView
              state={state}
              darkMode={darkMode}
              activeTab={settingsTab}
              onTabChange={setSettingsTab}
              onToggleDarkMode={setDarkMode}
              onUpdateSettings={handleUpdateSettings}
              onRefreshState={() => loadState(false)}
              onCreateFaq={handleCreateFaq}
              onUpdateFaq={handleUpdateFaq}
              onDeleteFaq={handleDeleteFaq}
            />
          )}

          {section === 'files' && <FilesView onStateChange={setState} />}

          {section === 'preview' && <PreviewView state={state} onNotify={showNotice} />}

          {section === 'features' && <FiturNearaView authToken={panelSession?.token || null} />}

          {section === 'signature' && (
            <SignatureView onNotify={showNotice} onUpdateSettings={handleUpdateSettings} />
          )}
        </main>
      </div>
    </div>
  );
}
