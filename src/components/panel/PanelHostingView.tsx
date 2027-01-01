import React, { useState, useCallback, useEffect } from 'react';
import {
  Server,
  Users,
  Plus,
  LogOut,
  RefreshCw,
  KeyRound,
  Copy,
  Check,
  ShieldCheck,
  Trash2,
  X,
  HardDrive,
  Cpu,
  MemoryStick,
  ArrowRight,
  Lock,
  Link2,
  Eye,
  Minus,
} from 'lucide-react';
import type { PanelPlanPreset, PanelServer, PanelSummary, PanelUser } from '../../types';
import { PanelServerDetail } from './PanelServerDetail';

export interface PanelAuthBootstrap {
  token: string;
  user: PanelUser;
  servers?: PanelServer[];
  users?: PanelUser[];
  presets?: Record<string, PanelPlanPreset>;
  summary?: PanelSummary;
}

interface PanelHostingViewProps {
  onNotify: (kind: 'ok' | 'err', text: string) => void;
  initialSession?: PanelAuthBootstrap | null;
  onSessionChange?: (session: PanelAuthBootstrap | null) => void;
  onCopyPanelLink?: () => void;
}

function formatRupiah(n: number): string {
  return `Rp${Math.max(0, Math.round(Number(n) || 0)).toLocaleString('id-ID')}`;
}

function formatSpecChip(ramMb: number): string {
  if (ramMb === 0) return 'Unli RAM';
  return `${Math.round((ramMb / 1024) * 10) / 10} GB`;
}

