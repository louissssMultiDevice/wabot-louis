'use strict';

/**
 * lib/tarotDeck.js — Shared 22 Major Arcana Deck & Reading Generator for Neara Tarot
 */

const { getGeminiClient, hasGeminiKey } = require('./gemini');

const MAJOR_ARCANA = [
  { id: 0, roman: '0', name: 'The Fool', idName: 'Sang Pengembara', keyword: 'Awal Baru & Nekat', upright: 'Langkah nekat yang ternyata membuka pintu rezeki dan pengalaman baru.', reversed: 'Terlalu impulsif tanpa mikir panjang — cek dompet dan risikonya dulu.', symbol: 'sun_spiral' },
  { id: 1, roman: 'I', name: 'The Magician', idName: 'Sang Pesulap', keyword: 'Skill & Manifestasi', upright: 'Semua bahan dan bakat sudah ada di tanganmu, tinggal eksekusi sekarang.', reversed: 'Kebanyakan wacana dan overthinking, kurang aksi nyata.', symbol: 'infinity' },
  { id: 2, roman: 'II', name: 'The High Priestess', idName: 'Pendeta Wanita', keyword: 'Intuisi & Rahasia', upright: 'Ikuti firasat pertamamu, ada fakta tersembunyi yang pelan-pelan terungkap.', reversed: 'Mengabaikan red flag yang sebenarnya sudah terpampang jelas.', symbol: 'crescent' },
  { id: 3, roman: 'III', name: 'The Empress', idName: 'Sang Ratu', keyword: 'Kemakmuran & Pesona', upright: 'Energi kreatif, kasih sayang, dan kelimpahan lagi manis-manisnya.', reversed: 'Terlalu memanjakan diri atau kehabisan energi mengurus orang lain.', symbol: 'venus' },
  { id: 4, roman: 'IV', name: 'The Emperor', idName: 'Sang Kaisar', keyword: 'Struktur & Otoritas', upright: 'Waktunya tegas, rapiin rencana, dan pegang kendali penuh atas situasi.', reversed: 'Terlalu keras kepala atau kaku sampai susah diajak kompromi.', symbol: 'crown' },
  { id: 5, roman: 'V', name: 'The Hierophant', idName: 'Sang Penuntun', keyword: 'Tradisi & Mentor', upright: 'Saran dari orang berpengalaman atau jalur yang terstruktur akan membantumu.', reversed: 'Saatnya mendobrak aturan lama yang cuma bikin jalan di tempat.', symbol: 'keys' },
  { id: 6, roman: 'VI', name: 'The Lovers', idName: 'Sang Kekasih', keyword: 'Koneksi & Pilihan Hati', upright: 'Chemistry kuat dan keputusan penting yang butuh keselarasan hati.', reversed: 'Tarikan emosi yang bikin bimbang atau miskomunikasi dalam hubungan.', symbol: 'twin_hearts' },
  { id: 7, roman: 'VII', name: 'The Chariot', idName: 'Kereta Perang', keyword: 'Melaju & Kemenangan', upright: 'Gas pol menuju target! Fokus tinggi akan menggilas semua rintangan.', reversed: 'Arah melenceng karena terlalu terburu-buru atau kurang rem.', symbol: 'chariot' },
  { id: 8, roman: 'VIII', name: 'Strength', idName: 'Kekuatan Batin', keyword: 'Sabar & Keberanian', upright: 'Keteguhan hati yang lembut justru menaklukkan situasi paling rumit.', reversed: 'Emosi gampang kepancing atau mulai meragukan kemampuan diri.', symbol: 'lion' },
  { id: 9, roman: 'IX', name: 'The Hermit', idName: 'Sang Pertapa', keyword: 'Refleksi & Jeda', upright: 'Ambil waktu tenang sejenak dari keramaian untuk menemukan jawaban jujur.', reversed: 'Terlalu menutup diri sampai lupa kalau teman-temanmu siap bantu.', symbol: 'lantern' },
  { id: 10, roman: 'X', name: 'Wheel of Fortune', idName: 'Roda Takdir', keyword: 'Plot Twist & Keberuntungan', upright: 'Roda berputar cepat ke atas — bersiaplah menyambut peluang tak terduga.', reversed: 'Fase naik-turun yang sementara; jangan panik, tunggu giliran berikutnya.', symbol: 'wheel' },
  { id: 11, roman: 'XI', name: 'Justice', idName: 'Keadilan', keyword: 'Karma & Keseimbangan', upright: 'Apa yang kamu tanam mulai berbuah adil. Keputusan objektif membawa hasil terbaik.', reversed: 'Ada ketimpangan atau janji yang belum dilunasi, bereskan pelan-pelan.', symbol: 'scales' },
  { id: 12, roman: 'XII', name: 'The Hanged Man', idName: 'Perspektif Baru', keyword: 'Jeda & Sudut Pandang', upright: 'Berhenti memaksakan satu cara; lihat masalahnya dari sisi yang terbalik.', reversed: 'Menunda keputusan penting cuma bikin kamu menggantung lebih lama.', symbol: 'halo' },
  { id: 13, roman: 'XIII', name: 'Death', idName: 'Transformasi', keyword: 'Tutup Bab Lama', upright: 'Satu fase selesai sepenuhnya agar babak baru yang lebih sehat bisa dimulai.', reversed: 'Masih berat melepas kebiasaan atau masa lalu yang sudah kedaluwarsa.', symbol: 'eclipse' },
  { id: 14, roman: 'XIV', name: 'Temperance', idName: 'Harmoni', keyword: 'Keseimbangan & Sabar', upright: 'Meramu kerja keras, istirahat, dan kesabaran menjadi hasil yang matang.', reversed: 'Jadwal berantakan atau terlalu ekstrem ke satu sisi saja.', symbol: 'chalice' },
  { id: 15, roman: 'XV', name: 'The Devil', idName: 'Godaan', keyword: 'Obsesi & Keterikatan', upright: 'Hati-hati godaan diskon, toxic attachment, atau kebiasaan begadang tanpa henti.', reversed: 'Saatnya memutus rantai kebiasaan buruk dan kembali merdeka.', symbol: 'chains' },
  { id: 16, roman: 'XVI', name: 'The Tower', idName: 'Menara Petir', keyword: 'Kejutan & Bongkar Total', upright: 'Kebenaran mendadak menghantam agar fondasi rapuh diganti yang jauh lebih kuat.', reversed: 'Menahan perubahan yang sebenarnya sudah tak terelakkan.', symbol: 'lightning' },
  { id: 17, roman: 'XVII', name: 'The Star', idName: 'Bintang Harapan', keyword: 'Pemulihan & Cahaya', upright: 'Setelah badai reda, harapan cerah dan ketenangan hati datang menyambutmu.', reversed: 'Harapan masih ada, cuma tertutup kelelahan sesaat — isi ulang tenagamu.', symbol: 'star' },
  { id: 18, roman: 'XVIII', name: 'The Moon', idName: 'Bulan Malam', keyword: 'Misteri & Ilusi', upright: 'Jangan langsung percaya gosip atau asumsi malam hari sebelum cek faktanya.', reversed: 'Kabut kebingungan mulai sirna, kebenaran tampil lebih jernih.', symbol: 'moon' },
  { id: 19, roman: 'XIX', name: 'The Sun', idName: 'Mentari Cerah', keyword: 'Sukses & Kebahagiaan', upright: 'Kemenangan jelas, kabar baik, dan aura positif penuh percaya diri!', reversed: 'Sukses tetap datang, hanya butuh sedikit kesabaran ekstra.', symbol: 'sun' },
  { id: 20, roman: 'XX', name: 'Judgement', idName: 'Panggilan Jiwa', keyword: 'Kebangkitan & Evaluasi', upright: 'Panggilan besar datang — jawab dengan versi terbaik dirimu hari ini.', reversed: 'Jangan terlalu keras menghakimi kesalahan masa lalu.', symbol: 'trumpet' },
  { id: 21, roman: 'XXI', name: 'The World', idName: 'Sang Semesta', keyword: 'Pencapaian Utuh', upright: 'Satu siklus besar tuntas gemilang! Rayakan kemenangan dan siapkan level baru.', reversed: 'Tinggal satu langkah terakhir lagi sebelum garis finis tercapai.', symbol: 'wreath' },
];

