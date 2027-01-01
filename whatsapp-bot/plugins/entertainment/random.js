'use strict';

const { section } = require('../../lib/formatter');
const { pickRandom } = require('../../lib/helpers');

const FACTS = [
  {
    id: 'octo-hearts',
    fact: 'Gurita memiliki tiga jantung dan darah berwarna biru.',
    science:
      'Dua jantung branchial memompa darah melewati insang, sedangkan satu jantung sistemik memompa ke seluruh tubuh. Darah gurita berwarna biru karena memakai hemosianin berbasis tembaga (bukan hemoglobin berbasis zat besi), yang jauh lebih efisien mengikat oksigen di air laut dingin dan rendah oksigen.',
  },
  {
    id: 'honey-shelf',
    fact: 'Madu murni hampir tidak pernah kedaluwarsa jika disimpan tertutup rapat.',
    science:
      'Madu memiliki kadar air sangat rendah (~17–18%), pH asam (3,2–4,5), serta mengandung enzim glukosa oksidase yang menghasilkan hidrogen peroksida dalam jumlah kecil. Kombinasi ini membuat bakteri dan jamur tidak mampu tumbuh karena tekanan osmotik menarik air keluar dari sel mikroba.',
  },
  {
    id: 'indonesia-islands',
    fact: 'Indonesia merupakan negara kepulauan terbesar di dunia dengan lebih dari 17.000 pulau.',
    science:
      'Letak Indonesia di pertemuan tiga lempeng tektonik besar (Indo-Australia, Eurasia, dan Pasifik) memicu aktivitas vulkanik dan pengangkatan kerak bumi yang membentuk busur kepulauan luas. Secara resmi, ribuan pulau ini terbentang di sepanjang garis khatulistiwa sepanjang ±5.120 km.',
  },
  {
    id: 'sound-water',
    fact: 'Suara merambat lebih dari empat kali lebih cepat di dalam air dibanding di udara.',
    science:
      'Di udara suhu 20°C, laju bunyi sekitar 343 m/detik, sedangkan di air laut sekitar 1.480–1.500 m/detik. Hal ini terjadi karena molekul air tersusun jauh lebih rapat dan kurang mudah dimampatkan, sehingga getaran mekanis gelombang bunyi berpindah antarpartikel jauh lebih cepat.',
  },
  {
    id: 'koala-fingerprints',
    fact: 'Sidik jari koala sangat mirip dengan sidik jari manusia bahkan di bawah mikroskop.',
    science:
      'Fenomena ini disebut evolusi konvergen: primata dan koala berkembang di garis evolusi terpisah, tetapi sama-sama mengalami tekanan adaptasi untuk mencengkeram cabang pohon secara presisi. Alur papiler di ujung jari meningkatkan gesekan dan sensitivitas sentuhan saat memanjat dan memetik daun.',
  },
  {
    id: 'bananas-radioactive',
    fact: 'Pisang bersifat sedikit radioaktif secara alami.',
    science:
      'Pisang kaya akan kalium, dan sekitar 0,012% kalium alami berupa isotop radioaktif Kalium-40 (K-40). Dosis radiasinya hanya sekitar 0,1 mikrosievert per buah—sangat kecil dan aman; tubuh manusia pun menjaga kadar kalium tetap seimbang secara homeostasis.',
  },
  {
    id: 'venus-day',
    fact: 'Satu hari rotasi di planet Venus lebih lama daripada satu tahun revolusinya mengelilingi Matahari.',
    science:
      'Venus membutuhkan sekitar 243 hari Bumi untuk satu kali berotasi pada porosnya (dengan arah mundur/retrograde), sedangkan satu kali orbit penuh mengelilingi Matahari hanya memakan waktu sekitar 225 hari Bumi.',
  },
  {
    id: 'brain-energy',
    fact: 'Otak manusia hanya sekitar 2% dari berat tubuh, tetapi mengonsumsi ±20% energi harian.',
    science:
      'Sebagian besar energi (ATP) dari glukosa dan oksigen dipakai neuron untuk menjaga gradien ion natrium-kalium lewat pompa Na⁺/K⁺-ATPase agar sinyal listrik saraf dapat bekerja terus-menerus, bahkan saat tidur.',
  },
  {
    id: 'lightning-heat',
    fact: 'Suhu kilat petir jauh lebih panas daripada permukaan Matahari.',
    science:
      'Arus listrik pelepasan muatan petir dapat mencapai 30.000 ampere dan memanaskan saluran udara di sekitarnya hingga sekitar 28.000–30.000°C—hampir 5 kali lebih panas dari fotosfer Matahari (±5.500°C). Pemuaian udara yang sangat cepat inilah yang menghasilkan suara guntur.',
  },
  {
    id: 'water-triple',
    fact: 'Air bisa mendidih dan membeku secara bersamaan pada kondisi tertentu.',
    science:
      'Kondisi ini disebut titik tripel (triple point). Untuk air murni, titik tripel terjadi pada suhu 0,01°C (273,16 K) dan tekanan sangat rendah 611,657 Pa (~0,006 atm), ketika fase padat, cair, dan gas berada dalam kesetimbangan termodinamika sekaligus.',
  },
  {
    id: 'sharks-older-trees',
    fact: 'Hiu sudah ada di Bumi lebih lama daripada pohon.',
    science:
      'Fosil sisik hiu tertua berasal dari sekitar 450 juta tahun lalu (periode Ordovisium), sedangkan pohon berkayu pertama seperti Archaeopteris baru muncul sekitar 385 juta tahun lalu (periode Devon). Hiu bertahan melewati beberapa kepunahan massal.',
  },
  {
    id: 'blue-sky',
    fact: 'Langit siang berwarna biru karena penyebaran cahaya Matahari di atmosfer.',
    science:
      'Fenomena ini adalah hamburan Rayleigh: molekul nitrogen dan oksigen di atmosfer jauh lebih efektif menghamburkan cahaya bergelombang pendek (biru/ungu) dibanding gelombang panjang (merah). Mata manusia lebih peka terhadap warna biru dibanding ungu, sehingga langit tampak biru.',
  },
  {
    id: 'bones-adult',
    fact: 'Bayi manusia lahir dengan sekitar 300 tulang, lalu menyatu menjadi 206 saat dewasa.',
    science:
      'Banyak tulang bayi awalnya tersusun dari tulang rawan (kartilago) yang lentur agar aman melewati proses kelahiran dan mendukung pertumbuhan cepat. Seiring usia, proses osifikasi menggabungkan beberapa segmen tulang seperti pada tengkorak, panggul, dan tulang belakang.',
  },
  {
    id: 'eiffel-grows',
    fact: 'Menara Eiffel bisa bertambah tinggi hingga sekitar 15 cm saat musim panas.',
    science:
      'Menara ini terbuat dari besi tempa yang mengalami pemuaian termal ketika suhu naik. Pada hari panas terik, partikel logam bergetar lebih kuat dan jarak antaratom sedikit melebar, sehingga struktur sepanjang ±300 meter tersebut memanjang sementara dan kembali menyusut saat dingin.',
  },
  {
    id: 'octopus-neurons',
    fact: 'Lebih dari separuh neuron gurita berada di lengan-lengannya, bukan di kepala.',
    science:
      'Gurita memiliki sekitar 500 juta neuron, dan hampir dua pertiganya tersebar di delapan lengannya sebagai ganglion saraf semi-otonom. Sistem ini memungkinkan setiap lengan merespons sentuhan, mengecap permukaan, dan bergerak secara lokal tanpa harus menunggu perintah detail dari otak pusat.',
  },
];

