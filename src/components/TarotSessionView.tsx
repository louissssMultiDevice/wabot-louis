import { useEffect, useRef, useState } from 'react';
import { Sparkles, Volume2, VolumeX, RotateCcw, Send, Play } from 'lucide-react';
import type { WebSessionRecord } from '../types';

interface PickedCard {
  id: number;
  deckIndex?: number;
  roman: string;
  name: string;
  idName: string;
  keyword: string;
  symbol: string;
  position: string;
  reversed: boolean;
  orientationLabel: string;
  meaning: string;
  pickedBy: string;
}

interface TarotReading {
  topicLabel: string;
  headline: string;
  summary: string;
  past: string;
  present: string;
  future: string;
  advice: string;
  generatedAt?: string;
}

interface TarotSessionViewProps {
  session: WebSessionRecord;
  isClosed: boolean;
  onAction: (action: string, payload?: Record<string, unknown>) => Promise<void>;
  onGenerateReading: () => Promise<void>;
  readingLoading: boolean;
}

const TOPICS = [
  { id: 'cinta', label: 'Asmara & Jodoh' },
  { id: 'karier', label: 'Karier & Cuan' },
  { id: 'keuangan', label: 'Dompet & Rezeki' },
  { id: 'umum', label: 'Perjalanan Hidup' },
];

const SLOTS = ['01. Masa Lalu', '02. Masa Kini', '03. Masa Depan'];