export function PanelHostingView({
  onNotify,
  initialSession = null,
  onSessionChange,
  onCopyPanelLink,
}: PanelHostingViewProps) {
  // Keep auth token strictly in React memory (never localStorage / sessionStorage)
  const [token, setToken] = useState<string | null>(initialSession?.token ?? null);
  const [user, setUser] = useState<PanelUser | null>(initialSession?.user ?? null);
  const [servers, setServers] = useState<PanelServer[]>(initialSession?.servers ?? []);
  const [users, setUsers] = useState<PanelUser[]>(initialSession?.users ?? []);
  const [presets, setPresets] = useState<Record<string, PanelPlanPreset>>(initialSession?.presets ?? {});
  const [summary, setSummary] = useState<PanelSummary>(
    initialSession?.summary ?? { totalServers: 0, runningServers: 0 }
  );
  const [selectedServerId, setSelectedServerId] = useState<string | null>(() => {
    if (initialSession?.user?.role === 'user' && initialSession.servers?.length === 1) {
      return initialSession.servers[0].idPanel;
    }
    return null;
  });
  const [viewTab, setViewTab] = useState<'servers' | 'users' | 'user_preview'>('servers');
  const [refreshing, setRefreshing] = useState(false);

  // Login form state
  const [loginId, setLoginId] = useState('');
  const [loginPw, setLoginPw] = useState('');
  const [adminSecretCode, setAdminSecretCode] = useState('');
  const [requiresSecretCode, setRequiresSecretCode] = useState(false);
  const [checkingRole, setCheckingRole] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Create User + Panel modal state
  const [showCreateUser, setShowCreateUser] = useState(false);
  const [cuName, setCuName] = useState('');
  const [cuEmail, setCuEmail] = useState('');
  const [cuPw, setCuPw] = useState('');
  const [cuNotes, setCuNotes] = useState('');
  const [cuCreateServer, setCuCreateServer] = useState(true);
  const [cuServerName, setCuServerName] = useState('');
  const [cuPreset, setCuPreset] = useState('2gb');
  const [cuRam, setCuRam] = useState(2048);
  const [cuCpu, setCuCpu] = useState(100);
  const [cuDisk, setCuDisk] = useState(5120);
  const [cuPrice, setCuPrice] = useState(10000);
  const [cuBotMode, setCuBotMode] = useState<'neara' | 'custom'>('neara');
  const [creatingUser, setCreatingUser] = useState(false);

  // Add Server modal (for existing user)
  const [showCreateServer, setShowCreateServer] = useState(false);
  const [csOwner, setCsOwner] = useState('');
  const [csName, setCsName] = useState('');
  const [csPreset, setCsPreset] = useState('2gb');
  const [csRam, setCsRam] = useState(2048);
  const [csCpu, setCsCpu] = useState(100);
  const [csDisk, setCsDisk] = useState(5120);
  const [csPrice, setCsPrice] = useState(10000);
  const [csBotMode, setCsBotMode] = useState<'neara' | 'custom'>('neara');
  const [creatingServer, setCreatingServer] = useState(false);

  // Receipt modal state
  const [receiptText, setReceiptText] = useState<string | null>(null);
  const [copiedReceipt, setCopiedReceipt] = useState(false);

  // Change password modal
  const [showPwModal, setShowPwModal] = useState(false);
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [savingPw, setSavingPw] = useState(false);

  // Reset user password inline
  const [resetUserId, setResetUserId] = useState<string | null>(null);
  const [resetUserPw, setResetUserPw] = useState('');
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);

  const applyBootstrap = useCallback(
    (payload: {
      user?: PanelUser;
      servers?: PanelServer[];
      users?: PanelUser[];
      presets?: Record<string, PanelPlanPreset>;
      summary?: PanelSummary;
    }) => {
      if (payload.user) setUser(payload.user);
      if (Array.isArray(payload.servers)) setServers(payload.servers);
      if (Array.isArray(payload.users)) setUsers(payload.users);
      if (payload.presets) setPresets(payload.presets);
      if (payload.summary) setSummary(payload.summary);
    },
    []
  );

  // Sync external session resets (e.g. clicking Lock/Logout in the Admin sidebar)
  useEffect(() => {
    if (!initialSession && token) {
      setToken(null);
      setUser(null);
      setServers([]);
      setUsers([]);
      setSelectedServerId(null);
      setReceiptText(null);
    } else if (initialSession && initialSession.token !== token) {
      setToken(initialSession.token);
      setUser(initialSession.user);
      if (Array.isArray(initialSession.servers)) setServers(initialSession.servers);
      if (Array.isArray(initialSession.users)) setUsers(initialSession.users);
      if (initialSession.presets) setPresets(initialSession.presets);
      if (initialSession.summary) setSummary(initialSession.summary);
    }
  }, [initialSession, token]);

  // Automatically reveal secret admin code prompt when an admin identifier is entered
  useEffect(() => {
    if (token) return;
    const trimmed = loginId.trim();
    if (trimmed.length < 3) {
      setRequiresSecretCode(false);
      setAdminSecretCode('');
      setCheckingRole(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setCheckingRole(true);
      try {
        const res = await fetch('/api/panel/auth/check-role', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: trimmed }),
          signal: controller.signal,
        });
        if (!res.ok) return;
        const json = await res.json();
        const needed = Boolean(json?.requiresSecretCode);
        setRequiresSecretCode(needed);
        if (!needed) {
          setAdminSecretCode('');
        }
      } catch {
        // Ignore aborted or transient lookup failures
      } finally {
        if (!controller.signal.aborted) {
          setCheckingRole(false);
        }
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [loginId, token]);

  const refreshPanel = useCallback(async () => {
    if (!token) return;
    setRefreshing(true);
    try {
      const res = await fetch('/api/panel/auth/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (res.status === 401) {
        setToken(null);
        setUser(null);
        setSelectedServerId(null);
        onSessionChange?.(null);
        return;
      }
      if (!res.ok) throw new Error(json.error || 'Gagal memuat panel.');
      applyBootstrap(json);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal menyegarkan panel.');
    } finally {
      setRefreshing(false);
    }
  }, [applyBootstrap, onNotify, onSessionChange, token]);

  useEffect(() => {
    if (!token) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        refreshPanel();
      }
    }, 10000);
    return () => window.clearInterval(timer);
  }, [refreshPanel, token]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setLoginLoading(true);
    try {
      const body: Record<string, string> = {
        identifier: loginId.trim(),
        password: loginPw,
      };
      if (requiresSecretCode || adminSecretCode) {
        body.adminSecretCode = adminSecretCode;
      }
      const res = await fetch('/api/panel/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json?.requiresSecretCode) {
          setRequiresSecretCode(true);
        }
        setLoginError(json.error || 'Gagal login.');
        return;
      }
      const sessionPayload: PanelAuthBootstrap = {
        token: json.token,
        user: json.user,
        servers: json.servers,
        users: json.users,
        presets: json.presets,
        summary: json.summary,
      };
      setToken(json.token);
      setLoginPw('');
      setAdminSecretCode('');
      setRequiresSecretCode(false);
      applyBootstrap(json);
      setViewTab('servers');
      setSelectedServerId(json.user?.role === 'user' && json.servers?.length === 1 ? json.servers[0].idPanel : null);
      onSessionChange?.(sessionPayload);
      onNotify('ok', `Selamat datang, ${json.user.name}.`);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Gagal terhubung ke server.');
    } finally {
      setLoginLoading(false);
    }
  };

  const handleLogout = async () => {
    if (token) {
      await fetch('/api/panel/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    setToken(null);
    setUser(null);
    setServers([]);
    setUsers([]);
    setSelectedServerId(null);
    setReceiptText(null);
    setRequiresSecretCode(false);
    setAdminSecretCode('');
    onSessionChange?.(null);
  };

  const applyPresetToCreateUser = (key: string) => {
    setCuPreset(key);
    const p = presets[key];
    if (!p) return;
    setCuRam(p.ramMb);
    setCuCpu(p.cpuPercent);
    setCuDisk(p.diskMb);
    setCuPrice(p.priceMonthly);
  };

  const applyPresetToCreateServer = (key: string) => {
    setCsPreset(key);
    const p = presets[key];
    if (!p) return;
    setCsRam(p.ramMb);
    setCsCpu(p.cpuPercent);
    setCsDisk(p.diskMb);
    setCsPrice(p.priceMonthly);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setCreatingUser(true);
    try {
      const res = await fetch('/api/panel/users', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: cuName,
          email: cuEmail || undefined,
          password: cuPw,
          notes: cuNotes,
          createServer: cuCreateServer,
          serverName: cuServerName || `Panel ${cuName}`,
          ramMb: cuRam,
          cpuPercent: cuCpu,
          diskMb: cuDisk,
          planLabel: presets[cuPreset]?.label || '',
          priceMonthly: cuPrice,
          durationDays: 30,
          botMode: cuBotMode,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal membuat user.');
      applyBootstrap(json);
      setShowCreateUser(false);
      setCuName('');
      setCuEmail('');
      setCuPw('');
      setCuNotes('');
      setCuServerName('');
      if (json.receipt) {
        setReceiptText(json.receipt);
      }
      const createdId = json.createdUser?.idUser || 'baru';
      onNotify(
        'ok',
        json.server
          ? `User ${createdId} & Panel ${json.server.idPanel} dibuat.`
          : `User ${createdId} dibuat.`
      );
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal membuat user.');
    } finally {
      setCreatingUser(false);
    }
  };

  const handleCreateServer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setCreatingServer(true);
    try {
      const res = await fetch('/api/panel/servers', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ownerUserId: csOwner || user?.idUser,
          name: csName,
          ramMb: csRam,
          cpuPercent: csCpu,
          diskMb: csDisk,
          planLabel: presets[csPreset]?.label || '',
          priceMonthly: csPrice,
          durationDays: 30,
          botMode: csBotMode,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal membuat panel.');
      applyBootstrap(json);
      setShowCreateServer(false);
      setCsName('');
      if (json.receipt) setReceiptText(json.receipt);
      onNotify('ok', `Panel ${json.server.idPanel} berhasil dibuat.`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal membuat panel.');
    } finally {
      setCreatingServer(false);
    }
  };

  const handleChangeOwnPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setSavingPw(true);
    try {
      const res = await fetch('/api/panel/auth/password', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ currentPassword: curPw, newPassword: newPw }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal mengubah password.');
      setUser(json.user);
      setShowPwModal(false);
      setCurPw('');
      setNewPw('');
      onNotify('ok', 'Password berhasil diperbarui.');
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal mengubah password.');
    } finally {
      setSavingPw(false);
    }
  };

  const handleResetUserPassword = async (idUser: string) => {
    if (!token || !resetUserPw) return;
    try {
      const res = await fetch(`/api/panel/users/${encodeURIComponent(idUser)}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ password: resetUserPw }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal mereset password.');
      applyBootstrap(json);
      setResetUserId(null);
      setResetUserPw('');
      onNotify('ok', `Password user ${idUser} diperbarui.`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal mereset password.');
    }
  };

  const handleToggleUserStatus = async (target: PanelUser) => {
    if (!token) return;
    const nextStatus = target.status === 'suspended' ? 'active' : 'suspended';
    try {
      const res = await fetch(`/api/panel/users/${encodeURIComponent(target.idUser)}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal mengubah status user.');
      applyBootstrap(json);
      onNotify('ok', `User ${target.idUser} sekarang ${nextStatus}.`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal mengubah status user.');
    }
  };

  const handleDeleteUser = async (idUser: string) => {
    if (!token) return;
    try {
      const res = await fetch(`/api/panel/users/${encodeURIComponent(idUser)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal menghapus user.');
      applyBootstrap(json);
      setConfirmDeleteUserId(null);
      onNotify('ok', `User ${idUser} dan panel miliknya telah dihapus.`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal menghapus user.');
    }
  };

  const handleCopyReceipt = async () => {
    if (!receiptText) return;
    await navigator.clipboard.writeText(receiptText).catch(() => {});
    setCopiedReceipt(true);
    window.setTimeout(() => setCopiedReceipt(false), 1800);
  };

  // --- LOGIN VIEW ---
  if (!token || !user) {
    return (
      <div className="max-w-md mx-auto py-8 animate-panel-in">
        <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-2xl p-7 space-y-6">
          <div className="space-y-1.5 text-center">
            <div className="w-11 h-11 rounded-xl bg-[#0F766E]/10 dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#2DD4BF] flex items-center justify-center mx-auto mb-3">
              <Server className="w-5 h-5" />
            </div>
            <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
              Neara Panel Hosting
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Masuk dengan akun panel kamu untuk mengelola server bot, file SC, dan pengaturan panel.
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Email / Username / ID User
              </label>
              <input
                type="text"
                required
                autoComplete="username"
                value={loginId}
                onChange={(e) => {
                  setLoginId(e.target.value);
                  setLoginError(null);
                }}
                placeholder="Masukkan email, username, atau ID User"
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-[#0B1114] border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Password
              </label>
              <input
                type="password"
                autoComplete="current-password"
                value={loginPw}
                onChange={(e) => {
                  setLoginPw(e.target.value);
                  setLoginError(null);
                }}
                placeholder="Masukkan password"
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-[#0B1114] border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>

            {requiresSecretCode && (
              <div className="rounded-xl border border-[#0F766E]/30 dark:border-[#2DD4BF]/35 bg-[#E6F4F1]/60 dark:bg-[#14B8A6]/10 p-3.5 space-y-2 animate-panel-in">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-[#0F766E] dark:text-[#2DD4BF]">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  Apa code rahasia admin?
                </label>
                <input
                  type="password"
                  required
                  autoFocus
                  autoComplete="off"
                  value={adminSecretCode}
                  onChange={(e) => {
                    setAdminSecretCode(e.target.value);
                    setLoginError(null);
                  }}
                  placeholder="Masukkan code rahasia admin"
                  className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1114] border border-[#0F766E]/30 dark:border-[#2DD4BF]/35 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25"
                />
              </div>
            )}

            {loginError && (
              <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-lg px-3 py-2">
                {loginError}
              </p>
            )}

            <button
              type="submit"
              disabled={loginLoading || checkingRole}
              className="w-full py-2.5 text-sm font-semibold rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white disabled:opacity-50 cursor-pointer transition-colors"
            >
              {loginLoading ? 'Memverifikasi...' : 'Masuk ke Panel Hosting'}
            </button>
          </form>

          <p className="pt-4 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 text-center flex items-center justify-center gap-1.5">
            <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            Belum punya akun panel? Hubungi pengelola untuk mendapatkan ID User & password.
          </p>
        </div>
      </div>
    );
  }

  const isAdmin = user.role === 'admin';
  const activeServer = selectedServerId ? servers.find((s) => s.idPanel === selectedServerId) || null : null;

  return (
    <div className="space-y-5 animate-panel-in">
      {/* Panel Top Session Bar */}
      <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#0F766E]/10 dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#2DD4BF] flex items-center justify-center shrink-0">
            {isAdmin ? <ShieldCheck className="w-4 h-4" /> : <Server className="w-4 h-4" />}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
              {user.name}{' '}
              <span className="font-mono text-xs font-normal text-slate-500 dark:text-slate-400">
                ({user.idAdmin ? `Admin ${user.idAdmin}` : user.idUser})
              </span>
            </p>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
              {user.email}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                if (onCopyPanelLink) {
                  onCopyPanelLink();
                  return;
                }
                const link = `${window.location.origin}/?mode=panel`;
                navigator.clipboard
                  .writeText(link)
                  .then(() => onNotify('ok', 'Link Panel Hosting disalin ke clipboard.'))
                  .catch(() => onNotify('err', 'Gagal menyalin link panel.'));
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#0F766E]/30 dark:border-[#2DD4BF]/30 bg-[#E6F4F1]/60 dark:bg-[#14B8A6]/10 text-[#0F766E] dark:text-[#2DD4BF] hover:bg-[#E6F4F1] dark:hover:bg-[#14B8A6]/20 cursor-pointer"
            >
              <Link2 className="w-3.5 h-3.5" />
              Salin Link Panel
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowPwModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5" />
            Ubah Password
          </button>
          <button
            type="button"
            onClick={refreshPanel}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30 dark:hover:text-red-400 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Keluar
          </button>
        </div>
      </div>

      {/* Gentle reminder to change initial admin password */}
      {isAdmin && user.usesDefaultPassword && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-200">
          <span className="inline-flex items-center gap-2">
            <Lock className="w-4 h-4 shrink-0" />
            Akun admin masih menggunakan password awal. Disarankan ganti password sebelum panel disewakan ke publik.
          </span>
          <button
            type="button"
            onClick={() => setShowPwModal(true)}
            className="font-semibold underline cursor-pointer"
          >
            Ganti Sekarang
          </button>
        </div>
      )}

      {/* Selected Server Detail (Console / Files / Settings) */}
      {activeServer ? (
        <PanelServerDetail
          server={activeServer}
          user={user}
          token={token}
          onBack={() => setSelectedServerId(null)}
          onServerUpdated={(updated, bootstrap) => {
            setServers((prev) => prev.map((s) => (s.idPanel === updated.idPanel ? updated : s)));
            if (bootstrap) {
              applyBootstrap({
                servers: bootstrap.servers,
                users: bootstrap.users,
                summary: bootstrap.summary as PanelSummary | undefined,
              });
            }
          }}
          onServerDeleted={(_idPanel, bootstrap) => {
            setSelectedServerId(null);
            if (bootstrap) {
              applyBootstrap({
                servers: bootstrap.servers,
                users: bootstrap.users,
                summary: bootstrap.summary as PanelSummary | undefined,
              });
            } else {
              refreshPanel();
            }
          }}
          onNotify={onNotify}
        />
      ) : (
        <>
          {/* KPI Summary Row */}
          {isAdmin && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { label: 'Total Panel Server', value: summary.totalServers },
                { label: 'Panel Berjalan', value: summary.runningServers },
                { label: 'User Penyewa', value: summary.totalUsers || 0 },
                { label: 'Estimasi Sewa / Bln', value: formatRupiah(summary.estimatedMonthlyRevenue || 0) },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-4"
                >
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{stat.label}</p>
                  <p className="font-display text-2xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">
                    {stat.value}
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* Admin View Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setViewTab('servers')}
                className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 cursor-pointer ${
                  viewTab === 'servers'
                    ? 'border-[#0F766E] dark:border-[#2DD4BF] text-[#0F766E] dark:text-[#2DD4BF]'
                    : 'border-transparent text-slate-500 dark:text-slate-400'
                }`}
              >
                <Server className="w-4 h-4" />
                Servers ({servers.length})
              </button>
              {isAdmin && (
                <>
                  <button
                    type="button"
                    onClick={() => setViewTab('users')}
                    className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 cursor-pointer ${
                      viewTab === 'users'
                        ? 'border-[#0F766E] dark:border-[#2DD4BF] text-[#0F766E] dark:text-[#2DD4BF]'
                        : 'border-transparent text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <Users className="w-4 h-4" />
                    Users & Akun ({users.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewTab('user_preview')}
                    className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 cursor-pointer ${
                      viewTab === 'user_preview'
                        ? 'border-[#0F766E] dark:border-[#2DD4BF] text-[#0F766E] dark:text-[#2DD4BF]'
                        : 'border-transparent text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <Eye className="w-4 h-4" />
                    Preview User Biasa
                  </button>
                </>
              )}
            </div>

            {isAdmin && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateUser(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Buat User + Panel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCsOwner(users.find((u) => u.role === 'user')?.idUser || user.idUser);
                    setShowCreateServer(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Server className="w-3.5 h-3.5" />
                  Tambah Server
                </button>
              </div>
            )}
          </div>

          {/* SERVERS GRID */}
          {viewTab === 'servers' && (
            <>
              {servers.length === 0 ? (
                <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center space-y-2">
                  <Server className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
                  <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                    Belum ada server panel
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {isAdmin
                      ? 'Buat user + panel baru dari tombol di atas atau lewat perintah bot .createpanel.'
                      : 'Admin panel belum menetapkan server untuk akun kamu.'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {servers.map((srv) => {
                    const dot =
                      srv.status === 'running'
                        ? 'bg-emerald-500'
                        : srv.status === 'suspended'
                        ? 'bg-amber-500'
                        : 'bg-slate-400';
                    return (
                      <div
                        key={srv.idPanel}
                        onClick={() => setSelectedServerId(srv.idPanel)}
                        className="group bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 hover:border-[#0F766E]/50 dark:hover:border-[#2DD4BF]/40 rounded-xl p-5 space-y-4 cursor-pointer transition-colors"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className={`w-2 h-2 rounded-full shrink-0 ${dot}`} />
                              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white truncate">
                                {srv.name}
                              </h3>
                            </div>
                            <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {srv.idPanel} · {srv.botMode === 'neara' ? 'Neara Bot' : 'SC Manual'}
                            </p>
                          </div>
                          <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#0F766E] dark:group-hover:text-[#2DD4BF] shrink-0 mt-1 transition-colors" />
                        </div>

                        <div className="grid grid-cols-3 gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                          <div className="flex items-center gap-1">
                            <MemoryStick className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#2DD4BF]" />
                            <span className="font-mono">{formatSpecChip(srv.specs.ramMb)}</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <Cpu className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#2DD4BF]" />
                            <span className="font-mono">{srv.specs.cpuPercent === 0 ? 'Unli' : `${srv.specs.cpuPercent}%`}</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <HardDrive className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#2DD4BF]" />
                            <span className="font-mono">{formatSpecChip(srv.specs.diskMb)}</span>
                          </div>
                        </div>

                        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="truncate">Owner: {srv.ownerName}</span>
                          <span className="font-mono shrink-0">
                            s/d {new Date(srv.expiresAt).toLocaleDateString('id-ID')}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* ADMIN USERS TABLE */}
          {isAdmin && viewTab === 'users' && (
            <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3 font-medium">User</th>
                      <th className="px-4 py-3 font-medium">ID</th>
                      <th className="px-4 py-3 font-medium">Email</th>
                      <th className="px-4 py-3 font-medium">Role</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {users.map((u) => (
                      <tr key={u.idUser} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                        <td className="px-4 py-3 font-medium text-slate-900 dark:text-white">{u.name}</td>
                        <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-300">
                          {u.idAdmin ? `Admin:${u.idAdmin}` : u.idUser}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-400">{u.email}</td>
                        <td className="px-4 py-3 capitalize">{u.role}</td>
                        <td className="px-4 py-3">
                          <span
                            className={
                              u.status === 'active'
                                ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                : 'text-amber-600 dark:text-amber-400 font-medium'
                            }
                          >
                            {u.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {u.idAdmin ? (
                            <span className="text-[11px] text-slate-400">Dilindungi</span>
                          ) : resetUserId === u.idUser ? (
                            <div className="inline-flex items-center gap-1.5">
                              <input
                                type="password"
                                placeholder="PW baru"
                                value={resetUserPw}
                                onChange={(e) => setResetUserPw(e.target.value)}
                                className="w-28 px-2 py-1 text-[11px] border border-slate-300 dark:border-slate-600 rounded bg-white dark:bg-slate-900"
                              />
                              <button
                                type="button"
                                onClick={() => handleResetUserPassword(u.idUser)}
                                className="px-2 py-1 text-[11px] font-semibold bg-[#0F766E] text-white rounded cursor-pointer"
                              >
                                OK
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setResetUserId(null);
                                  setResetUserPw('');
                                }}
                                className="px-2 py-1 text-[11px] border border-slate-300 dark:border-slate-600 rounded cursor-pointer"
                              >
                                Batal
                              </button>
                            </div>
                          ) : confirmDeleteUserId === u.idUser ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleDeleteUser(u.idUser)}
                                className="px-2 py-1 text-[11px] font-semibold bg-red-600 text-white rounded cursor-pointer"
                              >
                                Hapus
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUserId(null)}
                                className="px-2 py-1 text-[11px] border border-slate-300 dark:border-slate-600 rounded cursor-pointer"
                              >
                                Batal
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setResetUserId(u.idUser)}
                                className="text-slate-500 hover:text-[#0F766E] dark:hover:text-[#2DD4BF] cursor-pointer"
                                title="Reset password"
                              >
                                <KeyRound className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleUserStatus(u)}
                                className="text-[11px] font-medium text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                              >
                                {u.status === 'suspended' ? 'Aktifkan' : 'Suspend'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUserId(u.idUser)}
                                className="text-slate-400 hover:text-red-500 cursor-pointer"
                                title="Hapus user"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ADMIN: PREVIEW USER BIASA */}
          {isAdmin && viewTab === 'user_preview' && (() => {
            const sampleUser = users.find((u) => u.role === 'user') || null;
            const sampleServers = sampleUser
              ? servers.filter((s) => s.ownerUserId === sampleUser.idUser)
              : servers.slice(0, 1);
            const displayName = sampleUser?.name || 'User Penyewa';
            const displayId = sampleUser?.idUser || 'NH01';
            const displayEmail = sampleUser?.email || 'penyewa@email.com';
            const previewList: Array<Pick<PanelServer, 'idPanel' | 'name' | 'status' | 'botMode' | 'specs' | 'expiresAt'>> =
              sampleServers.length > 0
                ? sampleServers
                : [
                    {
                      idPanel: 'SRV01',
                      name: 'Panel Bot Penyewa',
                      status: 'running',
                      botMode: 'neara',
                      specs: { ramMb: 2048, cpuPercent: 100, diskMb: 5120, planLabel: '2GB', node: 'ID-01', location: 'Jakarta', egg: 'nodejs' },
                      expiresAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
                    },
                  ];

            const diffRows = [
              { label: 'Sidebar Admin (Ringkasan, Bisnis, Plugin, Settings, File)', user: false, admin: true },
              { label: 'KPI Statistik (Total Server, Revenue Bulanan, Total User)', user: false, admin: true },
              { label: 'Tab Users & Akun (Buat, Suspend, Reset PW, Hapus)', user: false, admin: true },
              { label: 'Tombol Buat User + Panel & Tambah Server', user: false, admin: true },
              { label: 'Tombol Salin Link Panel', user: false, admin: true },
              { label: 'Lihat Semua Server Milik Semua Penyewa', user: false, admin: true },
              { label: 'Lihat & Kelola Server Milik Sendiri (Start/Restart/Stop)', user: true, admin: true },
              { label: 'File Manager Terisolasi di Dalam Folder Panel', user: true, admin: true },
              { label: 'Ubah Password Akun Sendiri', user: true, admin: true },
            ];

            return (
              <div className="space-y-5">
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                  {/* Mockup: USER BIASA */}
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-[#F4F7F6] dark:bg-[#0B1114] overflow-hidden">
                    <div className="px-4 py-2.5 bg-slate-900 text-white flex items-center justify-between">
                      <span className="inline-flex items-center gap-2 text-xs font-semibold">
                        <Users className="w-3.5 h-3.5 text-slate-300" />
                        Tampilan User Biasa (?mode=panel)
                      </span>
                      <span className="text-[11px] font-mono text-slate-300">Tanpa Sidebar Admin</span>
                    </div>

                    {/* User minimal topbar */}
                    <div className="px-4 py-3 bg-white dark:bg-[#11191D] border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                      <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                        <Server className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#2DD4BF]" />
                        Neara Panel Hosting
                      </span>
                      <span className="text-[11px] text-slate-400">Terang / Gelap</span>
                    </div>

                    <div className="p-4 space-y-3.5">
                      {/* User session bar */}
                      <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-lg bg-[#0F766E]/10 dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#2DD4BF] flex items-center justify-center shrink-0">
                            <Server className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{displayName}</p>
                            <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                              {displayId} · {displayEmail}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                          <span className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700">Ubah PW</span>
                          <span className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700">Keluar</span>
                        </div>
                      </div>

                      {/* Only own server tab, NO KPI, NO create buttons */}
                      <div className="border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
                        <span className="px-3 py-2 text-xs font-medium border-b-2 border-[#0F766E] dark:border-[#2DD4BF] text-[#0F766E] dark:text-[#2DD4BF]">
                          Servers ({previewList.length})
                        </span>
                      </div>

                      <div className="grid grid-cols-1 gap-3">
                        {previewList.map((srv) => (
                          <div
                            key={srv.idPanel}
                            className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className={`w-2 h-2 rounded-full ${srv.status === 'running' ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                                  <p className="text-sm font-semibold text-slate-900 dark:text-white">{srv.name}</p>
                                </div>
                                <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                                  {srv.idPanel} · {srv.botMode === 'neara' ? 'Neara Bot' : 'SC Manual'}
                                </p>
                              </div>
                              <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                            </div>
                            <div className="flex items-center gap-4 text-[11px] font-mono text-slate-600 dark:text-slate-400">
                              <span>{formatSpecChip(srv.specs.ramMb)}</span>
                              <span>{srv.specs.cpuPercent === 0 ? 'Unli CPU' : `${srv.specs.cpuPercent}% CPU`}</span>
                              <span>{formatSpecChip(srv.specs.diskMb)} Disk</span>
                            </div>
                            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[10px] text-slate-500">
                              <span>Owner: {displayName}</span>
                              <span>s/d {new Date(srv.expiresAt).toLocaleDateString('id-ID')}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Mockup: ADMIN PANEL */}
                  <div className="rounded-2xl border border-[#0F766E]/35 dark:border-[#2DD4BF]/35 bg-[#F4F7F6] dark:bg-[#0B1114] overflow-hidden">
                    <div className="px-4 py-2.5 bg-[#0F766E] text-white flex items-center justify-between">
                      <span className="inline-flex items-center gap-2 text-xs font-semibold">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Tampilan Admin Panel (Penuh)
                      </span>
                      <span className="text-[11px] font-mono text-teal-100">Akses Penuh</span>
                    </div>

                    <div className="flex min-h-[340px]">
                      {/* Mini sidebar */}
                      <div className="w-36 shrink-0 bg-white dark:bg-[#11191D] border-r border-slate-200 dark:border-slate-800 p-2.5 space-y-1 text-[11px]">
                        {['Ringkasan', 'Panel WA', 'Terminal', 'Panel Hosting', 'Bisnis', 'Plugin', 'Owner & Akses', 'Pengaturan', 'File', 'Preview'].map((label) => (
                          <div
                            key={label}
                            className={`px-2 py-1.5 rounded-md truncate ${
                              label === 'Panel Hosting'
                                ? 'bg-[#0F766E]/10 dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#2DD4BF] font-semibold'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {label}
                          </div>
                        ))}
                      </div>

                      <div className="flex-1 p-3.5 space-y-3 min-w-0">
                        <div className="grid grid-cols-2 gap-2">
                          <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-lg p-2.5">
                            <p className="text-[10px] text-slate-400">Total Server</p>
                            <p className="font-mono text-base font-semibold text-slate-900 dark:text-white">{summary.totalServers}</p>
                          </div>
                          <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-lg p-2.5">
                            <p className="text-[10px] text-slate-400">Estimasi / Bulan</p>
                            <p className="font-mono text-sm font-semibold text-[#0F766E] dark:text-[#2DD4BF]">
                              {formatRupiah(summary.estimatedMonthlyRevenue || 0)}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                          <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-1">
                            <span className="font-semibold text-[#0F766E] dark:text-[#2DD4BF]">Servers ({servers.length})</span>
                            <span className="text-slate-500">Users ({users.length})</span>
                            <span className="text-slate-500">Preview</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <span className="px-2 py-1 rounded bg-[#0F766E] text-white font-medium">+ User + Panel</span>
                            <span className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300">+ Server</span>
                          </div>
                        </div>

                        <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2">
                          <p className="text-[11px] font-semibold text-slate-800 dark:text-slate-100">Semua Server & Kontrol Admin</p>
                          <div className="space-y-1.5">
                            {(servers.length > 0 ? servers.slice(0, 3) : previewList).map((srv) => (
                              <div
                                key={srv.idPanel}
                                className="flex items-center justify-between text-[11px] py-1.5 px-2 rounded-lg bg-slate-50 dark:bg-slate-900/60"
                              >
                                <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                  {srv.idPanel} · {srv.name}
                                </span>
                                <span className="font-mono text-[10px] text-emerald-600 dark:text-emerald-400 shrink-0 ml-2">
                                  {srv.status}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>

                        <p className="text-[10px] text-slate-500 dark:text-slate-400">
                          Admin juga dapat melihat link panel publik, reset password user, suspend akun, dan menghapus server/user.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Comparison Matrix */}
                <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                      Perbandingan Hak Akses User Biasa vs Admin Panel
                    </h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="px-5 py-2.5 font-medium">Fitur / Halaman</th>
                          <th className="px-5 py-2.5 font-medium text-center">User Biasa</th>
                          <th className="px-5 py-2.5 font-medium text-center">Admin Panel</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {diffRows.map((row) => (
                          <tr key={row.label} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                            <td className="px-5 py-2.5 text-slate-700 dark:text-slate-300">{row.label}</td>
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
            );
          })()}
        </>
      )}

      {/* MODAL: Create User + Panel */}
      {showCreateUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 dark:bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateUser}
            className="w-full max-w-xl bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-700 rounded-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Buat User & Panel Hosting
              </h3>
              <button type="button" onClick={() => setShowCreateUser(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Nama User *</label>
                <input
                  type="text"
                  required
                  value={cuName}
                  onChange={(e) => setCuName(e.target.value)}
                  placeholder="Contoh: Budi"
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Password *</label>
                <input
                  type="text"
                  required
                  value={cuPw}
                  onChange={(e) => setCuPw(e.target.value)}
                  placeholder="Password untuk penyewa"
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Email (opsional)</label>
                <input
                  type="email"
                  value={cuEmail}
                  onChange={(e) => setCuEmail(e.target.value)}
                  placeholder="nama@nearahost.id (otomatis jika kosong)"
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Catatan</label>
                <input
                  type="text"
                  value={cuNotes}
                  onChange={(e) => setCuNotes(e.target.value)}
                  placeholder="Misal: Sewa via WhatsApp"
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer pt-2 border-t border-slate-100 dark:border-slate-800">
              <input
                type="checkbox"
                checked={cuCreateServer}
                onChange={(e) => setCuCreateServer(e.target.checked)}
                className="rounded border-slate-300 text-[#0F766E]"
              />
              Sekaligus buatkan server panel untuk user ini
            </label>

            {cuCreateServer && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(presets).map(([key, p]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => applyPresetToCreateUser(key)}
                      className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-md border cursor-pointer ${
                        cuPreset === key
                          ? 'bg-[#0F766E] border-[#0F766E] text-white'
                          : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Nama Panel</label>
                    <input
                      type="text"
                      value={cuServerName}
                      onChange={(e) => setCuServerName(e.target.value)}
                      placeholder={cuName ? `Panel ${cuName}` : 'Bot Toko Budi'}
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Sumber Bot</label>
                    <select
                      value={cuBotMode}
                      onChange={(e) => setCuBotMode(e.target.value === 'custom' ? 'custom' : 'neara')}
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    >
                      <option value="neara">Neara Bot Bawaan</option>
                      <option value="custom">SC Manual (Upload di Panel &gt; Files)</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">RAM (MB)</label>
                    <input type="number" min={0} value={cuRam} onChange={(e) => setCuRam(Number(e.target.value))} className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900" />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">CPU (%)</label>
                    <input type="number" min={0} value={cuCpu} onChange={(e) => setCuCpu(Number(e.target.value))} className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900" />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">Disk (MB)</label>
                    <input type="number" min={0} value={cuDisk} onChange={(e) => setCuDisk(Number(e.target.value))} className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900" />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">Masa Aktif</label>
                    <input type="text" readOnly value="30 hari (1 bulan)" className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-100 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 cursor-default" />
                  </div>
                </div>
                <div className="max-w-[200px]">
                  <label className="block text-[10px] text-slate-500 mb-1">Harga Sewa / Bulan (Rp)</label>
                  <input type="number" min={0} value={cuPrice} onChange={(e) => setCuPrice(Number(e.target.value))} className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900" />
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button type="button" onClick={() => setShowCreateUser(false)} className="px-4 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                Batal
              </button>
              <button type="submit" disabled={creatingUser} className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#0F766E] text-white disabled:opacity-50 cursor-pointer">
                {creatingUser ? 'Membuat...' : 'Buat Sekarang'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: Add Server for Existing User */}
      {showCreateServer && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 dark:bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateServer}
            className="w-full max-w-lg bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-700 rounded-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Tambah Panel Server
              </h3>
              <button type="button" onClick={() => setShowCreateServer(false)} className="text-slate-400 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Pemilik (User)</label>
                <select value={csOwner} onChange={(e) => setCsOwner(e.target.value)} className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg">
                  {users.map((u) => (
                    <option key={u.idUser} value={u.idUser}>
                      {u.name} ({u.idAdmin || u.idUser})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Nama Panel *</label>
                <input type="text" required value={csName} onChange={(e) => setCsName(e.target.value)} placeholder="Bot Store" className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg" />
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {Object.entries(presets).map(([key, p]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => applyPresetToCreateServer(key)}
                  className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-md border cursor-pointer ${
                    csPreset === key
                      ? 'bg-[#0F766E] border-[#0F766E] text-white'
                      : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <input type="number" min={0} value={csRam} onChange={(e) => setCsRam(Number(e.target.value))} placeholder="RAM MB" className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900" />
              <input type="number" min={0} value={csCpu} onChange={(e) => setCsCpu(Number(e.target.value))} placeholder="CPU %" className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900" />
              <input type="number" min={0} value={csDisk} onChange={(e) => setCsDisk(Number(e.target.value))} placeholder="Disk MB" className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900" />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <select value={csBotMode} onChange={(e) => setCsBotMode(e.target.value === 'custom' ? 'custom' : 'neara')} className="px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900">
                <option value="neara">Neara Bot</option>
                <option value="custom">SC Manual</option>
              </select>
              <input type="text" readOnly value="30 hari (1 bulan)" className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-100 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 cursor-default" />
              <input type="number" min={0} value={csPrice} onChange={(e) => setCsPrice(Number(e.target.value))} placeholder="Rp/bln" className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900" />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button type="button" onClick={() => setShowCreateServer(false)} className="px-4 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                Batal
              </button>
              <button type="submit" disabled={creatingServer} className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#0F766E] text-white disabled:opacity-50 cursor-pointer">
                {creatingServer ? 'Membuat...' : 'Buat Panel'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: Copyable Receipt (Nama, PW, ID User, ID Panel, Spesifikasi Detail) */}
      {receiptText && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 dark:bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-700 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Data Akun & Spesifikasi Panel
              </h3>
              <button type="button" onClick={() => setReceiptText(null)} className="text-slate-400 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <pre className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B1114] border border-slate-200 dark:border-slate-800 text-xs font-mono whitespace-pre-wrap leading-relaxed text-slate-800 dark:text-slate-200 max-h-[60vh] overflow-y-auto">
              {receiptText}
            </pre>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={handleCopyReceipt}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0F766E] text-white cursor-pointer"
              >
                {copiedReceipt ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedReceipt ? 'Tersalin' : 'Salin untuk Dikirim'}
              </button>
              <button type="button" onClick={() => setReceiptText(null)} className="px-4 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Change Own Password */}
      {showPwModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 dark:bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleChangeOwnPassword}
            className="w-full max-w-sm bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-700 rounded-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Ubah Password Akun
              </h3>
              <button type="button" onClick={() => setShowPwModal(false)} className="text-slate-400 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Password Lama</label>
              <input type="password" required value={curPw} onChange={(e) => setCurPw(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900" />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Password Baru (min. 4 karakter)</label>
              <input type="password" required minLength={4} value={newPw} onChange={(e) => setNewPw(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowPwModal(false)} className="px-3.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                Batal
              </button>
              <button type="submit" disabled={savingPw} className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#0F766E] text-white disabled:opacity-50 cursor-pointer">
                {savingPw ? 'Menyimpan...' : 'Simpan'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
