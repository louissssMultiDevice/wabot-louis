import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  ArrowLeft,
  Terminal,
  FolderOpen,
  Settings,
  Play,
  RotateCw,
  Square,
  ZapOff,
  Cpu,
  HardDrive,
  MemoryStick,
  Clock,
  Upload,
  FolderPlus,
  FilePlus2,
  FileCode2,
  Folder,
  Download,
  Trash2,
  Save,
  X,
  Bot,
  Plus,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Check,
  CornerDownLeft,
} from 'lucide-react';
import type { PanelFileEntry, PanelServer, PanelUser } from '../../types';

type ServerTab = 'console' | 'files' | 'settings';

interface PanelServerDetailProps {
  server: PanelServer;
  user: PanelUser;
  token: string;
  onBack: () => void;
  onServerUpdated: (server: PanelServer, bootstrap?: { servers?: PanelServer[]; users?: PanelUser[]; summary?: Record<string, unknown> }) => void;
  onServerDeleted: (idPanel: string, bootstrap?: { servers?: PanelServer[]; users?: PanelUser[]; summary?: Record<string, unknown> }) => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatUptime(sec: number): string {
  if (!sec || sec <= 0) return 'Offline';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}j ${m}m ${s}d`;
  if (m > 0) return `${m}m ${s}d`;
  return `${s}d`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Gagal membaca file yang dipilih.'));
    reader.readAsDataURL(file);
  });
}

export function PanelServerDetail({
  server,
  user,
  token,
  onBack,
  onServerUpdated,
  onServerDeleted,
  onNotify,
}: PanelServerDetailProps) {
  const isAdmin = user.role === 'admin';
  const [tab, setTab] = useState<ServerTab>('console');
  const [powerLoading, setPowerLoading] = useState<string | null>(null);

  // Console state
  const [cmdInput, setCmdInput] = useState('');
  const [sendingCmd, setSendingCmd] = useState(false);
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [copiedLogs, setCopiedLogs] = useState(false);
  const consoleEndRef = useRef<HTMLDivElement>(null);
  const consoleInputRef = useRef<HTMLInputElement>(null);
  const CONSOLE_COMMANDS = ['help', 'status', 'files', 'check', 'env', 'start', 'restart', 'stop', 'kill', 'clear'];

  // Files state
  const [currentDir, setCurrentDir] = useState('');
  const [files, setFiles] = useState<PanelFileEntry[]>([]);
  const [totalBytes, setTotalBytes] = useState(0);
  const [filesLoading, setFilesLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [extractZip, setExtractZip] = useState(true);
  const [newEntryMode, setNewEntryMode] = useState<'file' | 'folder' | null>(null);
  const [newEntryName, setNewEntryName] = useState('');
  const [editingFile, setEditingFile] = useState<{ path: string; name: string; content: string; saved: string; editable: boolean; reason?: string } | null>(null);
  const [savingFile, setSavingFile] = useState(false);
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [confirmResetFiles, setConfirmResetFiles] = useState(false);
  const [confirmDeletePanel, setConfirmDeletePanel] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  // Settings state
  const [sName, setSName] = useState(server.name);
  const [sDesc, setSDesc] = useState(server.description);
  const [sBotMode, setSBotMode] = useState<'neara' | 'custom'>(server.botMode);
  const [sStartup, setSStartup] = useState(server.startupCmd);
  const [sEntry, setSEntry] = useState(server.entryFile);
  const [sEnvRows, setSEnvRows] = useState<Array<{ key: string; value: string }>>(() =>
    Object.entries(server.envVars || {}).map(([key, value]) => ({ key, value }))
  );
  const [sRam, setSRam] = useState(server.specs.ramMb);
  const [sCpu, setSCpu] = useState(server.specs.cpuPercent);
  const [sDisk, setSDisk] = useState(server.specs.diskMb);
  const [sNode, setSNode] = useState(server.specs.node);
  const [sLocation, setSLocation] = useState(server.specs.location);
  const [sPrice, setSPrice] = useState(server.priceMonthly);
  const [sExpiry, setSExpiry] = useState(server.expiresAt ? server.expiresAt.slice(0, 10) : '');
  const [savingSettings, setSavingSettings] = useState(false);
  const [deployingNeara, setDeployingNeara] = useState(false);

  const authHeaders = useCallback(
    (extra?: Record<string, string>) => ({
      Authorization: `Bearer ${token}`,
      ...(extra || {}),
    }),
    [token]
  );

  // Keep settings form synced when switching servers
  useEffect(() => {
    setSName(server.name);
    setSDesc(server.description);
    setSBotMode(server.botMode);
    setSStartup(server.startupCmd);
    setSEntry(server.entryFile);
    setSEnvRows(Object.entries(server.envVars || {}).map(([key, value]) => ({ key, value })));
    setSRam(server.specs.ramMb);
    setSCpu(server.specs.cpuPercent);
    setSDisk(server.specs.diskMb);
    setSNode(server.specs.node);
    setSLocation(server.specs.location);
    setSPrice(server.priceMonthly);
    setSExpiry(server.expiresAt ? server.expiresAt.slice(0, 10) : '');
  }, [server.idPanel, server.updatedAt]);

  useEffect(() => {
    if (tab === 'console') {
      consoleEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [server.consoleLogs.length, tab]);

  const loadFiles = useCallback(
    async (dir = currentDir) => {
      setFilesLoading(true);
      try {
        const res = await fetch(
          `/api/panel/servers/${encodeURIComponent(server.idPanel)}/files?dir=${encodeURIComponent(dir)}`,
          { headers: authHeaders() }
        );
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Gagal memuat daftar file.');
        setCurrentDir(json.currentPath || '');
        setFiles(Array.isArray(json.items) ? json.items : []);
        setTotalBytes(Number(json.totalBytes || 0));
      } catch (err) {
        onNotify('err', err instanceof Error ? err.message : 'Gagal memuat file panel.');
      } finally {
        setFilesLoading(false);
      }
    },
    [authHeaders, currentDir, onNotify, server.idPanel]
  );

  useEffect(() => {
    if (tab === 'files') {
      loadFiles(currentDir);
    }
  }, [tab, server.idPanel]);

  const handlePower = async (action: 'start' | 'restart' | 'stop' | 'kill') => {
    setPowerLoading(action);
    try {
      const res = await fetch(`/api/panel/servers/${encodeURIComponent(server.idPanel)}/power`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal menjalankan aksi power.');
      onServerUpdated(json.server, json);
      onNotify(
        json.server.status === 'running' ? 'ok' : 'ok',
        action === 'start'
          ? `Start diproses (${json.server.status}).`
          : action === 'restart'
          ? `Restart diproses (${json.server.status}).`
          : `Panel dihentikan (${action}).`
      );
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal menjalankan aksi power.');
    } finally {
      setPowerLoading(null);
    }
  };

  const handleConsoleSubmit = async (cmdToRun?: string) => {
    const command = (cmdToRun ?? cmdInput).trim();
    if (!command) return;
    const lower = command.toLowerCase();
    // Friendly client-side guard matching button state rules
    if (lower === 'start' && server.status === 'running') {
      onNotify('err', 'Server sudah berjalan — gunakan Restart atau Stop.');
      if (!cmdToRun) setCmdInput('');
      return;
    }
    if (['stop', 'kill', 'restart'].includes(lower) && server.status !== 'running') {
      onNotify('err', 'Server sedang offline — klik Start terlebih dahulu.');
      if (!cmdToRun) setCmdInput('');
      return;
    }
    setSendingCmd(true);
    try {
      const res = await fetch(`/api/panel/servers/${encodeURIComponent(server.idPanel)}/console`, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ command }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal mengirim perintah.');
      onServerUpdated(json.server);
      setCmdHistory((prev) => {
        const next = prev[prev.length - 1] === command ? prev : [...prev.slice(-39), command];
        return next;
      });
      setHistoryIdx(-1);
      if (!cmdToRun) setCmdInput('');
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal menjalankan perintah.');
    } finally {
      setSendingCmd(false);
      if (tab === 'console') {
        window.setTimeout(() => consoleInputRef.current?.focus(), 0);
      }
    }
  };

  const handleConsoleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      if (cmdHistory.length === 0) return;
      e.preventDefault();
      const nextIdx = historyIdx === -1 ? cmdHistory.length - 1 : Math.max(0, historyIdx - 1);
      setHistoryIdx(nextIdx);
      setCmdInput(cmdHistory[nextIdx]);
    } else if (e.key === 'ArrowDown') {
      if (historyIdx === -1) return;
      e.preventDefault();
      const nextIdx = historyIdx + 1;
      if (nextIdx >= cmdHistory.length) {
        setHistoryIdx(-1);
        setCmdInput('');
      } else {
        setHistoryIdx(nextIdx);
        setCmdInput(cmdHistory[nextIdx]);
      }
    } else if (e.key === 'Tab') {
      const typed = cmdInput.trim().toLowerCase();
      if (!typed) return;
      const match = CONSOLE_COMMANDS.find((c) => c.startsWith(typed) && c !== typed);
      if (match) {
        e.preventDefault();
        setCmdInput(match);
      }
    }
  };

  const handleCopyLogs = async () => {
    const lines = (server.consoleLogs || []).map((l) => {
      const ts = new Date(l.ts).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      return `[${ts}] ${l.message}`;
    });
    if (lines.length === 0) return;
    await navigator.clipboard.writeText(lines.join('\n')).catch(() => {});
    setCopiedLogs(true);
    window.setTimeout(() => setCopiedLogs(false), 1600);
  };

  const openFile = async (relPath: string) => {
    try {
      const res = await fetch(
        `/api/panel/servers/${encodeURIComponent(server.idPanel)}/files/content?path=${encodeURIComponent(relPath)}`,
        { headers: authHeaders() }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal membaca file.');
      setEditingFile({
        path: json.path,
        name: json.name,
        content: json.content || '',
        saved: json.content || '',
        editable: Boolean(json.editable),
        reason: json.reason,
      });
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal membuka file.');
    }
  };

  const saveEditedFile = async () => {
    if (!editingFile || !editingFile.editable) return;
    setSavingFile(true);
    try {
      const res = await fetch(`/api/panel/servers/${encodeURIComponent(server.idPanel)}/files/content`, {
        method: 'PUT',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ path: editingFile.path, content: editingFile.content }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal menyimpan file.');
      setEditingFile((prev) => (prev ? { ...prev, saved: prev.content } : null));
      onNotify('ok', `File "${editingFile.name}" disimpan.`);
      loadFiles(currentDir);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal menyimpan file.');
    } finally {
      setSavingFile(false);
    }
  };

  const handleCreateEntry = async () => {
    const clean = newEntryName.trim().replace(/^\/+|\/+$/g, '');
    if (!clean) return;
    const relPath = currentDir ? `${currentDir}/${clean}` : clean;
    try {
      if (newEntryMode === 'folder') {
        const res = await fetch(`/api/panel/servers/${encodeURIComponent(server.idPanel)}/files/folder`, {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ path: relPath }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Gagal membuat folder.');
        onNotify('ok', `Folder "${clean}" dibuat.`);
      } else {
        const res = await fetch(`/api/panel/servers/${encodeURIComponent(server.idPanel)}/files/content`, {
          method: 'PUT',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ path: relPath, content: '' }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Gagal membuat file.');
        onNotify('ok', `File "${clean}" dibuat.`);
      }
      setNewEntryMode(null);
      setNewEntryName('');
      await loadFiles(currentDir);
      if (newEntryMode === 'file') {
        openFile(relPath);
      }
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal membuat item baru.');
    }
  };

  const handleUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files;
    if (!selected || selected.length === 0) return;
    setUploading(true);
    try {
      for (const file of Array.from(selected)) {
        const contentBase64 = await fileToBase64(file);
        const isZip = file.name.toLowerCase().endsWith('.zip');
        const res = await fetch(`/api/panel/servers/${encodeURIComponent(server.idPanel)}/files/upload`, {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            dir: currentDir,
            fileName: file.name,
            contentBase64,
            extractZip: isZip && extractZip,
          }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || `Gagal mengunggah ${file.name}.`);
        if (json.extractedCount !== undefined) {
          onNotify('ok', `Arsip "${file.name}" diekstrak (${json.extractedCount} file) — mode SC Manual aktif.`);
        } else {
          onNotify('ok', `File "${file.name}" berhasil diunggah.`);
        }
      }
      await loadFiles(currentDir);
      // Refresh server metadata in case botMode switched to custom
      const sRes = await fetch(`/api/panel/servers/${encodeURIComponent(server.idPanel)}`, {
        headers: authHeaders(),
      });
      if (sRes.ok) {
        const sJson = await sRes.json();
        if (sJson.server) onServerUpdated(sJson.server);
      }
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal mengunggah file.');
    } finally {
      setUploading(false);
      if (uploadInputRef.current) uploadInputRef.current.value = '';
    }
  };

  const handleDownloadFile = async (entry: PanelFileEntry) => {
    try {
      const res = await fetch(
        `/api/panel/servers/${encodeURIComponent(server.idPanel)}/files/download?path=${encodeURIComponent(entry.path)}`,
        { headers: authHeaders() }
      );
      if (!res.ok) throw new Error('Gagal mengunduh file.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = entry.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal mengunduh file.');
    }
  };

  const handleDeleteEntry = async (relPath: string) => {
    try {
      const res = await fetch(
        `/api/panel/servers/${encodeURIComponent(server.idPanel)}/files?path=${encodeURIComponent(relPath)}`,
        { method: 'DELETE', headers: authHeaders() }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal menghapus item.');
      setConfirmDeletePath(null);
      if (editingFile?.path === relPath) setEditingFile(null);
      onNotify('ok', `"${relPath}" dihapus.`);
      loadFiles(currentDir);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal menghapus item.');
    }
  };

  const handleDeployNeara = async () => {
    setDeployingNeara(true);
    try {
      const res = await fetch(`/api/panel/servers/${encodeURIComponent(server.idPanel)}/files/deploy-neara`, {
        method: 'POST',
        headers: authHeaders(),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal memasang template Neara Bot.');
      if (json.server) onServerUpdated(json.server);
      setCurrentDir('');
      setFiles(Array.isArray(json.items) ? json.items : []);
      setTotalBytes(Number(json.totalBytes || 0));
      onNotify('ok', 'Template Neara Bot berhasil dipasang ke panel ini.');
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal memasang Neara Bot.');
    } finally {
      setDeployingNeara(false);
    }
  };

  const handleResetFiles = async () => {
    try {
      const res = await fetch(`/api/panel/servers/${encodeURIComponent(server.idPanel)}/files/reset`, {
        method: 'POST',
        headers: authHeaders(),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal mereset folder.');
      setConfirmResetFiles(false);
      setEditingFile(null);
      setCurrentDir('');
      setFiles([]);
      setTotalBytes(0);
      onNotify('ok', 'Seluruh file workspace panel telah dikosongkan.');
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal mereset file.');
    }
  };

  const handleSaveSettings = async () => {
    setSavingSettings(true);
    try {
      const envVars: Record<string, string> = {};
      for (const row of sEnvRows) {
        const k = row.key.trim();
        if (k) envVars[k] = row.value;
      }
      const payload: Record<string, unknown> = {
        name: sName,
        description: sDesc,
        botMode: sBotMode,
        startupCmd: sStartup,
        entryFile: sEntry,
        envVars,
      };
      if (isAdmin) {
        payload.specs = {
          ramMb: Number(sRam) || 0,
          cpuPercent: Number(sCpu) || 0,
          diskMb: Number(sDisk) || 0,
          node: sNode,
          location: sLocation,
        };
        payload.priceMonthly = Number(sPrice) || 0;
        if (sExpiry) payload.expiresAt = new Date(`${sExpiry}T23:59:59.000Z`).toISOString();
      }
      const res = await fetch(`/api/panel/servers/${encodeURIComponent(server.idPanel)}/settings`, {
        method: 'PATCH',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal menyimpan pengaturan panel.');
      onServerUpdated(json.server, json);
      onNotify('ok', 'Pengaturan panel berhasil disimpan.');
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleToggleSuspend = async () => {
    const nextStatus = server.status === 'suspended' ? 'offline' : 'suspended';
    try {
      const res = await fetch(`/api/panel/servers/${encodeURIComponent(server.idPanel)}/settings`, {
        method: 'PATCH',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal mengubah status panel.');
      onServerUpdated(json.server, json);
      onNotify('ok', nextStatus === 'suspended' ? 'Panel disuspend.' : 'Panel diaktifkan kembali.');
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal mengubah status panel.');
    }
  };

  const handleDeletePanel = async () => {
    try {
      const res = await fetch(`/api/panel/servers/${encodeURIComponent(server.idPanel)}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal menghapus panel.');
      onNotify('ok', `Panel ${server.idPanel} dihapus.`);
      onServerDeleted(server.idPanel, json);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Gagal menghapus panel.');
    }
  };

  const breadcrumbs = currentDir ? currentDir.split('/').filter(Boolean) : [];
  const ramPct = server.metrics.ramMaxMb > 0 ? Math.min(100, Math.round((server.metrics.ramUsedMb / server.metrics.ramMaxMb) * 100)) : 8;
  const cpuPct = server.metrics.cpuMaxPercent > 0 ? Math.min(100, Math.round((server.metrics.cpuUsedPercent / server.metrics.cpuMaxPercent) * 100)) : 6;
  const diskPct = server.metrics.diskMaxMb > 0 ? Math.min(100, Math.round((server.metrics.diskUsedMb / server.metrics.diskMaxMb) * 100)) : 4;

  const statusColor =
    server.status === 'running'
      ? 'bg-emerald-500'
      : server.status === 'suspended'
      ? 'bg-amber-500'
      : 'bg-slate-400';

  const statusText =
    server.status === 'running'
      ? 'Berjalan'
      : server.status === 'suspended'
      ? 'Disuspend'
      : 'Offline';

  return (
    <div className="space-y-5 animate-panel-in">
      {/* Top Server Bar */}
      <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="mt-0.5 p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            title="Kembali ke daftar panel"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${statusColor}`} />
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white truncate">
                {server.name}
              </h2>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                {server.idPanel}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {statusText} · {server.botMode === 'neara' ? 'Neara Bot Bawaan' : 'SC Manual'} · Owner: {server.ownerName} ({server.ownerUserId}) · {server.specs.node}
            </p>
          </div>
        </div>

        {/* Pterodactyl Power Controls (strictly enabled only when valid for current state) */}
        {(() => {
          const isRunning = server.status === 'running';
          const isSuspended = server.status === 'suspended';
          const canStart = !powerLoading && !isSuspended && !isRunning;
          const canRestart = !powerLoading && !isSuspended && isRunning;
          const canStop = !powerLoading && !isSuspended && isRunning;
          const canKill = !powerLoading && !isSuspended && isRunning;
          return (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={!canStart}
                onClick={() => handlePower('start')}
                title={
                  isSuspended
                    ? 'Panel sedang disuspend'
                    : isRunning
                    ? 'Panel sudah berjalan — gunakan Restart atau Stop'
                    : 'Jalankan panel'
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                <Play className="w-3.5 h-3.5" />
                {powerLoading === 'start' ? 'Memulai...' : 'Start'}
              </button>
              <button
                type="button"
                disabled={!canRestart}
                onClick={() => handlePower('restart')}
                title={
                  isSuspended
                    ? 'Panel sedang disuspend'
                    : !isRunning
                    ? 'Panel sedang offline — klik Start dulu'
                    : 'Muat ulang panel'
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                <RotateCw className={`w-3.5 h-3.5 ${powerLoading === 'restart' ? 'animate-spin' : ''}`} />
                {powerLoading === 'restart' ? 'Restart...' : 'Restart'}
              </button>
              <button
                type="button"
                disabled={!canStop}
                onClick={() => handlePower('stop')}
                title={
                  isSuspended
                    ? 'Panel sedang disuspend'
                    : !isRunning
                    ? 'Panel sudah offline'
                    : 'Hentikan panel secara normal'
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                <Square className="w-3.5 h-3.5" />
                {powerLoading === 'stop' ? 'Menghentikan...' : 'Stop'}
              </button>
              <button
                type="button"
                disabled={!canKill}
                onClick={() => handlePower('kill')}
                title={
                  isSuspended
                    ? 'Panel sedang disuspend'
                    : !isRunning
                    ? 'Panel sudah offline'
                    : 'Hentikan paksa panel'
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                <ZapOff className="w-3.5 h-3.5" />
                {powerLoading === 'kill' ? 'Killing...' : 'Kill'}
              </button>
            </div>
          );
        })()}
      </div>

      {/* Sub-navigation Tabs: Console | Files | Settings */}
      <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800">
        {(
          [
            { id: 'console', label: 'Console', icon: Terminal },
            { id: 'files', label: 'Files', icon: FolderOpen },
            { id: 'settings', label: 'Settings', icon: Settings },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
                active
                  ? 'border-[#0F766E] dark:border-[#2DD4BF] text-[#0F766E] dark:text-[#2DD4BF]'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="w-4 h-4" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: CONSOLE */}
      {tab === 'console' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div className="xl:col-span-8 bg-[#0D1418] border border-slate-800 rounded-xl overflow-hidden flex flex-col">
            <div className="px-4 py-2.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-[#090F12]">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    server.status === 'running'
                      ? 'bg-emerald-400 animate-pulse'
                      : server.status === 'suspended'
                      ? 'bg-amber-400'
                      : 'bg-slate-500'
                  }`}
                />
                <span className="font-mono text-xs text-slate-300 truncate">
                  neara@{server.idPanel.toLowerCase()}:~$ <span className="text-slate-500">{server.startupCmd}</span>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(['help', 'status', 'check', 'files', 'env', 'clear'] as const).map((qc) => (
                  <button
                    key={qc}
                    type="button"
                    disabled={sendingCmd}
                    onClick={() => handleConsoleSubmit(qc)}
                    className="px-2 py-1 text-[11px] font-mono text-slate-300 bg-slate-800/80 hover:bg-slate-700 hover:text-white rounded transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {qc}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={handleCopyLogs}
                  disabled={(server.consoleLogs || []).length === 0}
                  title="Salin seluruh log console"
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono text-slate-300 bg-slate-800/80 hover:bg-slate-700 hover:text-white rounded transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  {copiedLogs ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  {copiedLogs ? 'Disalin' : 'Salin'}
                </button>
              </div>
            </div>
            <div
              onClick={() => {
                if (window.getSelection()?.toString()) return;
                consoleInputRef.current?.focus();
              }}
              className="p-4 font-mono text-[12.5px] leading-relaxed min-h-[380px] max-h-[460px] overflow-y-auto space-y-1.5 cursor-text select-text"
            >
              {(server.consoleLogs || []).length === 0 ? (
                <p className="text-slate-500">
                  Console siap digunakan. Klik <strong className="text-slate-300">Start</strong> atau ketik{' '}
                  <code className="text-[#2DD4BF]">help</code> di bawah.
                </p>
              ) : (
                server.consoleLogs.map((log, i) => (
                  <div key={`${log.ts}-${i}`} className="flex gap-2.5 break-words">
                    <span className="text-slate-600 shrink-0 tabular-nums text-[11px] pt-[1px]">
                      {new Date(log.ts).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                    </span>
                    <span
                      className={
                        log.level === 'err'
                          ? 'text-red-400'
                          : log.level === 'warn'
                          ? 'text-amber-300'
                          : log.level === 'ok'
                          ? 'text-emerald-400'
                          : log.level === 'cmd'
                          ? 'text-cyan-300 font-medium'
                          : 'text-slate-200'
                      }
                    >
                      {log.message}
                    </span>
                  </div>
                ))
              )}
              <div ref={consoleEndRef} />
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleConsoleSubmit();
              }}
              className="border-t border-slate-800 px-3.5 py-2.5 flex items-center gap-2.5 bg-[#090F12] focus-within:ring-1 focus-within:ring-inset focus-within:ring-[#2DD4BF]/50"
            >
              <span className="font-mono text-xs text-[#2DD4BF] shrink-0 select-none">
                neara@{server.idPanel.toLowerCase()}:~$
              </span>
              <input
                ref={consoleInputRef}
                type="text"
                value={cmdInput}
                onChange={(e) => {
                  setCmdInput(e.target.value);
                  setHistoryIdx(-1);
                }}
                onKeyDown={handleConsoleKeyDown}
                placeholder="Ketik perintah (↑/↓ riwayat, Tab lengkapi)..."
                className="flex-1 bg-transparent text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none min-w-0"
              />
              <button
                type="submit"
                disabled={sendingCmd || !cmdInput.trim()}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md bg-[#0F766E] hover:bg-[#0D5E58] text-white disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors shrink-0"
              >
                <CornerDownLeft className="w-3 h-3" />
                {sendingCmd ? '...' : 'Kirim'}
              </button>
            </form>
          </div>

          <div className="xl:col-span-4 space-y-3">
            {[
              {
                label: 'Memori (RAM)',
                icon: MemoryStick,
                value:
                  server.metrics.ramMaxMb > 0
                    ? `${server.metrics.ramUsedMb} / ${server.metrics.ramMaxMb} MB`
                    : `${server.metrics.ramUsedMb} MB / Unlimited`,
                pct: server.status === 'running' ? ramPct : 0,
              },
              {
                label: 'CPU Load',
                icon: Cpu,
                value:
                  server.metrics.cpuMaxPercent > 0
                    ? `${server.metrics.cpuUsedPercent}% / ${server.metrics.cpuMaxPercent}%`
                    : `${server.metrics.cpuUsedPercent}% / Unlimited`,
                pct: server.status === 'running' ? cpuPct : 0,
              },
              {
                label: 'Disk Penyimpanan',
                icon: HardDrive,
                value:
                  server.metrics.diskMaxMb > 0
                    ? `${server.metrics.diskUsedMb} / ${server.metrics.diskMaxMb} MB`
                    : `${server.metrics.diskUsedMb} MB / Unlimited`,
                pct: diskPct,
              },
              {
                label: 'Uptime Panel',
                icon: Clock,
                value: formatUptime(server.metrics.uptimeSec),
                pct: server.status === 'running' ? 100 : 0,
              },
            ].map((m) => {
              const Icon = m.icon;
              return (
                <div
                  key={m.label}
                  className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-4"
                >
                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <Icon className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#2DD4BF]" />
                      {m.label}
                    </span>
                    <span className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">{m.value}</span>
                  </div>
                  <div className="mt-2.5 h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#0F766E] dark:bg-[#2DD4BF] transition-all duration-300"
                      style={{ width: `${m.pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
            <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs space-y-1.5 text-slate-600 dark:text-slate-400">
              <div className="flex justify-between">
                <span>Paket</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">{server.specs.planLabel}</span>
              </div>
              <div className="flex justify-between">
                <span>Lokasi</span>
                <span className="font-mono text-slate-900 dark:text-slate-100">{server.specs.location}</span>
              </div>
              <div className="flex justify-between">
                <span>Entry File</span>
                <span className="font-mono text-slate-900 dark:text-slate-100">{server.entryFile}</span>
              </div>
              <div className="flex justify-between">
                <span>Aktif s/d</span>
                <span className="font-mono text-slate-900 dark:text-slate-100">
                  {new Date(server.expiresAt).toLocaleDateString('id-ID')}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PANEL > FILES (Neara Bot Template OR Manual SC Upload) */}
      {tab === 'files' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => loadFiles('')}
                className="font-mono font-semibold text-[#0F766E] dark:text-[#2DD4BF] hover:underline cursor-pointer"
              >
                /home/container
              </button>
              {breadcrumbs.map((seg, i) => {
                const target = breadcrumbs.slice(0, i + 1).join('/');
                return (
                  <React.Fragment key={target}>
                    <span className="text-slate-400">/</span>
                    <button
                      type="button"
                      onClick={() => loadFiles(target)}
                      className="font-mono text-slate-700 dark:text-slate-200 hover:underline cursor-pointer"
                    >
                      {seg}
                    </button>
                  </React.Fragment>
                );
              })}
              <span className="ml-2 font-mono text-[11px] text-slate-400 tabular-nums">
                ({formatBytes(totalBytes)})
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDeployNeara}
                disabled={deployingNeara}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white disabled:opacity-50 cursor-pointer"
              >
                <Bot className="w-3.5 h-3.5" />
                {deployingNeara ? 'Memasang...' : 'Pakai Neara Bot'}
              </button>

              <input
                ref={uploadInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={handleUploadFiles}
              />
              <button
                type="button"
                onClick={() => uploadInputRef.current?.click()}
                disabled={uploading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                {uploading ? 'Mengunggah...' : 'Upload SC Manual'}
              </button>

              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 cursor-pointer select-none px-1">
                <input
                  type="checkbox"
                  checked={extractZip}
                  onChange={(e) => setExtractZip(e.target.checked)}
                  className="rounded border-slate-300 text-[#0F766E]"
                />
                Ekstrak .zip
              </label>

              <button
                type="button"
                onClick={() => {
                  setNewEntryMode('file');
                  setNewEntryName('');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                title="Buat file baru"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewEntryMode('folder');
                  setNewEntryName('');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                title="Buat folder baru"
              >
                <FolderPlus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => loadFiles(currentDir)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                title="Muat ulang daftar file"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${filesLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {newEntryMode && (
            <div className="bg-white dark:bg-[#11191D] border border-[#0F766E]/40 rounded-xl p-3.5 flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                {newEntryMode === 'folder' ? 'Nama Folder Baru:' : 'Nama File Baru:'}
              </span>
              <input
                type="text"
                autoFocus
                value={newEntryName}
                onChange={(e) => setNewEntryName(e.target.value)}
                placeholder={newEntryMode === 'folder' ? 'plugins' : 'index.js'}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCreateEntry();
                  if (e.key === 'Escape') setNewEntryMode(null);
                }}
                className="flex-1 min-w-[180px] px-3 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={handleCreateEntry}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0F766E] text-white cursor-pointer"
              >
                Buat
              </button>
              <button
                type="button"
                onClick={() => setNewEntryMode(null)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Batal
              </button>
            </div>
          )}

          {editingFile ? (
            <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <FileCode2 className="w-4 h-4 text-[#0F766E] dark:text-[#2DD4BF] shrink-0" />
                  <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {editingFile.path}
                  </span>
                  {editingFile.content !== editingFile.saved && (
                    <span className="text-[11px] text-amber-600 dark:text-amber-400">• belum disimpan</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {editingFile.editable && (
                    <button
                      type="button"
                      onClick={saveEditedFile}
                      disabled={savingFile || editingFile.content === editingFile.saved}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white disabled:opacity-45 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {savingFile ? 'Menyimpan...' : 'Simpan'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setEditingFile(null)}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    title="Tutup editor"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              {editingFile.editable ? (
                <textarea
                  value={editingFile.content}
                  onChange={(e) => setEditingFile((prev) => (prev ? { ...prev, content: e.target.value } : null))}
                  spellCheck={false}
                  className="w-full h-[420px] p-4 font-mono text-xs leading-relaxed bg-[#0D1418] text-slate-100 focus:outline-none resize-y"
                />
              ) : (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  {editingFile.reason || 'File ini tidak dapat diedit secara inline.'}
                </div>
              )}
            </div>
          ) : (
            <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              {currentDir && (
                <button
                  type="button"
                  onClick={() => {
                    const parent = currentDir.split('/').slice(0, -1).join('/');
                    loadFiles(parent);
                  }}
                  className="w-full px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2.5 text-xs font-mono text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                >
                  <Folder className="w-4 h-4" /> ..
                </button>
              )}
              {files.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-200">Folder ini masih kosong</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Klik <strong>Pakai Neara Bot</strong> untuk memasang script bawaan, atau klik <strong>Upload SC Manual</strong> untuk mengunggah file bot / arsip .zip.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {files.map((item) => (
                    <div
                      key={item.path}
                      className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    >
                      <button
                        type="button"
                        onClick={() => (item.type === 'dir' ? loadFiles(item.path) : openFile(item.path))}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        {item.type === 'dir' ? (
                          <Folder className="w-4 h-4 text-amber-500 shrink-0" />
                        ) : (
                          <FileCode2 className="w-4 h-4 text-[#0F766E] dark:text-[#2DD4BF] shrink-0" />
                        )}
                        <span className="font-mono text-xs text-slate-900 dark:text-slate-100 truncate">
                          {item.name}
                        </span>
                      </button>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="hidden sm:inline font-mono text-[11px] text-slate-400 tabular-nums w-20 text-right">
                          {item.type === 'dir' ? 'Folder' : formatBytes(item.size)}
                        </span>
                        {item.type === 'file' && (
                          <button
                            type="button"
                            onClick={() => handleDownloadFile(item)}
                            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                            title="Unduh file"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {confirmDeletePath === item.path ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDeleteEntry(item.path)}
                              className="px-2 py-1 text-[10px] font-semibold bg-red-600 text-white rounded cursor-pointer"
                            >
                              Hapus
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeletePath(null)}
                              className="px-2 py-1 text-[10px] bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded cursor-pointer"
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeletePath(item.path)}
                            className="p-1.5 text-slate-400 hover:text-red-500 cursor-pointer"
                            title="Hapus"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: PANEL > SETTINGS */}
      {tab === 'settings' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div className="xl:col-span-8 space-y-5">
            <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Identitas & Mode Bot Panel
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Nama Panel
                  </label>
                  <input
                    type="text"
                    value={sName}
                    onChange={(e) => setSName(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Sumber Bot
                  </label>
                  <select
                    value={sBotMode}
                    onChange={(e) => {
                      const next = e.target.value === 'custom' ? 'custom' : 'neara';
                      setSBotMode(next);
                      if (next === 'neara') {
                        setSEntry('otak.js');
                        setSStartup('node otak.js');
                      } else if (sEntry === 'otak.js') {
                        setSEntry('index.js');
                        setSStartup('node index.js');
                      }
                    }}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    <option value="neara">Neara Bot Bawaan</option>
                    <option value="custom">SC Manual (Upload Files)</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Deskripsi
                </label>
                <input
                  type="text"
                  value={sDesc}
                  onChange={(e) => setSDesc(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Startup Command
                  </label>
                  <input
                    type="text"
                    value={sStartup}
                    onChange={(e) => setSStartup(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Entry File
                  </label>
                  <input
                    type="text"
                    value={sEntry}
                    onChange={(e) => setSEntry(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            </div>

            {/* Environment Variables */}
            <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Variabel Environment
                </h3>
                <button
                  type="button"
                  onClick={() => setSEnvRows((prev) => [...prev, { key: '', value: '' }])}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] dark:text-[#2DD4BF] hover:underline cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Tambah Variabel
                </button>
              </div>
              <div className="space-y-2">
                {sEnvRows.map((row, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2">
                    <input
                      type="text"
                      value={row.key}
                      placeholder="KEY"
                      onChange={(e) =>
                        setSEnvRows((prev) => prev.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r)))
                      }
                      className="col-span-5 px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    />
                    <input
                      type="text"
                      value={row.value}
                      placeholder="value"
                      onChange={(e) =>
                        setSEnvRows((prev) => prev.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)))
                      }
                      className="col-span-6 px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setSEnvRows((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 flex items-center justify-center text-slate-400 hover:text-red-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {isAdmin && (
              <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Spesifikasi & Sewa (Khusus Admin)
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">RAM (MB, 0=Unli)</label>
                    <input
                      type="number"
                      min={0}
                      value={sRam}
                      onChange={(e) => setSRam(Number(e.target.value))}
                      className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">CPU (%, 0=Unli)</label>
                    <input
                      type="number"
                      min={0}
                      value={sCpu}
                      onChange={(e) => setSCpu(Number(e.target.value))}
                      className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Disk (MB, 0=Unli)</label>
                    <input
                      type="number"
                      min={0}
                      value={sDisk}
                      onChange={(e) => setSDisk(Number(e.target.value))}
                      className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Node</label>
                    <input
                      type="text"
                      value={sNode}
                      onChange={(e) => setSNode(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Lokasi</label>
                    <input
                      type="text"
                      value={sLocation}
                      onChange={(e) => setSLocation(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Harga / Bulan (Rp)</label>
                    <input
                      type="number"
                      min={0}
                      value={sPrice}
                      onChange={(e) => setSPrice(Number(e.target.value))}
                      className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    />
                  </div>
                </div>
                <div className="max-w-xs">
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Aktif Sampai</label>
                  <input
                    type="date"
                    value={sExpiry}
                    onChange={(e) => setSExpiry(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleSaveSettings}
              disabled={savingSettings}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              {savingSettings ? 'Menyimpan...' : 'Simpan Pengaturan Panel'}
            </button>
          </div>

          <div className="xl:col-span-4 space-y-4">
            <div className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Aksi Pemeliharaan</h3>
              <button
                type="button"
                onClick={handleDeployNeara}
                disabled={deployingNeara}
                className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Bot className="w-3.5 h-3.5" />
                Pasang / Reinstall Neara Bot
              </button>

              {confirmResetFiles ? (
                <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-2 text-xs">
                  <p className="text-amber-800 dark:text-amber-200">Kosongkan seluruh file di panel ini?</p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleResetFiles}
                      className="px-3 py-1 bg-amber-600 text-white font-semibold rounded cursor-pointer"
                    >
                      Ya, Kosongkan
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmResetFiles(false)}
                      className="px-3 py-1 border border-slate-300 dark:border-slate-600 rounded cursor-pointer"
                    >
                      Batal
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmResetFiles(true)}
                  className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border border-amber-200 dark:border-amber-800/70 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer"
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Reset Semua File Workspace
                </button>
              )}

              {isAdmin && (
                <>
                  <button
                    type="button"
                    onClick={handleToggleSuspend}
                    className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    {server.status === 'suspended' ? 'Aktifkan Kembali Panel' : 'Suspend Panel'}
                  </button>

                  {confirmDeletePanel ? (
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 space-y-2 text-xs">
                      <p className="text-red-700 dark:text-red-300">
                        Hapus permanen panel <strong>{server.idPanel}</strong> beserta seluruh filenya?
                      </p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={handleDeletePanel}
                          className="px-3 py-1 bg-red-600 text-white font-semibold rounded cursor-pointer"
                        >
                          Hapus Permanen
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeletePanel(false)}
                          className="px-3 py-1 border border-slate-300 dark:border-slate-600 rounded cursor-pointer"
                        >
                          Batal
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeletePanel(true)}
                      className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border border-red-200 dark:border-red-900/70 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Hapus Panel Server
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