function TarotSymbolArt({ symbol, reversed }: { symbol: string; reversed?: boolean }) {
  return (
    <svg
      viewBox="0 0 80 80"
      className={`w-14 h-14 mx-auto text-[#D4AF37] transition-transform duration-300 ${
        reversed ? 'rotate-180' : ''
      }`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {symbol === 'crescent' || symbol === 'moon' ? (
        <path d="M48 16a24 24 0 1 0 0 48 19 19 0 1 1 0-48z" fill="currentColor" />
      ) : symbol === 'sun' || symbol === 'sun_spiral' ? (
        <>
          <circle cx="40" cy="40" r="14" />
          <circle cx="40" cy="40" r="5" fill="currentColor" />
          <path d="M40 12v8M40 60v8M12 40h8M60 40h8M20 20l6 6M54 54l6 6M60 20l-6 6M26 54l-6 6" />
        </>
      ) : symbol === 'star' ? (
        <polygon points="40,12 47,33 68,40 47,47 40,68 33,47 12,40 33,33" />
      ) : symbol === 'scales' ? (
        <>
          <line x1="40" y1="16" x2="40" y2="64" />
          <line x1="18" y1="26" x2="62" y2="26" />
          <polygon points="18,26 10,46 26,46" />
          <polygon points="62,26 54,46 70,46" />
        </>
      ) : symbol === 'twin_hearts' ? (
        <>
          <circle cx="31" cy="40" r="14" />
          <circle cx="49" cy="40" r="14" />
        </>
      ) : symbol === 'lightning' ? (
        <polygon points="44,12 24,42 39,42 32,68 56,36 41,36" fill="currentColor" />
      ) : (
        <>
          <circle cx="40" cy="40" r="24" />
          <polygon points="40,20 58,52 22,52" />
          <circle cx="40" cy="42" r="3" fill="currentColor" />
        </>
      )}
    </svg>
  );
}

export function TarotSessionView({
  session,
  isClosed,
  onAction,
  onGenerateReading,
  readingLoading,
}: TarotSessionViewProps) {
  const st = session.state || {};
  const topic = String(st.topic || 'umum');
  const question = String(st.question || '');
  const picked: PickedCard[] = Array.isArray(st.picked) ? st.picked : [];
  const shuffledIds: number[] = Array.isArray(st.shuffledIds) && st.shuffledIds.length === 22
    ? st.shuffledIds
    : Array.from({ length: 22 }, (_, i) => i);
  const reading: TarotReading | null = st.reading || null;

  const [questionDraft, setQuestionDraft] = useState(question);
  const [ambientOn, setAmbientOn] = useState(false);
  const [voiceLoading, setVoiceLoading] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceAudioUrl, setVoiceAudioUrl] = useState<string | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const ambientNodesRef = useRef<{ gain: GainNode; oscs: OscillatorNode[] } | null>(null);
  const oracleAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    setQuestionDraft(question);
  }, [question]);

  // Clean up Web Audio API soundtrack on unmount
  useEffect(() => {
    return () => {
      if (ambientNodesRef.current) {
        try {
          ambientNodesRef.current.oscs.forEach((o) => o.stop());
          ambientNodesRef.current.gain.disconnect();
        } catch {
          // ignore
        }
        ambientNodesRef.current = null;
      }
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, []);

  const ensureAudioCtx = () => {
    if (!audioCtxRef.current) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtxRef.current = new Ctx();
    }
    if (audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  };

  const playChime = (stepIndex: number) => {
    try {
      const ctx = ensureAudioCtx();
      const freqs = [523.25, 659.25, 783.99];
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqs[stepIndex % freqs.length], ctx.currentTime);
      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.7);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.75);
    } catch {
      // ignore if audio blocked
    }
  };

  const toggleAmbient = () => {
    try {
      if (ambientOn) {
        if (ambientNodesRef.current) {
          const { gain, oscs } = ambientNodesRef.current;
          const ctx = audioCtxRef.current;
          if (ctx) {
            gain.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
            window.setTimeout(() => {
              oscs.forEach((o) => {
                try { o.stop(); } catch { /* ignore */ }
              });
            }, 380);
          }
          ambientNodesRef.current = null;
        }
        setAmbientOn(false);
        return;
      }

      const ctx = ensureAudioCtx();
      const master = ctx.createGain();
      master.gain.setValueAtTime(0.001, ctx.currentTime);
      master.gain.linearRampToValueAtTime(0.045, ctx.currentTime + 1.1);
      master.connect(ctx.destination);

      // Warm fifth + ninth celestial drone (A2 - E3 - B3)
      const freqs = [110, 164.81, 246.94];
      const oscs = freqs.map((f, idx) => {
        const o = ctx.createOscillator();
        const sub = ctx.createGain();
        o.type = idx === 0 ? 'sine' : 'triangle';
        o.frequency.setValueAtTime(f, ctx.currentTime);
        sub.gain.setValueAtTime(idx === 0 ? 0.55 : 0.22, ctx.currentTime);
        o.connect(sub);
        sub.connect(master);
        o.start();
        return o;
      });
      ambientNodesRef.current = { gain: master, oscs };
      setAmbientOn(true);
    } catch {
      setAmbientOn(false);
    }
  };

  const handlePickDeckCard = async (deckIndex: number) => {
    if (isClosed || picked.length >= 3) return;
    playChime(picked.length);
    await onAction('pick_card', { deckIndex });
  };

  const handlePlayOracleVoice = async () => {
    if (voiceAudioUrl && oracleAudioRef.current) {
      oracleAudioRef.current.currentTime = 0;
      oracleAudioRef.current.play().catch(() => {});
      return;
    }
    setVoiceLoading(true);
    setVoiceError(null);
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(session.id)}/tarot-voice`, {
        method: 'POST',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal menyiapkan suara peramal.');
      setVoiceAudioUrl(json.audioDataUrl);
      window.setTimeout(() => {
        oracleAudioRef.current?.play().catch(() => {});
      }, 80);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Suara peramal belum tersedia.');
    } finally {
      setVoiceLoading(false);
    }
  };

  const pickedDeckIndices = new Set(picked.map((p) => p.deckIndex));
  const pickedCardIds = new Set(picked.map((p) => Number(p.id)));

  return (
    <div className="space-y-6">
      {voiceAudioUrl && <audio ref={oracleAudioRef} src={voiceAudioUrl} preload="auto" />}

      {/* Focal Velvet Tarot Altar */}
      <section className="rounded-2xl border border-slate-800 bg-[#0D1322] p-5 sm:p-7 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-5">
          <div className="space-y-1">
            <p className="text-xs font-medium text-[#D4AF37]">
              Neara Oracle · {st.seekerName || session.createdBy}
            </p>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-50 text-balance">
              Tarik Tiga Kartu Takdirmu
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleAmbient}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                ambientOn
                  ? 'bg-[#D4AF37]/15 border-[#D4AF37]/60 text-[#FDE68A]'
                  : 'bg-[#090D16] border-slate-700 text-slate-300 hover:border-slate-500'
              }`}
            >
              {ambientOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              {ambientOn ? 'Ambient Aktif' : 'Musik Ambient'}
            </button>

            {!isClosed && (
              <button
                type="button"
                onClick={() => {
                  setVoiceAudioUrl(null);
                  onAction('reset_spread');
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-700 text-slate-300 text-xs font-medium hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Acak Ulang
              </button>
            )}
          </div>
        </div>

        {/* Interactive Focus Topic Tabs + Optional Question */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          <div className="lg:col-span-6 flex flex-wrap gap-1.5 p-1.5 rounded-xl bg-[#090D16] border border-slate-800">
            {TOPICS.map((t) => {
              const active = topic === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  disabled={isClosed}
                  onClick={() => onAction('set_topic', { topic: t.id })}
                  className={`flex-1 min-w-[110px] px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#D4AF37] text-[#090D16] font-semibold'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (isClosed) return;
              onAction('set_topic', { topic, question: questionDraft });
            }}
            className="lg:col-span-6 flex gap-2"
          >
            <input
              value={questionDraft}
              disabled={isClosed}
              onChange={(e) => setQuestionDraft(e.target.value)}
              placeholder="Tulis pertanyaanmu (opsional, mis. dia bakal ngechat gak?)"
              className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl bg-[#090D16] border border-slate-700 text-sm text-white placeholder-slate-500"
            />
            {!isClosed && (
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" /> Simpan
              </button>
            )}
          </form>
        </div>

        {/* 3-Card Active Spread Stage */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {SLOTS.map((slotTitle, idx) => {
            const card = picked[idx];
            return (
              <div
                key={slotTitle}
                className={`rounded-xl border p-5 min-h-[250px] flex flex-col justify-between transition-all duration-300 ${
                  card
                    ? 'bg-[#131C31] border-[#D4AF37]/50'
                    : 'bg-[#090D16] border-dashed border-slate-700/80'
                }`}
              >
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span className="font-medium text-slate-300">{slotTitle}</span>
                  {card && (
                    <span className="font-mono tabular-nums text-[#D4AF37]">
                      {card.roman} · {card.reversed ? 'Terbalik' : 'Tegak'}
                    </span>
                  )}
                </div>

                {card ? (
                  <div className="py-4 text-center space-y-3">
                    <TarotSymbolArt symbol={card.symbol} reversed={card.reversed} />
                    <div>
                      <h3 className="font-display text-lg font-bold text-[#FEF3C7]">{card.name}</h3>
                      <p className="text-xs text-slate-400">
                        {card.idName} · {card.keyword}
                      </p>
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">{card.meaning}</p>
                  </div>
                ) : (
                  <div className="py-10 text-center space-y-2">
                    <p className="text-sm font-medium text-slate-400">
                      {picked.length === idx ? 'Pilih 1 kartu di bawah' : 'Menunggu kartu sebelumnya'}
                    </p>
                    <p className="text-xs text-slate-600 tabular-nums">Slot {idx + 1} / 3</p>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* 22-Card Interactive Deck Selector */}
        {!isClosed && picked.length < 3 && (
          <div className="space-y-3 pt-2">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Pilih kartu ke-{picked.length + 1} dari 22 Major Arcana yang sudah diacak</span>
              <span className="font-mono tabular-nums text-[#D4AF37]">{picked.length} / 3 dipilih</span>
            </div>
            <div className="grid grid-cols-6 sm:grid-cols-11 gap-2">
              {shuffledIds.map((cardId, deckIndex) => {
                const isUsed = pickedDeckIndices.has(deckIndex) || pickedCardIds.has(Number(cardId));
                return (
                  <button
                    key={`${deckIndex}-${cardId}`}
                    type="button"
                    disabled={isUsed}
                    onClick={() => handlePickDeckCard(deckIndex)}
                    className={`aspect-[2/3] min-h-[44px] rounded-lg border flex flex-col items-center justify-center transition-transform duration-200 ${
                      isUsed
                        ? 'bg-slate-900/40 border-slate-800 opacity-30 cursor-default'
                        : 'bg-[#131C31] border-[#D4AF37]/40 hover:-translate-y-1.5 hover:border-[#D4AF37] text-[#D4AF37]'
                    }`}
                    title={`Kartu #${deckIndex + 1}`}
                  >
                    <span className="w-4 h-4 rounded-full border border-current flex items-center justify-center text-[9px] font-mono">
                      {deckIndex + 1}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Reveal Reading CTA */}
        {picked.length === 3 && !reading && !isClosed && (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              disabled={readingLoading}
              onClick={onGenerateReading}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#D4AF37] hover:bg-[#E5C158] text-[#090D16] text-sm font-bold disabled:opacity-60 transition-colors"
            >
              <Sparkles className="w-4 h-4" />
              {readingLoading ? 'Menyusun Ramalan...' : 'Baca Ramalan Lengkap'}
            </button>
          </div>
        )}
      </section>

      {/* AI Reading Interpretation Panel */}
      {reading && (
        <section className="rounded-2xl border border-[#D4AF37]/35 bg-[#0D1322] p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <p className="text-xs font-medium text-[#D4AF37]">
                Hasil Pembacaan · {reading.topicLabel}
              </p>
              <h3 className="font-display text-2xl font-bold text-[#FEF3C7] text-balance">
                {reading.headline}
              </h3>
            </div>

            <button
              type="button"
              disabled={voiceLoading}
              onClick={handlePlayOracleVoice}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#D4AF37]/50 bg-[#131C31] hover:bg-[#1B2742] text-[#FEF3C7] text-xs font-semibold disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              {voiceLoading ? 'Menyiapkan Suara...' : voiceAudioUrl ? 'Putar Ulang Suara Peramal' : 'Dengar Suara Peramal'}
            </button>
          </div>

          {voiceError && <p className="text-xs text-rose-400">{voiceError}</p>}

          <p className="text-base text-slate-100 leading-relaxed">{reading.summary}</p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-800">
            <div className="space-y-1">
              <p className="text-xs font-semibold text-[#D4AF37]">01. Masa Lalu</p>
              <p className="text-sm text-slate-300 leading-relaxed">{reading.past}</p>
            </div>
            <div className="space-y-1">
              <p className="text-xs font-semibold text-[#D4AF37]">02. Masa Kini</p>
              <p className="text-sm text-slate-300 leading-relaxed">{reading.present}</p>
            </div>
            <div className="space-y-1">
              <p className="text-xs font-semibold text-[#D4AF37]">03. Masa Depan</p>
              <p className="text-sm text-slate-300 leading-relaxed">{reading.future}</p>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-800">
            <p className="text-xs font-semibold text-[#D4AF37] mb-1">Saran Neara Oracle</p>
            <p className="text-sm font-medium text-[#FEF3C7] leading-relaxed">{reading.advice}</p>
          </div>
        </section>
      )}
    </div>
  );
}
