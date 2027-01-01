'use strict';

/**
 * plugins/entertainment/sidang.js — Sidang Grup Interaktif (WA Voting + Web Courtroom + Judge VN + Mugshot Vonis PNG)
 * Commands:
 *  - .sidang @target <dakwaan>   : Buka sidang baru + Surat Dakwaan PNG + Link Web Session
 *  - .vonis bersalah|bebas       : Vote juri lewat WhatsApp untuk sidang aktif di chat ini
 *  - .sidang tutup / .vonis tutup: Tutup sidang, cetak Mugshot/Surat Vonis PNG & VN Hakim!
 */

const sharp = require('sharp');
const QRCode = require('qrcode');
const sessionHub = require('../../system/sessionHub');
const { getGeminiClient, hasGeminiKey } = require('../../lib/gemini');
const { synthesizeStyledVoice, wavBufferToOpus, wavBufferToMp3 } = require('../../lib/ttsAudio');
const { injectAppleEmojisInSvg } = require('../../lib/appleEmoji');
const { section } = require('../../lib/formatter');
const {
  esc,
  wrapByWidth,
  FONT_FAMILY,
  resolveMockupAvatarDataUri,
  extractContextInfo,
  renderAvatarSvg,
} = require('./fakeMockupHelpers');

function resolvePublicBaseUrl() {
  const raw = String(process.env.APP_URL || process.env.SHARED_APP_URL || '').trim().replace(/\/+$/, '');
  return raw || 'http://localhost:3000';
}

function getLatestOpenSidangForChat(chatId) {
  return sessionHub.listSessions({ status: 'open', limit: 30 })
    .find((s) => s.type === 'sidang' && s.chatId === chatId) || null;
}