const TOPIC_LABELS = {
  cinta: 'Asmara & Jodoh',
  karier: 'Karier & Cuan',
  keuangan: 'Dompet & Rezeki',
  umum: 'Perjalanan Hidup',
};

const SPREAD_POSITIONS = ['Masa Lalu', 'Masa Kini', 'Masa Depan'];

function createShuffledDeckIds() {
  const arr = MAJOR_ARCANA.map((c) => c.id);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function normalizeTopic(raw) {
  const t = String(raw || '').toLowerCase();
  if (/(cinta|asmara|jodoh|pacar|gebetan|crush|mantan|love|nikah)/.test(t)) return 'cinta';
  if (/(karier|kerja|kuliah|skripsi|bisnis|proyek|job|boss)/.test(t)) return 'karier';
  if (/(uang|duit|cuan|dompet|gaji|rejeki|rezeki|invest|finansial)/.test(t)) return 'keuangan';
  return 'umum';
}

function enrichPickedCard(entry) {
  const card = MAJOR_ARCANA.find((c) => c.id === Number(entry?.id)) || MAJOR_ARCANA[0];
  const reversed = Boolean(entry?.reversed);
  return {
    ...card,
    position: entry?.position || 'Masa Kini',
    reversed,
    orientationLabel: reversed ? 'Terbalik (Reversed)' : 'Tegak (Upright)',
    meaning: reversed ? card.reversed : card.upright,
    pickedBy: entry?.pickedBy || 'Pencari Takdir',
  };
}

function buildFallbackReading({ topic, question, seekerName, cards }) {
  const topicLabel = TOPIC_LABELS[topic] || TOPIC_LABELS.umum;
  const [c1, c2, c3] = cards.map(enrichPickedCard);
  const qNote = question ? ` untuk pertanyaan "${question}"` : '';
  return {
    topicLabel,
    headline: `${c2.idName} Menuntun ${topicLabel}`,
    summary: `Untuk ${seekerName || 'kamu'}${qNote}, tebaran kartu memperlihatkan transisi dari ${c1.name} menuju energi ${c3.name}.`,
    past: `${c1.name} (${c1.orientationLabel}): ${c1.meaning}`,
    present: `${c2.name} (${c2.orientationLabel}): ${c2.meaning}`,
    future: `${c3.name} (${c3.orientationLabel}): ${c3.meaning}`,
    advice: `Saran Neara Oracle: pegang kendali di fase ${c2.keyword.toLowerCase()}, hindari drama tidak perlu, dan siapkan ruang buat kejutan ${c3.keyword.toLowerCase()}.`,
    generatedAt: new Date().toISOString(),
  };
}

function extractJsonObject(raw) {
  const txt = String(raw || '').trim();
  const fenced = txt.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : txt;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

async function generateTarotReading({ topic = 'umum', question = '', seekerName = 'Sahabat Neara', picked = [] }) {
  const safeTopic = TOPIC_LABELS[topic] ? topic : 'umum';
  const cards = (Array.isArray(picked) ? picked : []).slice(0, 3).map(enrichPickedCard);
  if (cards.length < 3) {
    throw new Error('Pilih 3 kartu tarot terlebih dahulu.');
  }

  const fallback = buildFallbackReading({ topic: safeTopic, question, seekerName, cards });
  if (!hasGeminiKey()) return fallback;

  try {
    const ai = getGeminiClient();
    const spreadText = cards
      .map((c, idx) => `${idx + 1}. Posisi ${c.position}: ${c.roman} ${c.name} (${c.idName}) — ${c.orientationLabel}. Inti simbol: ${c.meaning}`)
      .join('\n');

    const prompt = `Kamu adalah peramal Tarot modern Neara Oracle — bahasamu Bahasa Indonesia Jaksel yang elegan, hangat, terasa akurat sekaligus sedikit jenaka (relatable dengan anak muda soal cinta, karier, dan dompet akhir bulan).
Nama penanya: ${seekerName}
Kategori ramalan: ${TOPIC_LABELS[safeTopic]}
${question ? `Pertanyaan khusus: "${question}"\n` : ''}Hasil 3 kartu yang ditarik:
${spreadText}

Buat pembacaan Tarot yang kohesif menghubungkan ketiga kartu di atas.
Balas HANYA JSON valid:
{
  "headline": "Judul ramalan puitis-catchy maks 46 karakter",
  "summary": "Ringkasan 1-2 kalimat menyeluruh yang mengaitkan topik & 3 kartu",
  "past": "Makna kartu Masa Lalu dalam 2 kalimat pendek",
  "present": "Makna kartu Masa Kini dalam 2 kalimat pendek",
  "future": "Makna kartu Masa Depan dalam 2 kalimat pendek",
  "advice": "1 saran penutup konkret yang kocak tapi ngena"
}`;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction: 'Kamu adalah peramal Tarot profesional dan witty. Balas hanya JSON murni.',
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    const parsed = extractJsonObject(interaction.output_text);
    if (!parsed || !parsed.summary || !parsed.advice) return fallback;

    return {
      topicLabel: TOPIC_LABELS[safeTopic],
      headline: String(parsed.headline || fallback.headline).replace(/[*_`#]/g, '').slice(0, 60),
      summary: String(parsed.summary).replace(/[*_`#]/g, '').slice(0, 320),
      past: String(parsed.past || fallback.past).replace(/[*_`#]/g, '').slice(0, 260),
      present: String(parsed.present || fallback.present).replace(/[*_`#]/g, '').slice(0, 260),
      future: String(parsed.future || fallback.future).replace(/[*_`#]/g, '').slice(0, 260),
      advice: String(parsed.advice).replace(/[*_`#]/g, '').slice(0, 240),
      generatedAt: new Date().toISOString(),
    };
  } catch {
    return fallback;
  }
}

module.exports = {
  MAJOR_ARCANA,
  TOPIC_LABELS,
  SPREAD_POSITIONS,
  createShuffledDeckIds,
  normalizeTopic,
  enrichPickedCard,
  generateTarotReading,
};