const SESSION_TTL_MS = 10 * 60_000;
const sessions = new Map();

function sessionKey(chatId, senderNumber) {
  return `${String(chatId || 'dm')}::${String(senderNumber || 'unknown')}`;
}

function pruneSessions() {
  const now = Date.now();
  for (const [k, v] of sessions.entries()) {
    if (!v || now > v.expiresAt) sessions.delete(k);
  }
}

function hasActiveSession(chatId, senderNumber) {
  pruneSessions();
  return sessions.has(sessionKey(chatId, senderNumber));
}

function getSessionUpdatedAt(chatId, senderNumber) {
  const entry = sessions.get(sessionKey(chatId, senderNumber));
  return entry ? entry.updatedAt : 0;
}

function setFactSession(chatId, senderNumber, factItem) {
  pruneSessions();
  const now = Date.now();
  sessions.set(sessionKey(chatId, senderNumber), {
    factItem,
    updatedAt: now,
    expiresAt: now + SESSION_TTL_MS,
  });
}

function handleSessionReply({ text, chatId, senderNumber, prefix = '.' }) {
  pruneSessions();
  const key = sessionKey(chatId, senderNumber);
  const entry = sessions.get(key);
  if (!entry || !entry.factItem) return { handled: false };

  const clean = String(text || '').trim().toLowerCase().replace(/[.!?]+$/g, '');
  if (!clean) return { handled: false };

  const yesSet = new Set(['ya', 'iya', 'yes', 'y', 'mau', 'boleh', 'ok', 'oke', 'gas', 'lanjut', '1', 'mau dong', 'iya mau']);
  const noSet = new Set(['tidak', 'tdk', 'ga', 'gak', 'nggak', 'engga', 'enggak', 'no', 'n', 'batal', 'skip', '2', 'tidak usah']);

  if (yesSet.has(clean)) {
    const { factItem } = entry;
    sessions.delete(key);
    return {
      handled: true,
      text: section('Data Ilmiah', [
        `_${factItem.fact}_`,
        '',
        factItem.science,
        '',
        `Ketik *${prefix}fakta* lagi untuk fakta unik lainnya.`,
      ]),
    };
  }

  if (noSet.has(clean)) {
    sessions.delete(key);
    return {
      handled: true,
      text: `Siap, ketik *${prefix}fakta* kapan saja untuk membaca fakta unik lainnya.`,
    };
  }

  return { handled: false };
}

module.exports = {
  name: 'random',
  description: 'Utilitas acak: fakta unik dengan data ilmiah interaktif, lempar dadu, koin, dan pemilih opsi.',
  command: ['random', 'fakta', 'dice', 'coin', 'choose'],
  alias: ['pilih', 'dadu', 'fact'],
  category: 'Entertainment',
  permission: 'public',
  hasActiveSession,
  getSessionUpdatedAt,
  handleSessionReply,
  async execute(ctx) {
    const { command, text, prefix, chatId, senderNumber } = ctx;

    if (command === 'dice' || command === 'dadu') {
      const num = Math.floor(Math.random() * 6) + 1;
      return `Hasil lempar dadu: *${num}*`;
    }

    if (command === 'coin') {
      const side = Math.random() < 0.5 ? 'Gambar' : 'Angka';
      return `Hasil lempar koin: *${side}*`;
    }

    if (command === 'choose' || command === 'pilih') {
      const options = String(text || '')
        .split(/[|,]/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (options.length < 2) {
        return `Gunakan: *${prefix}choose Opsi A|Opsi B|Opsi C*`;
      }
      return `Dari pilihan (${options.join(', ')}), saya memilih: *${pickRandom(options)}*`;
    }

    const picked = pickRandom(FACTS);
    setFactSession(chatId, senderNumber, picked);
    return section('Fakta Unik', [
      picked.fact,
      '',
      'Mau data ilmiahnya? Balas *ya* atau *tidak*.',
    ]);
  },
};