async function generateVerdictScript({ defendantName, charge, guiltyCount, innocentCount, verdict, caseNo }) {
  const verdictLabel = verdict === 'guilty' ? 'BERSALAH' : 'BEBAS MURNI';
  const fallback = verdict === 'guilty'
    ? `Tok! Tok! Tok! Berdasarkan perkara nomor ${caseNo}, Majelis Hakim Neara menyatakan terdakwa ${defendantName} secara sah dan meyakinkan ${verdictLabel} atas dakwaan ${charge}, dengan suara juri ${guiltyCount} lawan ${innocentCount}. Hukumannya: wajib traktir kopi atau kirim voice note permintaan maaf ke seluruh grup!`
    : `Tok! Tok! Tok! Berdasarkan perkara nomor ${caseNo}, Majelis Hakim Neara menyatakan terdakwa ${defendantName} ${verdictLabel} dari dakwaan ${charge}, karena suara juri ${innocentCount} membebaskan melawan ${guiltyCount}. Nama baik terdakwa dipulihkan, sidang resmi ditutup!`;

  if (!hasGeminiKey()) return fallback;

  try {
    const ai = getGeminiClient();
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: `Buat amar putusan hakim pengadilan grup WhatsApp yang super dramatis, formal tapi KOCAK (maksimal 55 kata, Bahasa Indonesia natural untuk dibacakan dengan suara berat seperti hakim).
Data sidang:
- Nomor Perkara: ${caseNo}
- Terdakwa: ${defendantName}
- Dakwaan: ${charge}
- Hasil Juri: Bersalah ${guiltyCount} vs Bebas ${innocentCount}
- Putusan Akhir: ${verdictLabel}
${verdict === 'guilty' ? 'Sertakan 1 hukuman kocak khas nongkrong/grup.' : 'Sertakan pemulihan nama baik kocak.'}
Balas hanya teks ucapan hakim tanpa markdown atau tanda kutip.`,
      system_instruction: 'Kamu adalah Hakim Agung Pengadilan Grup Neara yang berwibawa sekaligus lucu.',
      generation_config: { thinking_level: 'low' },
      store: false,
    });
    const out = String(interaction.output_text || '').replace(/[*_`#"]/g, '').trim();
    return out.length >= 25 ? out.slice(0, 520) : fallback;
  } catch {
    return fallback;
  }
}

async function makeQrDataUri(url) {
  try {
    return await QRCode.toDataURL(url, {
      margin: 1,
      width: 240,
      color: { dark: '#0f172a', light: '#fef3c7' },
    });
  } catch {
    return null;
  }
}

async function renderCourtCard({ mode = 'docket', state, sessionUrl = '' }) {
  const W = 1080;
  const H = 1280;
  const isVerdict = mode === 'verdict';
  const verdict = state.verdict === 'innocent' ? 'innocent' : 'guilty';
  const votesArr = Object.values(state.votes || {});
  const guilty = votesArr.filter((v) => v?.choice === 'guilty').length;
  const innocent = votesArr.filter((v) => v?.choice === 'innocent').length;
  const total = Math.max(1, guilty + innocent);
  const guiltyPct = Math.round((guilty / total) * 100);

  const chargeLines = wrapByWidth(state.charge || '-', 840, 32, false, 3);
  const chargeSvg = chargeLines
    .map(
      (line, i) =>
        `<text x="120" y="${736 + i * 44}" font-family="${FONT_FAMILY}" font-size="32" font-weight="600" fill="#fef3c7">${esc(line)}</text>`
    )
    .join('\n');

  const decreeLines = isVerdict
    ? wrapByWidth(state.verdictText || '', 840, 24, false, 4)
    : [];
  const decreeSvg = decreeLines
    .map(
      (line, i) =>
        `<text x="120" y="${1034 + i * 34}" font-family="${FONT_FAMILY}" font-size="24" font-weight="500" fill="#cbd5e1">${esc(line)}</text>`
    )
    .join('\n');

  // Mugshot height ruler lines behind avatar
  const rulerLines = [0, 1, 2, 3, 4, 5, 6]
    .map((idx) => {
      const ry = 266 + idx * 42;
      const cm = 190 - idx * 5;
      return `
        <line x1="250" y1="${ry}" x2="830" y2="${ry}" stroke="#94a3b8" stroke-opacity="0.2" stroke-width="1.5"/>
        <text x="234" y="${ry + 6}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="16" font-weight="700" fill="#64748b">${cm}</text>
      `;
    })
    .join('\n');

  const avatarSvg = renderAvatarSvg(
    540,
    384,
    112,
    state.defendantName || 'Terdakwa',
    state.defendantAvatar || null,
    isVerdict ? (verdict === 'guilty' ? '#ef4444' : '#10b981') : '#f59e0b'
  );

  const stampColor = verdict === 'guilty' ? '#ef4444' : '#10b981';
  const stampText = verdict === 'guilty' ? 'BERSALAH' : 'BEBAS';
  const stampSvg = isVerdict
    ? `
      <g transform="translate(650, 310) rotate(-14)">
        <rect x="-150" y="-44" width="300" height="88" rx="14" fill="#0f172a" fill-opacity="0.72" stroke="${stampColor}" stroke-width="7"/>
        <rect x="-140" y="-34" width="280" height="68" rx="9" fill="none" stroke="${stampColor}" stroke-width="2" stroke-dasharray="8 6"/>
        <text x="0" y="16" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="48" font-weight="900" fill="${stampColor}" letter-spacing="4">${stampText}</text>
      </g>
    `
    : '';

  const qrDataUri = !isVerdict && sessionUrl ? await makeQrDataUri(sessionUrl) : null;
  const qrSvg = qrDataUri
    ? `
      <rect x="772" y="968" width="188" height="188" rx="20" fill="#fef3c7"/>
      <image href="${qrDataUri}" x="786" y="982" width="160" height="160"/>
      <text x="866" y="1182" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="16" font-weight="700" fill="#fcd34d">SCAN UNTUK VOTE</text>
    `
    : '';

  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="ctBg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#17120e"/>
      <stop offset="50%" stop-color="#1c1917"/>
      <stop offset="100%" stop-color="#0c0a09"/>
    </linearGradient>
    <radialGradient id="ctGlow" cx="0.5" cy="0.3" r="0.55">
      <stop offset="0%" stop-color="#d97706" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#d97706" stop-opacity="0"/>
    </radialGradient>
  </defs>

  <rect width="${W}" height="${H}" fill="url(#ctBg)"/>
  <rect width="${W}" height="${H}" fill="url(#ctGlow)"/>
  <rect x="38" y="38" width="${W - 76}" height="${H - 76}" rx="32" fill="none" stroke="#f59e0b" stroke-opacity="0.4" stroke-width="2.5"/>
  <rect x="52" y="52" width="${W - 104}" height="${H - 104}" rx="24" fill="none" stroke="#f59e0b" stroke-opacity="0.16" stroke-width="1.5"/>

  <!-- Top Header -->
  <text x="540" y="122" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="22" font-weight="800" fill="#f59e0b" letter-spacing="6">PENGADILAN NEGERI GRUP</text>
  <text x="540" y="176" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="52" font-weight="900" fill="#ffffff" letter-spacing="1">${isVerdict ? 'SURAT VONIS RESMI' : 'SURAT DAKWAAN'}</text>
  <text x="540" y="216" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="22" font-weight="700" fill="#a8a29e" letter-spacing="2">NO. PERKARA: ${esc(state.caseNo || 'NR-0001/PN-GRUP')}</text>

  <!-- Mugshot Backdrop -->
  <rect x="190" y="242" width="700" height="312" rx="22" fill="#0f172a" fill-opacity="0.72" stroke="#475569" stroke-opacity="0.5" stroke-width="2"/>
  ${rulerLines}
  ${avatarSvg}
  ${stampSvg}

  <!-- Defendant placard -->
  <rect x="290" y="526" width="500" height="84" rx="14" fill="#fef3c7" stroke="#b45309" stroke-width="3"/>
  <text x="540" y="560" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="18" font-weight="800" fill="#78350f" letter-spacing="3">TERDAKWA</text>
  <text x="540" y="596" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="34" font-weight="900" fill="#1c1917">${esc((state.defendantName || 'Terdakwa').slice(0, 26))}</text>

  <!-- Charge box -->
  <rect x="86" y="646" width="908" height="232" rx="22" fill="#292524" fill-opacity="0.88" stroke="#f59e0b" stroke-opacity="0.32" stroke-width="2"/>
  <text x="120" y="692" font-family="${FONT_FAMILY}" font-size="20" font-weight="800" fill="#fbbf24" letter-spacing="3">PASAL &amp; DAKWAAN</text>
  ${chargeSvg}

  <!-- Vote meter -->
  <g transform="translate(86, 898)">
    <text x="0" y="24" font-family="${FONT_FAMILY}" font-size="22" font-weight="800" fill="#f87171">BERSALAH: ${guilty}</text>
    <text x="908" y="24" text-anchor="end" font-family="${FONT_FAMILY}" font-size="22" font-weight="800" fill="#34d399">BEBAS: ${innocent}</text>
    <rect x="0" y="38" width="908" height="18" rx="9" fill="#065f46"/>
    <rect x="0" y="38" width="${Math.round(9.08 * (guilty + innocent === 0 ? 50 : guiltyPct))}" height="18" rx="9" fill="#dc2626"/>
  </g>

  ${isVerdict ? `
    <text x="120" y="998" font-family="${FONT_FAMILY}" font-size="20" font-weight="800" fill="#fcd34d" letter-spacing="3">AMAR PUTUSAN HAKIM</text>
    ${decreeSvg}
  ` : `
    <text x="120" y="1014" font-family="${FONT_FAMILY}" font-size="26" font-weight="800" fill="#fef3c7">Jaksa: ${esc(state.prosecutor || '-')}</text>
    <text x="120" y="1058" font-family="${FONT_FAMILY}" font-size="26" font-weight="800" fill="#cbd5e1">Pembela: ${esc(state.lawyer || '-')}</text>
    <text x="120" y="1116" font-family="${FONT_FAMILY}" font-size="22" font-weight="600" fill="#fcd34d">Vote WA: .vonis bersalah | .vonis bebas</text>
    <text x="120" y="1152" font-family="${FONT_FAMILY}" font-size="20" font-weight="500" fill="#a8a29e">Tutup sidang: .sidang tutup</text>
    ${qrSvg}
  `}

  <text x="540" y="1214" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="18" font-weight="700" fill="#78716c" letter-spacing="2">NEARA COURT · DEKAT MESKI JAUH</text>
</svg>`;

  const enriched = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(enriched)).png({ compressionLevel: 7 }).toBuffer();
}

