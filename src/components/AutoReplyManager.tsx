import React, { useMemo, useState } from 'react';
import {
  Plus,
  Search,
  Pencil,
  Trash2,
  Copy,
  X,
  MessageSquareText,
  Send,
  Bold,
  Italic,
  Code,
  AlertCircle,
  Check,
  RotateCcw,
} from 'lucide-react';
import type { FaqRule } from '../types';
import { ToggleSwitch } from './ToggleSwitch';

interface AutoReplyManagerProps {
  rules: FaqRule[];
  globalEnabled: boolean;
  prefix: string;
  onToggleGlobal: () => Promise<void>;
  onCreateRule: (payload: Omit<FaqRule, 'id' | 'updatedAt'>) => Promise<void>;
  onUpdateRule: (id: string, payload: Partial<Omit<FaqRule, 'id' | 'updatedAt'>>) => Promise<void>;
  onDeleteRule: (id: string) => Promise<void>;
}

const RULE_TEMPLATES: Array<{
  label: string;
  question: string;
  keywords: string[];
  answer: string;
}> = [
  {
    label: 'Jam Operasional',
    question: 'Kapan jam buka layanan?',
    keywords: ['jam buka', 'operasional', 'buka jam berapa', 'jadwal cs'],
    answer:
      'Layanan aktif setiap hari pukul *08:00 - 22:00 WIB*. Pesanan di luar jam operasional akan diproses pada pagi hari berikutnya.',
  },
  {
    label: 'Info Pengiriman',
    question: 'Berapa lama proses pengiriman produk?',
    keywords: ['kirim kapan', 'lama proses', 'estimasi', 'pengiriman'],
    answer:
      'Produk digital dikirim *5-15 menit* setelah pembayaran diverifikasi admin. Cek status pesanan kapan saja dengan perintah `.orderstatus`.',
  },
  {
    label: 'Kontak Admin',
    question: 'Bagaimana menghubungi admin langsung?',
    keywords: ['hubungi admin', 'nomor admin', 'cs manusia', 'komplain'],
    answer:
      'Ketik `.owner` untuk mendapatkan kontak langsung Owner & CS resmi Neara Digital Store. Mohon sertakan *ID Pesanan* bila terkait transaksi.',
  },
  {
    label: 'Promo & Voucher',
    question: 'Apakah sedang ada promo atau kode voucher?',
    keywords: ['ada promo', 'kode voucher', 'diskon', 'kupon'],
    answer:
      'Cek promo dan produk diskon terbaru langsung melalui perintah `.shop`. Gunakan kode voucher saat checkout dengan format `.order <id>|<jumlah>|<voucher>`.',
  },
];

