import { useEffect, useRef, useState, useMemo } from 'react';
import { Play, Pause, SkipForward, Search, Plus, Trash2, Users, Music2, Volume2, VolumeX, Radio } from 'lucide-react';
import type { WebSessionRecord } from '../types';

interface TrackItem {
  id?: string;
  source: 'soundcloud' | 'itunes';
  title: string;
  artist: string;
  durationMs: number;
  duration: string;
  permalinkUrl?: string | null;
  previewUrl?: string | null;
  artworkUrl?: string | null;
  requestedBy?: string;
}

interface ListeningPartyViewProps {
  session: WebSessionRecord;
  isClosed: boolean;
  onAction: (action: string, payload?: Record<string, unknown>) => Promise<void>;
}

const REACTION_EMOJIS = ['🔥', '❤️', '😭', '🎤', '🕺', '👏', '✨', '🫠'];

function fmtTime(sec: number) {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function buildStreamUrl(track: TrackItem) {
  const src = track.source === 'itunes' ? 'itunes' : 'soundcloud';
  const rawUrl = src === 'itunes' ? track.previewUrl : track.permalinkUrl;
  if (!rawUrl) return '';
  return `/api/music/stream?source=${encodeURIComponent(src)}&url=${encodeURIComponent(rawUrl)}&title=${encodeURIComponent(track.title)}&artist=${encodeURIComponent(track.artist)}`;
}

export function ListeningPartyView({ session, isClosed, onAction }: ListeningPartyViewProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [muted, setMuted] = useState(false);
  const [localTime, setLocalTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<TrackItem[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [floatingReactions, setFloatingReactions] = useState<Array<{ id: string; emoji: string; left: number; author: string }>>([]);
  const seenReactionsRef = useRef<Set<string>>(new Set());

  const st = session.state || {};
  const currentTrack: TrackItem | null = st.currentTrack || null;
  const queue: TrackItem[] = Array.isArray(st.queue) ? st.queue : [];
  const isPlaying = Boolean(st.isPlaying);
  const startedAt = Number(st.startedAt || 0);
  const pausedAtSec = Number(st.pausedAtSec || 0);
  const listenersObj: Record<string, { name: string; lastSeen: number }> =
    st.listeners && typeof st.listeners === 'object' ? st.listeners : {};
  const listenerNames = Object.values(listenersObj).map((x) => x.name);

  const streamUrl = useMemo(
    () => (currentTrack ? buildStreamUrl(currentTrack) : ''),
    [currentTrack?.id, currentTrack?.permalinkUrl, currentTrack?.previewUrl]
  );

  // Sync incoming live reactions to floating animation layer
  useEffect(() => {
    const reactions: Array<{ id: string; emoji: string; author: string; ts: number }> =
      Array.isArray(st.reactions) ? st.reactions : [];
    const now = Date.now();
    for (const r of reactions) {
      if (!r?.id || seenReactionsRef.current.has(r.id)) continue;
      seenReactionsRef.current.add(r.id);
      if (now - Number(r.ts || 0) > 15_000) continue;
      const left = 12 + Math.floor(Math.random() * 76);
      setFloatingReactions((prev) => [...prev.slice(-14), { id: r.id, emoji: r.emoji, left, author: r.author }]);
      window.setTimeout(() => {
        setFloatingReactions((prev) => prev.filter((item) => item.id !== r.id));
      }, 2600);
    }
  }, [st.reactions]);

  // Keep presence alive while listening
  useEffect(() => {
    if (isClosed) return;
    const t = window.setInterval(() => {
      onAction('ping').catch(() => {});
    }, 60_000);
    return () => window.clearInterval(t);
  }, [isClosed]);

  // Real-time audio synchronization with server epoch timestamp
  useEffect(() => {
    const el = audioRef.current;
    if (!el || !streamUrl) return;

    const targetSec = isPlaying
      ? Math.max(0, (Date.now() - startedAt) / 1000)
      : Math.max(0, pausedAtSec);

    if (Number.isFinite(el.duration) && el.duration > 0 && targetSec < el.duration) {
      if (Math.abs(el.currentTime - targetSec) > 2.5) {
        try {
          el.currentTime = targetSec;
        } catch {
          // ignore before metadata ready
        }
      }
    }

    if (isPlaying) {
      el.play()
        .then(() => setAutoplayBlocked(false))
        .catch(() => setAutoplayBlocked(true));
    } else {
      el.pause();
    }
  }, [streamUrl, isPlaying, startedAt, pausedAtSec]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await fetch(`/api/music/search?q=${encodeURIComponent(q)}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal mencari lagu.');
      setResults(Array.isArray(json.tracks) ? json.tracks : []);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Lagu tidak ditemukan.');
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const handleEnableAudio = () => {
    const el = audioRef.current;
    if (!el) return;
    const targetSec = isPlaying ? Math.max(0, (Date.now() - startedAt) / 1000) : pausedAtSec;
    if (Number.isFinite(el.duration) && targetSec < el.duration) {
      try {
        el.currentTime = targetSec;
      } catch {
        // ignore
      }
    }
    el.play()
      .then(() => setAutoplayBlocked(false))
      .catch(() => {});
  };

  const progressPct = duration > 0 ? Math.min(100, (localTime / duration) * 100) : 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
      <audio
        ref={audioRef}
        src={streamUrl || undefined}
        muted={muted}
        preload="auto"
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          setDuration(Number.isFinite(el.duration) ? el.duration : 0);
          const targetSec = isPlaying ? Math.max(0, (Date.now() - startedAt) / 1000) : pausedAtSec;
          if (Number.isFinite(el.duration) && targetSec > 0 && targetSec < el.duration) {
            el.currentTime = targetSec;
          }
          if (isPlaying) {
            el.play().then(() => setAutoplayBlocked(false)).catch(() => setAutoplayBlocked(true));
          }
        }}
        onTimeUpdate={(e) => setLocalTime(e.currentTarget.currentTime)}
        onEnded={() => {
          if (!isClosed && queue.length > 0) {
            onAction('skip').catch(() => {});
          }
        }}
      />

      {/* Left: Now Playing Stage */}
      <div className="lg:col-span-3 relative overflow-hidden rounded-2xl border border-teal-500/25 bg-gradient-to-br from-[#0d1c1d] via-[#0c1419] to-[#1a1410] p-6 space-y-6">
        {/* Floating emoji reactions layer */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden z-10">
          {floatingReactions.map((rx) => (
            <div
              key={rx.id}
              className="absolute bottom-20 flex flex-col items-center animate-bounce"
              style={{ left: `${rx.left}%`, transition: 'transform 2.5s ease-out, opacity 2.5s ease-out' }}
            >
              <span className="text-3xl drop-shadow-lg">{rx.emoji}</span>
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-black/60 text-white/90">
                {rx.author}
              </span>
            </div>
          ))}
        </div>

        {/* Header Presence */}
        <div className="relative z-20 flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-widest text-[#2DD4BF]">
            <Radio className={`w-3.5 h-3.5 ${isPlaying ? 'animate-pulse' : ''}`} />
            {isPlaying ? 'NOW PLAYING · SYNCED' : 'ROOM SIAGA'}
          </div>
          <div
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900/80 border border-slate-700/80 text-xs text-slate-300"
            title={listenerNames.join(', ')}
          >
            <Users className="w-3.5 h-3.5 text-[#2DD4BF]" />
            <span className="tabular-nums font-semibold">{Math.max(1, listenerNames.length)}</span> pendengar
          </div>
        </div>

        {/* Vinyl + Track Info */}
        <div className="relative z-20 flex flex-col sm:flex-row items-center gap-6 py-2">
          <div className="relative w-44 h-44 shrink-0">
            <div
              className={`absolute inset-0 rounded-full bg-gradient-to-tr from-[#0f766e]/40 to-amber-500/30 blur-2xl transition-opacity ${
                isPlaying ? 'opacity-100' : 'opacity-30'
              }`}
            />
            <div
              className={`relative w-44 h-44 rounded-full border-4 border-slate-800 shadow-2xl overflow-hidden bg-slate-900 flex items-center justify-center ${
                isPlaying ? 'animate-[spin_14s_linear_infinite]' : ''
              }`}
            >
              {currentTrack?.artworkUrl ? (
                <img
                  src={currentTrack.artworkUrl.replace('-large.', '-t500x500.')}
                  alt={currentTrack.title}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Music2 className="w-16 h-16 text-[#2DD4BF]/60" />
              )}
              <div className="absolute w-10 h-10 rounded-full bg-[#0B1114] border-2 border-slate-700" />
            </div>
          </div>

          <div className="text-center sm:text-left min-w-0 flex-1 space-y-2">
            {currentTrack ? (
              <>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-white leading-tight line-clamp-2">
                  {currentTrack.title}
                </h2>
                <p className="text-base text-[#5eead4] font-medium truncate">{currentTrack.artist}</p>
                <p className="text-xs text-slate-400">
                  Direquest oleh <strong className="text-slate-200">{currentTrack.requestedBy || 'Member'}</strong> ·{' '}
                  {currentTrack.source === 'itunes' ? 'Preview 30s' : 'Full Audio'}
                </p>
              </>
            ) : (
              <>
                <h2 className="font-display text-2xl font-bold text-slate-200">Belum Ada Lagu</h2>
                <p className="text-sm text-slate-400">
                  Cari lagu di panel kanan untuk mulai denger bareng satu grup secara real-time!
                </p>
              </>
            )}

            {autoplayBlocked && currentTrack && (
              <button
                onClick={handleEnableAudio}
                className="inline-flex items-center gap-2 mt-2 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 text-xs font-extrabold"
              >
                <Play className="w-3.5 h-3.5 fill-current" /> Aktifkan Suara di Perangkatmu
              </button>
            )}
          </div>
        </div>

        {/* Scrubber & Controls */}
        <div className="relative z-20 space-y-3">
          <div
            onClick={(e) => {
              if (isClosed || !currentTrack || duration <= 0) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              const sec = ratio * duration;
              onAction('seek', { positionSec: sec });
              if (audioRef.current) audioRef.current.currentTime = sec;
            }}
            className="h-2.5 w-full rounded-full bg-slate-800 overflow-hidden cursor-pointer"
          >
            <div
              className="h-full bg-gradient-to-r from-[#2DD4BF] to-amber-400 transition-all duration-150"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-xs font-mono text-slate-400 tabular-nums">
            <span>{fmtTime(localTime)}</span>
            <span>{fmtTime(duration || (currentTrack?.durationMs || 0) / 1000)}</span>
          </div>

          <div className="flex items-center justify-center sm:justify-between gap-3 pt-1">
            <button
              onClick={() => setMuted((m) => !m)}
              className="p-2.5 rounded-xl border border-slate-700 text-slate-300 hover:bg-slate-800"
              title={muted ? 'Nyalakan suara' : 'Bisukan'}
            >
              {muted ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className="w-4 h-4" />}
            </button>

            <div className="flex items-center gap-3">
              <button
                disabled={isClosed || !currentTrack}
                onClick={() => onAction(isPlaying ? 'pause' : 'play')}
                className="w-14 h-14 rounded-full bg-[#2DD4BF] hover:bg-[#5eead4] text-[#0B1114] flex items-center justify-center shadow-lg shadow-teal-900/50 disabled:opacity-40 transition"
                title={isPlaying ? 'Pause untuk semua' : 'Play untuk semua'}
              >
                {isPlaying ? <Pause className="w-6 h-6 fill-current" /> : <Play className="w-6 h-6 fill-current ml-0.5" />}
              </button>
              <button
                disabled={isClosed || (!currentTrack && queue.length === 0)}
                onClick={() => onAction('skip')}
                className="p-3 rounded-xl border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                title="Lagu berikutnya"
              >
                <SkipForward className="w-5 h-5" />
              </button>
            </div>

            <div className="hidden sm:block text-[11px] text-slate-500 font-mono">
              {isPlaying ? 'LIVE SYNC' : 'PAUSED'}
            </div>
          </div>
        </div>

        {/* Live Emoji Reaction Bar */}
        {!isClosed && (
          <div className="relative z-20 pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-center gap-2">
            {REACTION_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                onClick={() => onAction('react', { emoji })}
                className="w-10 h-10 rounded-xl bg-slate-900/80 border border-slate-700/70 hover:border-[#2DD4BF] hover:scale-110 text-lg transition"
                title={`Kirim reaksi ${emoji}`}
              >
                {emoji}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Right: Search & Queue */}
      <div className="lg:col-span-2 space-y-4">
        <div className="rounded-2xl border border-slate-800 bg-[#11191D] p-4 space-y-3">
          <h3 className="font-display font-semibold text-sm text-white flex items-center gap-2">
            <Search className="w-4 h-4 text-[#2DD4BF]" /> Request Lagu Baru
          </h3>
          <form onSubmit={handleSearch} className="flex gap-2">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari judul lagu atau artis..."
              className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-[#0B1114] border border-slate-700 text-xs text-white"
            />
            <button
              type="submit"
              disabled={searching}
              className="px-3.5 py-2 rounded-xl bg-[#0F766E] hover:bg-[#0D5E58] text-white text-xs font-semibold disabled:opacity-60"
            >
              {searching ? '...' : 'Cari'}
            </button>
          </form>

          {searchError && <p className="text-xs text-rose-400">{searchError}</p>}

          {results.length > 0 && (
            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
              {results.map((t, i) => (
                <div
                  key={`${t.title}-${i}`}
                  className="flex items-center justify-between gap-2 p-2 rounded-xl bg-[#0B1114] border border-slate-800"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">{t.title}</p>
                    <p className="text-[11px] text-slate-400 truncate">
                      {t.artist} · {t.duration}
                    </p>
                  </div>
                  <button
                    disabled={isClosed}
                    onClick={() => {
                      onAction('add_track', { track: t });
                      setResults([]);
                      setQuery('');
                    }}
                    className="p-2 rounded-lg bg-[#0F766E]/25 border border-[#2DD4BF]/40 text-[#5eead4] hover:bg-[#0F766E]/50 shrink-0"
                    title="Tambahkan ke antrean"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#11191D] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display font-semibold text-sm text-white">Antrean Berikutnya</h3>
            <span className="font-mono text-xs text-slate-400">{queue.length} lagu</span>
          </div>

          <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
            {queue.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-6">
                Antrean kosong. Cari lagu di atas atau ketik <code>.dengerbareng tambah &lt;judul&gt;</code> di WA!
              </p>
            ) : (
              queue.map((t, idx) => (
                <div
                  key={t.id || idx}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#0B1114] border border-slate-800"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="font-mono text-[11px] text-slate-500 w-4">{idx + 1}</span>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-white truncate">{t.title}</p>
                      <p className="text-[11px] text-slate-400 truncate">
                        {t.artist} · oleh {t.requestedBy || 'Member'}
                      </p>
                    </div>
                  </div>
                  {!isClosed && t.id && (
                    <button
                      onClick={() => onAction('remove_track', { trackId: t.id })}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