async function deliverVerdictForSession(session) {
  const st = session.state || {};
  const votesArr = Object.values(st.votes || {});
  const guiltyCount = votesArr.filter((v) => v?.choice === 'guilty').length;
  const innocentCount = votesArr.filter((v) => v?.choice === 'innocent').length;
  const verdict = guiltyCount >= innocentCount ? 'guilty' : 'innocent';

  const verdictText = await generateVerdictScript({
    defendantName: st.defendantName,
    charge: st.charge,
    guiltyCount,
    innocentCount,
    verdict,
    caseNo: st.caseNo || session.id,
  });

  const updated = sessionHub.applyAction(
    session.id,
    'close_verdict',
    { verdict, verdictText },
    'Hakim Neara',
    'NEARA-JUDGE'
  );

  const cardBuffer = await renderCourtCard({ mode: 'verdict', state: updated.state });

  let audio = null;
  if (hasGeminiKey()) {
    try {
      const wav = await synthesizeStyledVoice(verdictText, {
        voice: 'Charon',
        style: 'Hakim pengadilan Indonesia yang tegas, berwibawa, dramatis, sedikit jenaka di akhir kalimat',
      });
      try {
        const ogg = await wavBufferToOpus(wav.buffer);
        audio = { buffer: ogg, mimeType: 'audio/ogg; codecs=opus', fileName: 'vonis-hakim.ogg', ptt: true };
      } catch {
        const mp3 = await wavBufferToMp3(wav.buffer, '96k');
        audio = { buffer: mp3, mimeType: 'audio/mpeg', fileName: 'vonis-hakim.mp3', ptt: false };
      }
    } catch {
      audio = null;
    }
  }

  return { session: updated, verdict, verdictText, guiltyCount, innocentCount, cardBuffer, audio };
}