function renderWhatsAppPreview(text: string): React.ReactNode {
  if (!text.trim()) return <span className="italic text-slate-400">Pratinjau balasan akan tampil di sini...</span>;
  const lines = text.split('\n');
  return lines.map((line, lineIdx) => {
    const tokens = line.split(/(\*[^*]+\*|_[^_]+_|`[^`]+`)/g);
    return (
      <span key={lineIdx} className="block min-h-[1.25em]">
        {tokens.map((tok, i) => {
          if (tok.startsWith('*') && tok.endsWith('*') && tok.length > 2) {
            return (
              <strong key={i} className="font-semibold text-slate-900 dark:text-white">
                {tok.slice(1, -1)}
              </strong>
            );
          }
          if (tok.startsWith('_') && tok.endsWith('_') && tok.length > 2) {
            return (
              <em key={i} className="italic">
                {tok.slice(1, -1)}
              </em>
            );
          }
          if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
            return (
              <code
                key={i}
                className="font-mono text-[11px] px-1 py-0.5 rounded bg-slate-200/70 dark:bg-slate-700/80 text-slate-900 dark:text-slate-100"
              >
                {tok.slice(1, -1)}
              </code>
            );
          }
          return <React.Fragment key={i}>{tok}</React.Fragment>;
        })}
      </span>
    );
  });
}

function matchRule(rules: FaqRule[], text: string): { rule: FaqRule; keyword: string } | null {
  const lower = text.toLowerCase().trim();
  if (!lower || lower.length < 2) return null;
  for (const item of rules) {
    if (item.enabled === false) continue;
    const mode = item.matchMode === 'exact' ? 'exact' : 'contains';
    for (const rawKw of item.keywords || []) {
      const kw = rawKw.toLowerCase().trim();
      if (!kw) continue;
      if (mode === 'exact' ? lower === kw : lower.includes(kw)) {
        return { rule: item, keyword: rawKw };
      }
    }
  }
  return null;
}

export function AutoReplyManager({
  rules,
  globalEnabled,
  prefix,
  onToggleGlobal,
  onCreateRule,
  onUpdateRule,
  onDeleteRule,
}: AutoReplyManagerProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [simulatorInput, setSimulatorInput] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Composer / Editor state
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [keywords, setKeywords] = useState<string[]>([]);
  const [keywordDraft, setKeywordDraft] = useState('');
  const [matchMode, setMatchMode] = useState<'contains' | 'exact'>('contains');
  const [enabled, setEnabled] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const activeCount = useMemo(
    () => rules.filter((r) => r.enabled !== false).length,
    [rules]
  );

  const totalKeywords = useMemo(
    () => rules.reduce((sum, r) => sum + (r.keywords?.length || 0), 0),
    [rules]
  );

  const filteredRules = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rules.filter((r) => {
      const isActive = r.enabled !== false;
      if (statusFilter === 'active' && !isActive) return false;
      if (statusFilter === 'inactive' && isActive) return false;
      if (!q) return true;
      return (
        r.question.toLowerCase().includes(q) ||
        r.answer.toLowerCase().includes(q) ||
        r.keywords.some((kw) => kw.toLowerCase().includes(q))
      );
    });
  }, [rules, search, statusFilter]);

  const simulationMatch = useMemo(
    () => (simulatorInput.trim() ? matchRule(rules, simulatorInput) : null),
    [rules, simulatorInput]
  );

  const resetComposer = () => {
    setEditingId(null);
    setQuestion('');
    setAnswer('');
    setKeywords([]);
    setKeywordDraft('');
    setMatchMode('contains');
    setEnabled(true);
    setFormError(null);
  };

  const openCreate = () => {
    resetComposer();
    setComposerOpen(true);
  };

  const openEdit = (rule: FaqRule) => {
    setEditingId(rule.id);
    setQuestion(rule.question);
    setAnswer(rule.answer);
    setKeywords([...(rule.keywords || [])]);
    setKeywordDraft('');
    setMatchMode(rule.matchMode === 'exact' ? 'exact' : 'contains');
    setEnabled(rule.enabled !== false);
    setFormError(null);
    setComposerOpen(true);
  };

  const openDuplicate = (rule: FaqRule) => {
    setEditingId(null);
    setQuestion(`${rule.question} (Salinan)`);
    setAnswer(rule.answer);
    setKeywords([...(rule.keywords || [])]);
    setKeywordDraft('');
    setMatchMode(rule.matchMode === 'exact' ? 'exact' : 'contains');
    setEnabled(true);
    setFormError(null);
    setComposerOpen(true);
  };

  const applyTemplate = (tpl: (typeof RULE_TEMPLATES)[number]) => {
    setQuestion(tpl.question);
    setKeywords([...tpl.keywords]);
    setAnswer(tpl.answer);
    setFormError(null);
  };

  const commitKeywordDraft = (raw: string) => {
    const parts = raw
      .split(/[,\n]/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (parts.length === 0) return;
    setKeywords((prev) => {
      const next = [...prev];
      for (const p of parts) {
        if (!next.includes(p) && next.length < 25) {
          next.push(p);
        }
      }
      return next;
    });
    setKeywordDraft('');
    setFormError(null);
  };

  const handleKeywordKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      commitKeywordDraft(keywordDraft);
    } else if (e.key === 'Backspace' && !keywordDraft && keywords.length > 0) {
      setKeywords((prev) => prev.slice(0, -1));
    }
  };

  const wrapAnswerFormat = (symbol: string) => {
    setAnswer((prev) => {
      const trimmed = prev.trimEnd();
      return trimmed ? `${trimmed} ${symbol}teks${symbol}` : `${symbol}teks${symbol}`;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const pendingKeywords = keywordDraft.trim()
      ? Array.from(new Set([...keywords, keywordDraft.trim().toLowerCase()]))
      : keywords;

    if (!question.trim()) {
      setFormError('Judul atau pertanyaan FAQ wajib diisi.');
      return;
    }
    if (pendingKeywords.length === 0) {
      setFormError('Tambahkan minimal satu keyword pemicu (tekan Enter setelah mengetik).');
      return;
    }
    if (!answer.trim()) {
      setFormError('Teks balasan otomatis wajib diisi.');
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      const payload = {
        question: question.trim(),
        answer: answer.trim(),
        keywords: pendingKeywords,
        matchMode,
        enabled,
      };
      if (editingId) {
        await onUpdateRule(editingId, payload);
      } else {
        await onCreateRule(payload);
      }
      setComposerOpen(false);
      resetComposer();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Gagal menyimpan rule Auto-Reply.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5 animate-panel-in">
      {/* Warning when global Auto-Reply FAQ is disabled */}
      {!globalEnabled && (
        <div className="bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/70 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <div>
              <p className="font-semibold">Auto-Reply FAQ CS sedang dinonaktifkan</p>
              <p className="mt-0.5 opacity-90">
                Keyword tetap tersimpan di database, tetapi bot tidak akan membalas otomatis di WhatsApp sebelum fitur diaktifkan.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onToggleGlobal}
            className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-amber-600 text-white hover:bg-amber-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Aktifkan Sekarang
          </button>
        </div>
      )}

      {/* Header & Quick Summary */}
      <section className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
            Manajemen Auto-Reply &amp; FAQ
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            <span className="tabular-nums font-medium text-slate-700 dark:text-slate-200">{activeCount}</span> rule aktif
            <span className="mx-2 text-slate-300 dark:text-slate-600">·</span>
            <span className="tabular-nums font-medium text-slate-700 dark:text-slate-200">{totalKeywords}</span> keyword terdaftar
            <span className="mx-2 text-slate-300 dark:text-slate-600">·</span>
            Perintah WA <span className="font-mono">{prefix}autoreply</span>
          </p>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">
              Auto-Reply Global
            </span>
            <ToggleSwitch
              checked={globalEnabled}
              onChange={onToggleGlobal}
              label="Aktifkan atau nonaktifkan Auto-Reply FAQ CS"
            />
          </div>
          <button
            type="button"
            onClick={composerOpen ? () => setComposerOpen(false) : openCreate}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#0F766E] text-white hover:bg-[#0D5E58] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {composerOpen ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            {composerOpen ? 'Tutup Form' : 'Tambah Keyword'}
          </button>
        </div>
      </section>

      {/* Interactive Add / Edit Composer */}
      {composerOpen && (
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-[#11191D] border border-[#0F766E]/35 dark:border-[#2DD4BF]/35 rounded-xl p-6 space-y-5 animate-panel-in"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                {editingId ? 'Edit Rule Auto-Reply' : 'Buat Rule Auto-Reply Baru'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Balasan langsung tersimpan ke <span className="font-mono">whatsapp-bot/database/faq.json</span> dan aktif seketika.
              </p>
            </div>
            {!editingId && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-slate-400 mr-1">Template cepat:</span>
                {RULE_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.label}
                    type="button"
                    onClick={() => applyTemplate(tpl)}
                    className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-[#0F766E] dark:hover:border-[#2DD4BF] hover:text-[#0F766E] dark:hover:text-[#2DD4BF] transition-colors cursor-pointer"
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {formError && (
            <div className="px-3.5 py-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-xs text-rose-700 dark:text-rose-300">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Form Fields */}
            <div className="lg:col-span-7 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Judul / Pertanyaan FAQ
                </label>
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  maxLength={140}
                  placeholder="Contoh: Berapa lama pengiriman produk?"
                  className="w-full px-3.5 py-2 text-sm bg-white dark:bg-[#0B1114] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#0F766E] dark:focus:border-[#2DD4BF]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Keyword Pemicu ({keywords.length}/25)
                  </label>
                  <span className="text-[11px] text-slate-400">
                    Tekan Enter atau koma untuk menambah
                  </span>
                </div>
                <div className="min-h-[44px] flex flex-wrap items-center gap-1.5 px-2.5 py-2 bg-white dark:bg-[#0B1114] border border-slate-200 dark:border-slate-700 rounded-lg focus-within:border-[#0F766E] dark:focus-within:border-[#2DD4BF]">
                  {keywords.map((kw) => (
                    <span
                      key={kw}
                      className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 text-xs font-mono rounded-md bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200"
                    >
                      {kw}
                      <button
                        type="button"
                        onClick={() => setKeywords((prev) => prev.filter((item) => item !== kw))}
                        className="p-0.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                        aria-label={`Hapus keyword ${kw}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                  <input
                    type="text"
                    value={keywordDraft}
                    onChange={(e) => setKeywordDraft(e.target.value)}
                    onKeyDown={handleKeywordKeyDown}
                    onBlur={() => {
                      if (keywordDraft.trim()) commitKeywordDraft(keywordDraft);
                    }}
                    placeholder={
                      keywords.length === 0 ? 'Ketik mis: cara bayar, transfer, qris...' : 'Tambah lagi...'
                    }
                    className="flex-1 min-w-[160px] text-xs font-mono bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none py-0.5"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Mode Pencocokan
                  </label>
                  <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                    {(
                      [
                        { id: 'contains', label: 'Mengandung kata' },
                        { id: 'exact', label: 'Sama persis' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setMatchMode(opt.id)}
                        className={`flex-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                          matchMode === opt.id
                            ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Status Rule
                  </label>
                  <div className="flex items-center justify-between h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-[#0B1114]">
                    <span className="text-xs text-slate-700 dark:text-slate-300">
                      {enabled ? 'Langsung aktif setelah disimpan' : 'Disimpan sebagai draf nonaktif'}
                    </span>
                    <ToggleSwitch
                      checked={enabled}
                      onChange={() => setEnabled((v) => !v)}
                      label="Status aktif rule"
                    />
                  </div>
                </div>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Teks Balasan Otomatis
                  </label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => wrapAnswerFormat('*')}
                      title="Sisipkan format tebal (*teks*)"
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
                    >
                      <Bold className="w-3 h-3" />
                      Tebal
                    </button>
                    <button
                      type="button"
                      onClick={() => wrapAnswerFormat('_')}
                      title="Sisipkan format miring (_teks_)"
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
                    >
                      <Italic className="w-3 h-3" />
                      Miring
                    </button>
                    <button
                      type="button"
                      onClick={() => wrapAnswerFormat('`')}
                      title="Sisipkan format kode (`teks`)"
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
                    >
                      <Code className="w-3 h-3" />
                      Kode
                    </button>
                  </div>
                </div>
                <textarea
                  rows={4}
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  maxLength={2000}
                  placeholder="Tulis balasan lengkap yang ramah dan jelas untuk pelanggan..."
                  className="w-full p-3.5 text-sm leading-relaxed bg-white dark:bg-[#0B1114] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#0F766E] dark:focus:border-[#2DD4BF]"
                />
                <div className="mt-1 flex justify-end text-[11px] font-mono tabular-nums text-slate-400">
                  {answer.length}/2000
                </div>
              </div>
            </div>

            {/* Live WhatsApp Preview */}
            <div className="lg:col-span-5 flex flex-col justify-between bg-[#ECF4F2] dark:bg-[#0B1114] rounded-xl p-4 space-y-4">
              <div>
                <p className="text-xs font-medium text-slate-600 dark:text-slate-400 mb-3">
                  Pratinjau Pesan WhatsApp
                </p>
                <div className="space-y-2.5">
                  {/* Simulated customer bubble */}
                  <div className="flex justify-end">
                    <div className="max-w-[85%] rounded-xl rounded-tr-sm bg-[#D9F2EC] dark:bg-[#134E4A] px-3.5 py-2 text-xs text-slate-800 dark:text-slate-100">
                      {keywords[0] || keywordDraft.trim() || 'Halo, mau tanya dong...'}
                    </div>
                  </div>
                  {/* Bot reply bubble */}
                  <div className="flex justify-start">
                    <div className="max-w-[92%] rounded-xl rounded-tl-sm bg-white dark:bg-[#152126] px-3.5 py-2.5 text-xs leading-relaxed text-slate-700 dark:text-slate-200 shadow-xs space-y-1.5">
                      <p className="font-semibold text-slate-900 dark:text-white">
                        Auto-Reply CS · {question.trim() || 'Judul Pertanyaan'}
                      </p>
                      <div className="space-y-0.5">{renderWhatsAppPreview(answer)}</div>
                      <p className="pt-1 text-[11px] italic text-slate-400">
                        Neara Bot · Dekat Meski Jauh
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200/70 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setComposerOpen(false);
                    resetComposer();
                  }}
                  className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-300/70 dark:border-slate-700 rounded-lg hover:bg-white/70 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#0F766E] text-white rounded-lg hover:bg-[#0D5E58] disabled:opacity-50 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  {submitting
                    ? 'Menyimpan...'
                    : editingId
                    ? 'Simpan Perubahan'
                    : 'Simpan Rule'}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* Live Keyword Simulator */}
      <section className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Simulator Pencocokan Keyword
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Ketik contoh pesan pelanggan untuk mengecek rule mana yang akan langsung membalas.
            </p>
          </div>
          {simulatorInput && (
            <button
              type="button"
              onClick={() => setSimulatorInput('')}
              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Bersihkan
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Send className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={simulatorInput}
              onChange={(e) => setSimulatorInput(e.target.value)}
              placeholder="Coba ketik: min cara bayar gimana ya?"
              className="w-full pl-9 pr-3.5 py-2 text-sm bg-slate-50 dark:bg-[#0B1114] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#0F766E] dark:focus:border-[#2DD4BF]"
            />
          </div>
        </div>

        {simulatorInput.trim().length >= 2 && (
          <div className="pt-2 text-xs">
            {simulationMatch ? (
              <div className="p-3.5 rounded-lg bg-[#EDF7F5] dark:bg-[#14B8A6]/10 border border-[#0F766E]/25 dark:border-[#2DD4BF]/25 space-y-1.5">
                <p className="text-[#0F766E] dark:text-[#2DD4BF] font-medium">
                  Cocok dengan rule &ldquo;{simulationMatch.rule.question}&rdquo; lewat keyword{' '}
                  <span className="font-mono">{simulationMatch.keyword}</span>
                </p>
                <div className="text-slate-700 dark:text-slate-200 leading-relaxed">
                  {renderWhatsAppPreview(simulationMatch.rule.answer)}
                </div>
              </div>
            ) : (
              <p className="px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                Tidak ada keyword aktif yang cocok dengan pesan ini — bot akan mengabaikan atau meneruskan ke command normal.
              </p>
            )}
          </div>
        )}
      </section>

      {/* Toolbar: Search + Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari judul, keyword, atau isi balasan..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-[#0F766E] dark:focus:border-[#2DD4BF]"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          {(
            [
              { id: 'all', label: `Semua (${rules.length})` },
              { id: 'active', label: `Aktif (${activeCount})` },
              { id: 'inactive', label: `Nonaktif (${rules.length - activeCount})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                statusFilter === tab.id
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Rules List */}
      <section className="bg-white dark:bg-[#11191D] border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
        {filteredRules.length === 0 ? (
          <div className="py-12 px-6 text-center space-y-3">
            <MessageSquareText className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
            <div>
              <p className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                {rules.length === 0
                  ? 'Belum ada rule Auto-Reply'
                  : 'Tidak ada rule yang sesuai pencarian'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {rules.length === 0
                  ? 'Tambahkan keyword pertama agar bot otomatis menjawab pertanyaan pelanggan.'
                  : 'Coba ubah kata kunci pencarian atau pilih filter Semua.'}
              </p>
            </div>
            {rules.length === 0 && (
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#0F766E] text-white hover:bg-[#0D5E58] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Buat Rule Pertama
              </button>
            )}
          </div>
        ) : (
          filteredRules.map((rule) => {
            const isActive = rule.enabled !== false;
            const isConfirming = confirmDeleteId === rule.id;
            const isMatchedNow = simulationMatch?.rule.id === rule.id;
            return (
              <div
                key={rule.id}
                className={`p-5 transition-colors ${
                  isMatchedNow
                    ? 'bg-[#EDF7F5]/70 dark:bg-[#14B8A6]/8'
                    : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                      <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                        {rule.question}
                      </h3>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {rule.matchMode === 'exact' ? 'Sama persis' : 'Mengandung kata'}
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span className={isActive ? 'text-[#0F766E] dark:text-[#2DD4BF] font-medium' : 'text-slate-400'}>
                          {isActive ? 'Aktif' : 'Nonaktif'}
                        </span>
                        {isMatchedNow && (
                          <>
                            <span className="mx-1.5" aria-hidden="true">·</span>
                            <span className="text-[#0F766E] dark:text-[#2DD4BF] font-semibold">
                              Cocok dengan simulasi
                            </span>
                          </>
                        )}
                      </span>
                    </div>

                    <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300 line-clamp-2 max-w-3xl">
                      {rule.answer}
                    </p>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-xs">
                      <span className="text-slate-400 dark:text-slate-500">Keyword:</span>
                      <span className="font-mono text-slate-800 dark:text-slate-200">
                        {rule.keywords.join(', ')}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 self-start">
                    <ToggleSwitch
                      checked={isActive}
                      onChange={() => onUpdateRule(rule.id, { enabled: !isActive })}
                      label={`Toggle rule ${rule.question}`}
                    />
                    <button
                      type="button"
                      onClick={() => openEdit(rule)}
                      className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      title="Edit rule"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openDuplicate(rule)}
                      className="p-2 text-slate-500 dark:text-slate-400 hover:text-[#0F766E] dark:hover:text-[#2DD4BF] rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      title="Duplikat rule"
                    >
                      <Copy className="w-4 h-4" />
                    </button>
                    {isConfirming ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={async () => {
                            await onDeleteRule(rule.id);
                            setConfirmDeleteId(null);
                          }}
                          className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-rose-600 text-white hover:bg-rose-700 cursor-pointer whitespace-nowrap"
                        >
                          Hapus
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1.5 text-xs font-medium rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                        >
                          Batal
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(rule.id)}
                        className="p-2 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                        title="Hapus rule"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
