import { useState } from 'react';
import { Gavel, Scale, ShieldCheck, ShieldAlert, MessageSquare, Send, UserCheck } from 'lucide-react';
import type { WebSessionRecord } from '../types';

interface SidangSessionViewProps {
  session: WebSessionRecord;
  actor: string;
  viewerId: string;
  isClosed: boolean;
  onAction: (action: string, payload?: Record<string, unknown>) => Promise<void>;
  onDeliverVerdict: () => Promise<void>;
  deliveringVerdict: boolean;
}

export function SidangSessionView({
  session,
  actor,
  viewerId,
  isClosed,
  onAction,
  onDeliverVerdict,
  deliveringVerdict,
}: SidangSessionViewProps) {
  const [argText, setArgText] = useState('');
  const [argSide, setArgSide] = useState<'prosecution' | 'defense'>('prosecution');

  const st = session.state || {};
  const votesMap: Record<string, { name: string; choice: 'guilty' | 'innocent'; ts: number }> =
    st.votes && typeof st.votes === 'object' ? st.votes : {};
  const votesArr = Object.entries(votesMap);
  const guiltyVotes = votesArr.filter(([, v]) => v?.choice === 'guilty');
  const innocentVotes = votesArr.filter(([, v]) => v?.choice === 'innocent');
  const totalVotes = guiltyVotes.length + innocentVotes.length;
  const guiltyPct = totalVotes === 0 ? 50 : Math.round((guiltyVotes.length / totalVotes) * 100);
  const myVote = votesMap[viewerId]?.choice || votesMap[actor]?.choice || null;
  const argsList: Array<{ id: string; side: 'prosecution' | 'defense'; author: string; text: string; ts: number }> =
    Array.isArray(st.arguments) ? st.arguments : [];
  const verdict = st.verdict === 'guilty' || st.verdict === 'innocent' ? st.verdict : null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      {/* Main Defendant & Verdict Column */}
      <div className="lg:col-span-2 space-y-5">
        <div className="relative overflow-hidden rounded-2xl border border-amber-500/30 bg-[#181411] p-6">
          <div className="absolute -top-24 -right-24 w-64 h-64 rounded-full bg-amber-500/10 blur-3xl pointer-events-none" />
          <div className="relative flex flex-col sm:flex-row items-center sm:items-start gap-6">
            {/* Mugshot avatar */}
            <div className="relative shrink-0">
              <div className="w-32 h-32 rounded-2xl overflow-hidden border-2 border-amber-500/40 bg-stone-900 flex items-center justify-center">
                {st.defendantAvatar ? (
                  <img
                    src={st.defendantAvatar}
                    alt={st.defendantName || 'Terdakwa'}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="font-display text-4xl font-bold text-amber-300">
                    {String(st.defendantName || 'T').slice(0, 2).toUpperCase()}
                  </span>
                )}
              </div>
              {verdict && (
                <div
                  className={`absolute -bottom-2 -right-3 rotate-[-10deg] px-3 py-1 rounded-lg border-2 font-mono text-xs font-black tracking-widest bg-stone-950/95 ${
                    verdict === 'guilty'
                      ? 'border-rose-500 text-rose-400'
                      : 'border-emerald-500 text-emerald-400'
                  }`}
                >
                  {verdict === 'guilty' ? 'BERSALAH' : 'BEBAS'}
                </div>
              )}
            </div>

            <div className="flex-1 text-center sm:text-left space-y-2 min-w-0">
              <p className="font-mono text-[11px] tracking-[0.2em] text-amber-400 uppercase">
                PENGADILAN NEGERI GRUP · {st.caseNo || session.id}
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-amber-50 truncate">
                {st.defendantName || 'Terdakwa'}
              </h2>
              <div className="rounded-xl border border-amber-500/20 bg-stone-900/80 px-4 py-3 text-sm text-amber-100/95">
                <span className="text-[11px] font-mono uppercase tracking-wider text-amber-400 block mb-1">
                  Dakwaan
                </span>
                “{st.charge || 'Menunggu pembacaan dakwaan...'}”
              </div>
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1 text-xs text-stone-300">
                <span className="px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-200">
                  Jaksa: <strong>{st.prosecutor || '-'}</strong>
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-200">
                  Pembela: <strong>{st.lawyer || '-'}</strong>
                </span>
              </div>
            </div>
          </div>

          {/* Live Jury Tally */}
          <div className="mt-6 space-y-3">
            <div className="flex items-center justify-between text-xs font-bold tracking-wider">
              <span className="text-rose-400 flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4" /> BERSALAH ({guiltyVotes.length})
              </span>
              <span className="text-stone-400 font-mono tabular-nums">
                {totalVotes} suara juri
              </span>
              <span className="text-emerald-400 flex items-center gap-1.5">
                BEBAS ({innocentVotes.length}) <ShieldCheck className="w-4 h-4" />
              </span>
            </div>
            <div className="h-3.5 w-full rounded-full overflow-hidden bg-emerald-900/70 border border-stone-700/80">
              <div
                className="h-full bg-gradient-to-r from-rose-600 to-rose-500 transition-all duration-300"
                style={{ width: `${guiltyPct}%` }}
              />
            </div>

            {!isClosed ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                <button
                  onClick={() => onAction('vote', { choice: 'guilty' })}
                  className={`flex items-center justify-center gap-2 py-3 rounded-xl border text-sm font-bold transition ${
                    myVote === 'guilty'
                      ? 'bg-rose-600 border-rose-400 text-white shadow-lg shadow-rose-900/40'
                      : 'bg-rose-950/50 border-rose-500/40 text-rose-200 hover:bg-rose-900/60'
                  }`}
                >
                  <ShieldAlert className="w-4 h-4" /> Vote Bersalah
                </button>
                <button
                  onClick={() => onAction('vote', { choice: 'innocent' })}
                  className={`flex items-center justify-center gap-2 py-3 rounded-xl border text-sm font-bold transition ${
                    myVote === 'innocent'
                      ? 'bg-emerald-600 border-emerald-400 text-white shadow-lg shadow-emerald-900/40'
                      : 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200 hover:bg-emerald-900/60'
                  }`}
                >
                  <ShieldCheck className="w-4 h-4" /> Vote Bebas
                </button>
              </div>
            ) : (
              <div
                className={`rounded-xl border p-4 space-y-1.5 ${
                  verdict === 'guilty'
                    ? 'bg-rose-950/40 border-rose-500/40 text-rose-100'
                    : 'bg-emerald-950/40 border-emerald-500/40 text-emerald-100'
                }`}
              >
                <div className="flex items-center gap-2 font-mono text-xs uppercase tracking-widest">
                  <Gavel className="w-4 h-4" /> Amar Putusan Hakim
                </div>
                <p className="text-sm leading-relaxed">
                  {st.verdictText || 'Sidang telah ditutup dan putusan resmi telah ditetapkan.'}
                </p>
              </div>
            )}
          </div>

          {!isClosed && (
            <div className="mt-5 pt-4 border-t border-stone-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => onAction('claim_role', { role: 'prosecutor' })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-700 text-xs text-stone-300 hover:border-rose-500/50 hover:text-rose-200"
                >
                  <UserCheck className="w-3.5 h-3.5" /> Jadi Jaksa
                </button>
                <button
                  onClick={() => onAction('claim_role', { role: 'lawyer' })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-700 text-xs text-stone-300 hover:border-emerald-500/50 hover:text-emerald-200"
                >
                  <Scale className="w-3.5 h-3.5" /> Jadi Pembela
                </button>
              </div>
              <button
                onClick={onDeliverVerdict}
                disabled={deliveringVerdict}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 text-xs font-extrabold disabled:opacity-60"
              >
                <Gavel className="w-4 h-4" />
                {deliveringVerdict ? 'Menyusun Vonis & VN...' : 'Ketok Palu & Kirim Vonis'}
              </button>
            </div>
          )}
        </div>

        {/* Arguments Feed */}
        <div className="rounded-2xl border border-slate-800 bg-[#11191D] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display font-semibold text-base flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-amber-400" /> Podium Saksi & Argumen
            </h3>
            <span className="text-xs text-slate-500">{argsList.length} pernyataan</span>
          </div>

          {!isClosed && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!argText.trim()) return;
                onAction('add_argument', { side: argSide, text: argText.trim() });
                setArgText('');
              }}
              className="space-y-2"
            >
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setArgSide('prosecution')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold border ${
                    argSide === 'prosecution'
                      ? 'bg-rose-500/20 border-rose-400 text-rose-200'
                      : 'border-slate-700 text-slate-400'
                  }`}
                >
                  Bukti Memberatkan
                </button>
                <button
                  type="button"
                  onClick={() => setArgSide('defense')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold border ${
                    argSide === 'defense'
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                      : 'border-slate-700 text-slate-400'
                  }`}
                >
                  Pembelaan
                </button>
              </div>
              <div className="flex gap-2">
                <input
                  value={argText}
                  onChange={(e) => setArgText(e.target.value)}
                  placeholder="Tulis kesaksian atau pembelaanmu..."
                  className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#0B1114] border border-slate-700 text-sm text-white"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0F766E] hover:bg-[#0D5E58] text-white text-sm font-medium"
                >
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </form>
          )}

          <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
            {argsList.length === 0 ? (
              <p className="text-center text-sm text-slate-500 py-6">
                Belum ada saksi bicara. Mulai lempar bukti atau pembelaan!
              </p>
            ) : (
              argsList.map((a) => (
                <div
                  key={a.id}
                  className={`rounded-xl border p-3 ${
                    a.side === 'prosecution'
                      ? 'bg-rose-950/20 border-rose-500/25'
                      : 'bg-emerald-950/20 border-emerald-500/25'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <strong className={a.side === 'prosecution' ? 'text-rose-300' : 'text-emerald-300'}>
                      {a.author}
                    </strong>
                    <span className="font-mono uppercase text-slate-500">
                      {a.side === 'prosecution' ? 'Jaksa' : 'Pembela'}
                    </span>
                  </div>
                  <p className="text-sm text-slate-100">{a.text}</p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Jury Roll Sidebar */}
      <div className="rounded-2xl border border-slate-800 bg-[#11191D] p-5 space-y-4 h-fit">
        <h3 className="font-display font-semibold text-base text-white">Daftar Suara Juri</h3>
        {votesArr.length === 0 ? (
          <p className="text-xs text-slate-500 py-4">
            Belum ada juri yang memilih. Vote di sini atau lewat WhatsApp dengan <code>.vonis bersalah</code> / <code>.vonis bebas</code>.
          </p>
        ) : (
          <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
            {votesArr.map(([key, v]) => (
              <div
                key={key}
                className="flex items-center justify-between px-3 py-2 rounded-lg bg-[#0B1114] border border-slate-800 text-xs"
              >
                <span className="text-slate-200 font-medium truncate">{v.name}</span>
                <span
                  className={`font-mono font-bold shrink-0 ${
                    v.choice === 'guilty' ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {v.choice === 'guilty' ? 'BERSALAH' : 'BEBAS'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