async function resizeAvatarDataUriSmall(dataUri) {
  if (!dataUri || typeof dataUri !== 'string' || !dataUri.startsWith('data:image/')) return '';
  try {
    const b64 = dataUri.split(',')[1];
    if (!b64) return '';
    const buf = await sharp(Buffer.from(b64, 'base64'))
      .resize(260, 260, { fit: 'cover' })
      .jpeg({ quality: 82 })
      .toBuffer();
    return `data:image/jpeg;base64,${buf.toString('base64')}`;
  } catch {
    return '';
  }
}

module.exports = {
  name: 'sidang',
  description: 'Sidang Grup Interaktif lengkap dengan Surat Dakwaan PNG, voting juri di WA & Web Live Session, VN Hakim & Mugshot Vonis!',
  command: ['sidang', 'vonis'],
  alias: ['court', 'pengadilan', 'adili'],
  category: 'Entertainment',
  permission: 'public',
  usage: {
    sidang: '`.sidang @target <dakwaan>` atau `.sidang tutup`',
    vonis: '`.vonis bersalah` | `.vonis bebas` | `.vonis tutup`',
  },
  renderCourtCard,
  deliverVerdictForSession,
  async execute(ctx) {
    const { command, args, text, prefix, chatId, senderNumber, senderName, rawMessage, sock, isGroup } = ctx;
    const lowerText = String(text || '').trim().toLowerCase();

    // Close & deliver verdict
    if (
      (command === 'sidang' && ['tutup', 'selesai', 'vonis', 'close', 'putuskan'].includes(String(args[0] || '').toLowerCase())) ||
      (command === 'vonis' && ['tutup', 'selesai', 'close', 'ketok', 'putuskan'].includes(String(args[0] || '').toLowerCase()))
    ) {
      const targetId = args[1] && /^NRA-/i.test(args[1]) ? args[1].toUpperCase() : null;
      const active = targetId ? sessionHub.getSession(targetId) : getLatestOpenSidangForChat(chatId);
      if (!active || active.type !== 'sidang') {
        return `Tidak ada sidang aktif di chat ini. Mulai sidang dengan \`${prefix}sidang @target <dakwaan>\`.`;
      }
      if (active.status !== 'open') {
        return `Sidang \`${active.id}\` sudah selesai dengan vonis *${active.state?.verdict === 'guilty' ? 'BERSALAH' : 'BEBAS'}*.`;
      }

      const result = await deliverVerdictForSession(active);
      const caption = section(`VONIS SIDANG · ${result.session.state.caseNo}`, [
        `Terdakwa: *${result.session.state.defendantName}*`,
        `Putusan: *${result.verdict === 'guilty' ? 'BERSALAH' : 'BEBAS MURNI'}*`,
        `Suara Juri: Bersalah *${result.guiltyCount}* vs Bebas *${result.innocentCount}*`,
        '',
        `_"${result.verdictText}"_`,
        result.audio ? '' : '\n_Catatan: VN Hakim membutuhkan GEMINI_API_KEY aktif._',
      ]);

      return {
        text: caption,
        media: {
          type: 'image',
          buffer: result.cardBuffer,
          mimeType: 'image/png',
          fileName: `vonis-${result.session.id}.png`,
          caption,
        },
        ...(result.audio
          ? {
              extraMedia: [
                {
                  type: 'audio',
                  ...result.audio,
                },
              ],
            }
          : {}),
      };
    }

    // Cast jury vote from WhatsApp
    if (command === 'vonis') {
      const active = getLatestOpenSidangForChat(chatId);
      if (!active) {
        return `Belum ada sidang terbuka di chat ini. Mulai dulu pakai \`${prefix}sidang @target <dakwaan>\`.`;
      }
      let choice = null;
      if (['bersalah', 'guilty', 'salah', 'hukum', 'ya'].includes(lowerText.split(/\s+/)[0])) choice = 'guilty';
      if (['bebas', 'innocent', 'tidak', 'lolos', 'aman'].includes(lowerText.split(/\s+/)[0])) choice = 'innocent';
      if (!choice) {
        return `Gunakan: \`${prefix}vonis bersalah\`, \`${prefix}vonis bebas\`, atau \`${prefix}vonis tutup\`.`;
      }
      const updated = sessionHub.applyAction(active.id, 'vote', { choice }, senderName, senderNumber || senderName);
      const votesArr = Object.values(updated.state.votes || {});
      const guilty = votesArr.filter((v) => v?.choice === 'guilty').length;
      const innocent = votesArr.filter((v) => v?.choice === 'innocent').length;
      return `Suara juri *${senderName}* tercatat: *${choice === 'guilty' ? 'BERSALAH' : 'BEBAS'}*.\n📊 Sementara: Bersalah *${guilty}* vs Bebas *${innocent}* · Ketik \`${prefix}sidang tutup\` untuk ketok palu!`;
    }

    // Open new courtroom session: .sidang @target <kasus>
    const ctxInfo = extractContextInfo(rawMessage);
    const mentioned = Array.isArray(ctxInfo?.mentionedJid) ? ctxInfo.mentionedJid[0] : '';
    const repliedJid = ctxInfo?.participant || '';
    const targetJid = mentioned || repliedJid || '';

    let cleanCharge = String(text || '').replace(/@\d+/g, '').trim();
    let defendantName = '';
    if (targetJid) {
      defendantName = targetJid.split('@')[0];
      if (isGroup && sock && typeof sock.groupMetadata === 'function') {
        try {
          const meta = await sock.groupMetadata(chatId);
          const found = (meta?.participants || []).find(
            (p) => p.id === targetJid || p.jid === targetJid || p.lid === targetJid
          );
          if (found?.notify || found?.name) defendantName = found.notify || found.name;
        } catch {
          // ignore
        }
      }
    }

    if (!cleanCharge && !defendantName) {
      return section('Sidang Grup Interaktif', [
        `Gunakan: \`${prefix}sidang @target <dakwaan>\``,
        `Atau reply pesan seseorang: \`${prefix}sidang <dakwaan>\``,
        '',
        `Vote juri: \`${prefix}vonis bersalah\` atau \`${prefix}vonis bebas\``,
        `Tutup sidang & VN Hakim: \`${prefix}sidang tutup\``,
      ]);
    }

    if (!defendantName) {
      const parts = cleanCharge.split(/\s+/);
      defendantName = parts[0] || 'Terdakwa';
      cleanCharge = parts.slice(1).join(' ').trim() || 'Terlalu sering menghilang saat diajak nongkrong';
    } else if (!cleanCharge) {
      cleanCharge = 'Melakukan tindakan mencurigakan yang meresahkan warga grup';
    }

    const rawAvatar = await resolveMockupAvatarDataUri({
      rawMessage,
      sock,
      allowQuotedImageAsAvatar: true,
    });
    const defendantAvatar = await resizeAvatarDataUriSmall(rawAvatar);

    const caseNo = `NR-${Math.floor(1000 + Math.random() * 9000)}/PN-GRUP`;
    const session = sessionHub.createSession({
      type: 'sidang',
      title: `Sidang ${defendantName}`,
      chatId,
      createdBy: senderName,
      creatorNumber: senderNumber,
      initialStateOptions: {
        caseNo,
        defendantName,
        defendantJid: targetJid,
        defendantAvatar,
        charge: cleanCharge,
        prosecutor: senderName,
        lawyer: 'Netizen Grup',
      },
    });

    const sessionUrl = `${resolvePublicBaseUrl()}/?session=${session.id}`;
    const docketBuffer = await renderCourtCard({ mode: 'docket', state: session.state, sessionUrl });
    const caption = section(`SIDANG DIBUKA · ${caseNo}`, [
      `Terdakwa: *${defendantName}*`,
      `Dakwaan: _${cleanCharge}_`,
      `Jaksa: *${senderName}*`,
      '',
      `Vote lewat WA:`,
      `• \`${prefix}vonis bersalah\``,
      `• \`${prefix}vonis bebas\``,
      `• \`${prefix}sidang tutup\` (VN Hakim + Surat Vonis)`,
      '',
      `Atau sidang live di web: ${sessionUrl}`,
    ]);

    return {
      text: caption,
      media: {
        type: 'image',
        buffer: docketBuffer,
        mimeType: 'image/png',
        fileName: `dakwaan-${session.id}.png`,
        caption,
      },
    };
  },
};
