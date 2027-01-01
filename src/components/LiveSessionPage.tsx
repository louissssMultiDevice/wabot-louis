import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Check,
  Copy,
  Plus,
  Send,
  Trash2,
  Trophy,
  Users,
  Receipt,
  ListChecks,
  RotateCcw,
  ArrowLeft,
  Radio,
  Gamepad2,
  Gavel,
  Music2,
  Sparkles,
} from 'lucide-react';
import type { WebSessionRecord } from '../types';
import { GameSessionView } from './GameSessionView';
import { SidangSessionView } from './SidangSessionView';
import { ListeningPartyView } from './ListeningPartyView';
import { TarotSessionView } from './TarotSessionView';

interface LiveSessionPageProps {
  sessionId: string;
  onExit?: () => void;
}

function fmtRp(n: number) {
  return `Rp${Math.round(Number(n) || 0).toLocaleString('id-ID')}`;
}

export function LiveSessionPage({ sessionId, onExit }: LiveSessionPageProps) {
  const [session, setSession] = useState<WebSessionRecord | null>(null);
  const [summaryText, setSummaryText] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actor, setActor] = useState(() => {
    try {
      return window.localStorage.getItem('neara-session-actor') || '';
    } catch {
      return '';
    }
  });
  const [viewerId] = useState(() => {
    try {
      const existing = window.localStorage.getItem('neara-session-viewer-id');
      if (existing) return existing;
      const fresh = `WEB-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
      window.localStorage.setItem('neara-session-viewer-id', fresh);
      return fresh;
    } catch {
      return `WEB-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
    }
  });
  const [connected, setConnected] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [syncingWa, setSyncingWa] = useState(false);
  const [deliveringVerdict, setDeliveringVerdict] = useState(false);
  const [tarotReadingLoading, setTarotReadingLoading] = useState(false);

  // Split bill form
  const [newParticipant, setNewParticipant] = useState('');
  const [itemName, setItemName] = useState('');
  const [itemPrice, setItemPrice] = useState('');
  const [itemQty, setItemQty] = useState('1');

  // Collab note form
  const [noteText, setNoteText] = useState('');

  // Bracket players form
  const [playersInput, setPlayersInput] = useState('');

  const flash = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((c) => (c === msg ? null : c)), 3200);
  }, []);

  const persistActor = (name: string) => {
    setActor(name);
    try {
      window.localStorage.setItem('neara-session-actor', name);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    let active = true;
    let es: EventSource | null = null;
    setLoading(true);
    setError(null);

    const viewerQs = `?viewer=${encodeURIComponent(viewerId)}`;
    fetch(`/api/sessions/${encodeURIComponent(sessionId)}${viewerQs}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Sesi tidak ditemukan.');
        if (!active) return;
        setSession(j.session);
        setSummaryText(j.summaryText || '');
        if (j.session?.type === 'bracket' && Array.isArray(j.session.state?.players)) {
          setPlayersInput(j.session.state.players.join(', '));
        }
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Gagal memuat sesi.');
        setLoading(false);
      });

    try {
      es = new EventSource(`/api/sessions/${encodeURIComponent(sessionId)}/stream${viewerQs}`);
      es.onopen = () => {
        if (active) setConnected(true);
      };
      es.onmessage = (evt) => {
        if (!active) return;
        try {
          const data = JSON.parse(evt.data);
          if (data?.session) {
            setSession(data.session);
            setSummaryText(data.summaryText || '');
          }
        } catch {
          // ignore malformed event
        }
      };
      es.onerror = () => {
        if (active) setConnected(false);
      };
    } catch {
      setConnected(false);
    }

    return () => {
      active = false;
      es?.close();
    };
  }, [sessionId, viewerId]);

  const sendAction = async (action: string, payload: Record<string, unknown> = {}) => {
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          payload: { ...payload, viewerId },
          actor: actor.trim() || 'Tamu',
          actorId: viewerId,
          viewerId,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal memperbarui sesi.');
      setSession(json.session);
      setSummaryText(json.summaryText || '');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Gagal memperbarui.');
    }
  };

  const handleSyncWa = async () => {
    setSyncingWa(true);
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/sync-wa`, {
        method: 'POST',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal menyinkronkan ke WhatsApp.');
      if (json.sentLive) {
        flash('Ringkasan langsung terkirim ke chat WhatsApp!');
      } else {
        await navigator.clipboard?.writeText(json.summaryText || summaryText).catch(() => {});
        flash('Bot WA belum terhubung live — ringkasan disalin ke clipboard.');
      }
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Gagal sinkron ke WA.');
    } finally {
      setSyncingWa(false);
    }
  };

  const handleDeliverVerdict = async () => {
    setDeliveringVerdict(true);
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/verdict`, {
        method: 'POST',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal menjatuhkan vonis.');
      if (json.session) setSession(json.session);
      if (json.summaryText) setSummaryText(json.summaryText);
      flash(
        json.sentLive
          ? 'Vonis resmi + VN Hakim berhasil dikirim ke grup WhatsApp!'
          : `Vonis ditetapkan: ${json.verdict === 'guilty' ? 'BERSALAH' : 'BEBAS'}.`
      );
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Gagal mengirim vonis.');
    } finally {
      setDeliveringVerdict(false);
    }
  };

  const handleGenerateTarotReading = async () => {
    setTarotReadingLoading(true);
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/tarot-read`, {
        method: 'POST',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal menyusun ramalan tarot.');
      if (json.session) setSession(json.session);
      if (json.summaryText) setSummaryText(json.summaryText);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Gagal membaca kartu tarot.');
    } finally {
      setTarotReadingLoading(false);
    }
  };

  const splitCalc = useMemo(() => {
    if (!session || session.type !== 'splitbill') return null;
    const participants: string[] = Array.isArray(session.state?.participants) ? session.state.participants : [];
    const items: Array<{ id: string; name: string; price: number; qty: number; assignedTo: string[] }> =
      Array.isArray(session.state?.items) ? session.state.items : [];
    const taxPercent = Number(session.state?.taxPercent || 0);
    const paidBy: Record<string, boolean> = session.state?.paidByParticipant || {};
    const subtotal = items.reduce((s, it) => s + Number(it.price || 0) * Number(it.qty || 1), 0);
    const grandTotal = subtotal * (1 + taxPercent / 100);
    const perPerson: Record<string, number> = {};
    participants.forEach((p) => { perPerson[p] = 0; });
    for (const it of items) {
      const cost = Number(it.price || 0) * Number(it.qty || 1) * (1 + taxPercent / 100);
      const targets = Array.isArray(it.assignedTo) && it.assignedTo.length > 0 ? it.assignedTo : participants;
      if (!targets.length) continue;
      const share = cost / targets.length;
      targets.forEach((p) => { perPerson[p] = (perPerson[p] || 0) + share; });
    }
    return { participants, items, taxPercent, paidBy, subtotal, grandTotal, perPerson };
  }, [session]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#0B1114] text-slate-100 flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 rounded-full border-2 border-[#2DD4BF] border-t-transparent animate-spin mx-auto" />
          <p className="text-sm text-slate-400">Menghubungkan ke sesi {sessionId}...</p>
        </div>
      </div>
    );
  }

  if (error || !session) {
    return (
      <div className="min-h-screen bg-[#0B1114] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-slate-800 bg-[#11191D] p-6 text-center space-y-4">
          <p className="font-mono text-xs tracking-widest text-[#2DD4BF]">NEARA LIVE SESSION</p>
          <h1 className="font-display text-xl font-semibold">Sesi Tidak Ditemukan</h1>
          <p className="text-sm text-slate-400">{error || 'ID sesi sudah kadaluarsa atau tidak valid.'}</p>
          {onExit && (
            <button
              onClick={onExit}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F766E] text-white text-sm font-medium hover:bg-[#0D5E58]"
            >
              <ArrowLeft className="w-4 h-4" /> Kembali
            </button>
          )}
        </div>
      </div>
    );
  }

  const isClosed = session.status !== 'open';
  const matches: Array<{ id: string; round: number; index: number; a: string | null; b: string | null; winner: string | null }> =
    Array.isArray(session.state?.matches) ? session.state.matches : [];
  const rounds = Array.from(new Set(matches.map((m) => m.round))).sort((a, b) => a - b);

  return (
    <div className="min-h-screen bg-[#0B1114] text-slate-100">
      {/* Top Signature Header */}
      <header className="sticky top-0 z-20 bg-[#0B1114]/92 backdrop-blur-md border-b border-slate-800/80">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {onExit && (
              <button
                onClick={onExit}
                className="p-2 rounded-lg border border-slate-800 text-slate-400 hover:text-white hover:border-slate-700"
                title="Kembali"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="w-9 h-9 rounded-xl bg-[#0F766E] text-white font-display font-bold flex items-center justify-center shrink-0">
              N
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-display font-semibold text-base sm:text-lg truncate text-white">
                  {session.title}
                </h1>
                <span className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-[#2DD4BF]/10 text-[#2DD4BF] border border-[#2DD4BF]/25 shrink-0">
                  {session.id}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 flex items-center gap-2">
                <span className="inline-flex items-center gap-1">
                  <Radio className={`w-3 h-3 ${connected ? 'text-[#2DD4BF]' : 'text-slate-500'}`} />
                  {connected ? 'Sinkron real-time' : 'Mode polling'}
                </span>
                <span>•</span>
                <span>{isClosed ? 'Ditutup' : 'Aktif'}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => {
                navigator.clipboard?.writeText(window.location.href).then(() => flash('Link sesi disalin!'));
              }}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 text-slate-200 text-xs font-medium hover:bg-slate-800"
            >
              <Copy className="w-3.5 h-3.5" /> Salin Link
            </button>
            <button
              onClick={handleSyncWa}
              disabled={syncingWa}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white text-xs font-semibold disabled:opacity-60"
            >
              <Send className="w-3.5 h-3.5" /> {syncingWa ? 'Mengirim...' : 'Kirim ke WA'}
            </button>
          </div>
        </div>
      </header>

      <main className={`${session.type === 'game' || session.type === 'listening' ? 'max-w-6xl' : 'max-w-5xl'} mx-auto px-4 sm:px-6 py-6 space-y-6`}>
        {notice && (
          <div className="rounded-xl border border-[#2DD4BF]/30 bg-[#0F766E]/20 px-4 py-2.5 text-xs text-[#99F6E4]">
            {notice}
          </div>
        )}

        {/* Identity bar */}
        <div className="rounded-2xl border border-slate-800 bg-[#11191D] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            {session.type === 'splitbill' && <Receipt className="w-4 h-4 text-[#2DD4BF]" />}
            {session.type === 'bracket' && <Trophy className="w-4 h-4 text-[#2DD4BF]" />}
            {session.type === 'collab' && <ListChecks className="w-4 h-4 text-[#2DD4BF]" />}
            {session.type === 'game' && <Gamepad2 className="w-4 h-4 text-[#2DD4BF]" />}
            {session.type === 'sidang' && <Gavel className="w-4 h-4 text-amber-400" />}
            {session.type === 'listening' && <Music2 className="w-4 h-4 text-[#2DD4BF]" />}
            {session.type === 'tarot' && <Sparkles className="w-4 h-4 text-[#D4AF37]" />}
            <span>
              Mode:{' '}
              <strong className="text-slate-100 uppercase tracking-wide">
                {session.type === 'game' ? (session.gameType || session.state?.gameType || 'game') : session.type}
              </strong>{' '}
              · Terakhir diubah oleh <strong className="text-[#2DD4BF]">{session.lastUpdatedBy}</strong>
            </span>
          </div>
          <input
            value={actor}
            onChange={(e) => persistActor(e.target.value)}
            placeholder="Namamu (opsional)"
            className="px-3 py-1.5 rounded-lg bg-[#0B1114] border border-slate-700 text-xs text-white placeholder-slate-500 w-44"
          />
        </div>

        {/* MULTIPLAYER GAME VIEW */}
        {session.type === 'game' && (
          <GameSessionView
            session={session}
            actor={actor.trim() || 'Tamu'}
            viewerId={viewerId}
            isClosed={isClosed}
            onAction={sendAction}
          />
        )}

        {/* SIDANG GRUP COURTROOM VIEW */}
        {session.type === 'sidang' && (
          <SidangSessionView
            session={session}
            actor={actor.trim() || 'Tamu'}
            viewerId={viewerId}
            isClosed={isClosed}
            onAction={sendAction}
            onDeliverVerdict={handleDeliverVerdict}
            deliveringVerdict={deliveringVerdict}
          />
        )}

        {/* DENGER BARENG LISTENING PARTY VIEW */}
        {session.type === 'listening' && (
          <ListeningPartyView
            session={session}
            isClosed={isClosed}
            onAction={sendAction}
          />
        )}

        {/* NEARA TAROT INTERACTIVE VIEW */}
        {session.type === 'tarot' && (
          <TarotSessionView
            session={session}
            isClosed={isClosed}
            onAction={sendAction}
            onGenerateReading={handleGenerateTarotReading}
            readingLoading={tarotReadingLoading}
          />
        )}

        {/* SPLIT BILL VIEW */}
        {session.type === 'splitbill' && splitCalc && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-4">
              <div className="rounded-2xl border border-slate-800 bg-[#11191D] p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display font-semibold text-base">Daftar Item</h2>
                  <span className="font-mono text-sm font-semibold text-[#2DD4BF] tabular-nums">
                    {fmtRp(splitCalc.grandTotal)}
                  </span>
                </div>

                {!isClosed && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!itemName.trim() || !Number(itemPrice)) return;
                      sendAction('add_item', {
                        name: itemName.trim(),
                        price: Number(itemPrice),
                        qty: Number(itemQty) || 1,
                      });
                      setItemName('');
                      setItemPrice('');
                      setItemQty('1');
                    }}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2"
                  >
                    <input
                      value={itemName}
                      onChange={(e) => setItemName(e.target.value)}
                      placeholder="Nama menu / item"
                      className="sm:col-span-6 px-3 py-2 rounded-lg bg-[#0B1114] border border-slate-700 text-sm text-white"
                    />
                    <input
                      type="number"
                      value={itemPrice}
                      onChange={(e) => setItemPrice(e.target.value)}
                      placeholder="Harga (Rp)"
                      className="sm:col-span-3 px-3 py-2 rounded-lg bg-[#0B1114] border border-slate-700 text-sm text-white tabular-nums"
                    />
                    <input
                      type="number"
                      min={1}
                      value={itemQty}
                      onChange={(e) => setItemQty(e.target.value)}
                      placeholder="Qty"
                      className="sm:col-span-1 px-2 py-2 rounded-lg bg-[#0B1114] border border-slate-700 text-sm text-white text-center tabular-nums"
                    />
                    <button
                      type="submit"
                      className="sm:col-span-2 inline-flex items-center justify-center gap-1 rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white text-sm font-medium py-2"
                    >
                      <Plus className="w-4 h-4" /> Tambah
                    </button>
                  </form>
                )}

                <div className="divide-y divide-slate-800/80">
                  {splitCalc.items.length === 0 ? (
                    <p className="py-6 text-center text-sm text-slate-500">Belum ada item patungan.</p>
                  ) : (
                    splitCalc.items.map((it) => (
                      <div key={it.id} className="py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-white truncate">
                            {it.name} <span className="text-slate-400 text-xs">×{it.qty}</span>
                          </p>
                          <p className="text-xs text-slate-500">
                            Bagi rata: {it.assignedTo.join(', ') || 'Semua'}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="font-mono text-sm text-slate-200 tabular-nums">
                            {fmtRp(it.price * it.qty)}
                          </span>
                          {!isClosed && (
                            <button
                              onClick={() => sendAction('remove_item', { itemId: it.id })}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {!isClosed && (
                  <div className="pt-2 flex items-center justify-between border-t border-slate-800 text-xs text-slate-400">
                    <span>Pajak / Service (%)</span>
                    <input
                      type="number"
                      min={0}
                      max={30}
                      value={splitCalc.taxPercent}
                      onChange={(e) => sendAction('set_tax', { taxPercent: Number(e.target.value) })}
                      className="w-20 px-2.5 py-1 rounded-md bg-[#0B1114] border border-slate-700 text-right text-white tabular-nums"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Participants */}
            <div className="rounded-2xl border border-slate-800 bg-[#11191D] p-5 space-y-4 h-fit">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-[#2DD4BF]" />
                <h2 className="font-display font-semibold text-base">Status Bayar</h2>
              </div>

              {!isClosed && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!newParticipant.trim()) return;
                    sendAction('add_participant', { name: newParticipant.trim() });
                    setNewParticipant('');
                  }}
                  className="flex gap-2"
                >
                  <input
                    value={newParticipant}
                    onChange={(e) => setNewParticipant(e.target.value)}
                    placeholder="Tambah nama teman"
                    className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#0B1114] border border-slate-700 text-xs text-white"
                  />
                  <button
                    type="submit"
                    className="px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </form>
              )}

              <div className="space-y-2">
                {splitCalc.participants.map((p) => {
                  const isPaid = Boolean(splitCalc.paidBy[p]);
                  return (
                    <button
                      key={p}
                      onClick={() => !isClosed && sendAction('toggle_paid', { name: p })}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-left transition ${
                        isPaid
                          ? 'bg-[#0F766E]/20 border-[#2DD4BF]/40 text-[#99F6E4]'
                          : 'bg-[#0B1114] border-slate-800 text-slate-200 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-5 h-5 rounded-md flex items-center justify-center border shrink-0 ${
                            isPaid ? 'bg-[#2DD4BF] border-[#2DD4BF] text-[#0B1114]' : 'border-slate-600'
                          }`}
                        >
                          {isPaid && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                        </span>
                        <span className="text-sm font-medium truncate">{p}</span>
                      </div>
                      <span className="font-mono text-xs tabular-nums shrink-0">
                        {fmtRp(splitCalc.perPerson[p] || 0)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* BRACKET VIEW */}
        {session.type === 'bracket' && (
          <div className="space-y-5">
            {session.state?.champion && (
              <div className="rounded-2xl border border-[#2DD4BF]/40 bg-gradient-to-r from-[#0F766E]/30 to-[#11191D] p-5 flex items-center gap-4">
                <div className="w-12 h-12 rounded-xl bg-[#2DD4BF]/20 text-[#2DD4BF] flex items-center justify-center">
                  <Trophy className="w-6 h-6" />
                </div>
                <div>
                  <p className="font-mono text-[11px] uppercase tracking-widest text-[#2DD4BF]">JUARA TURNAMEN</p>
                  <p className="font-display text-2xl font-bold text-white">{session.state.champion}</p>
                </div>
              </div>
            )}

            {!isClosed && (
              <div className="rounded-2xl border border-slate-800 bg-[#11191D] p-4 flex flex-wrap gap-2 items-center">
                <input
                  value={playersInput}
                  onChange={(e) => setPlayersInput(e.target.value)}
                  placeholder="Nama peserta dipisah koma (maks 8)"
                  className="flex-1 min-w-[220px] px-3 py-2 rounded-lg bg-[#0B1114] border border-slate-700 text-xs text-white"
                />
                <button
                  onClick={() => sendAction('set_players', { playersText: playersInput })}
                  className="px-3.5 py-2 rounded-lg bg-[#0F766E] hover:bg-[#0D5E58] text-white text-xs font-semibold"
                >
                  Atur Peserta
                </button>
                <button
                  onClick={() => sendAction('reset_bracket')}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-700 text-slate-300 text-xs hover:bg-slate-800"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reset
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 overflow-x-auto">
              {rounds.map((r) => {
                const roundMatches = matches.filter((m) => m.round === r);
                const label = r === rounds.length ? 'Final' : r === rounds.length - 1 ? 'Semifinal' : `Ronde ${r}`;
                return (
                  <div key={r} className="space-y-3">
                    <p className="font-mono text-xs uppercase tracking-widest text-[#2DD4BF]">{label}</p>
                    {roundMatches.map((m) => (
                      <div key={m.id} className="rounded-xl border border-slate-800 bg-[#11191D] p-3 space-y-2">
                        <p className="font-mono text-[10px] text-slate-500">{m.id}</p>
                        {[m.a, m.b].map((side, idx) => {
                          const name = side || 'Menunggu...';
                          const isWin = Boolean(side && m.winner === side);
                          const clickable = !isClosed && side && side !== 'BYE' && m.a && m.b;
                          return (
                            <button
                              key={`${m.id}-${idx}`}
                              disabled={!clickable}
                              onClick={() => side && sendAction('pick_winner', { matchId: m.id, winner: side })}
                              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg border text-xs font-medium transition ${
                                isWin
                                  ? 'bg-[#0F766E]/30 border-[#2DD4BF] text-[#99F6E4]'
                                  : 'bg-[#0B1114] border-slate-800 text-slate-200 hover:border-slate-600 disabled:opacity-60'
                              }`}
                            >
                              <span className="truncate">{name}</span>
                              {isWin && <Trophy className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* COLLAB BOARD VIEW */}
        {session.type === 'collab' && (
          <div className="rounded-2xl border border-slate-800 bg-[#11191D] p-5 space-y-4">
            <h2 className="font-display font-semibold text-base">Papan Catatan & Checklist Bareng</h2>
            {!isClosed && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!noteText.trim()) return;
                  sendAction('add_note', { text: noteText.trim() });
                  setNoteText('');
                }}
                className="flex gap-2"
              >
                <input
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  placeholder="Tambah ide, tugas, atau catatan..."
                  className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#0B1114] border border-slate-700 text-sm text-white"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0F766E] hover:bg-[#0D5E58] text-white text-sm font-medium"
                >
                  <Plus className="w-4 h-4" /> Tambah
                </button>
              </form>
            )}
            <div className="space-y-2">
              {(!Array.isArray(session.state?.items) || session.state.items.length === 0) ? (
                <p className="py-8 text-center text-sm text-slate-500">Belum ada catatan. Mulai tambahkan di atas.</p>
              ) : (
                session.state.items.map((it: { id: string; text: string; done: boolean; author: string }) => (
                  <div
                    key={it.id}
                    className={`flex items-center justify-between gap-3 p-3 rounded-xl border transition ${
                      it.done ? 'bg-[#0F766E]/10 border-[#2DD4BF]/30' : 'bg-[#0B1114] border-slate-800'
                    }`}
                  >
                    <button
                      onClick={() => !isClosed && sendAction('toggle_note', { itemId: it.id })}
                      className="flex items-center gap-3 text-left min-w-0 flex-1"
                    >
                      <span
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                          it.done ? 'bg-[#2DD4BF] border-[#2DD4BF] text-[#0B1114]' : 'border-slate-600'
                        }`}
                      >
                        {it.done && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                      </span>
                      <div className="min-w-0">
                        <p className={`text-sm ${it.done ? 'line-through text-slate-400' : 'text-white'}`}>
                          {it.text}
                        </p>
                        <p className="text-[11px] text-slate-500">oleh {it.author}</p>
                      </div>
                    </button>
                    {!isClosed && (
                      <button
                        onClick={() => sendAction('remove_note', { itemId: it.id })}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
