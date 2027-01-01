'use strict';

/**
 * High-craft PNG event & profile card generator powered by Sharp + layered SVG.
 * Features a circular user profile picture (PP) wrapped in a multi-layered
 * glowing aura determined by the user's role / jabatan:
 *   - Admin      -> Emas (Gold)         · rumahsakit Y2K halftone zine poster (ref 064404)
 *   - Owner      -> Ungu (Purple)       · Sal Priadi "Foto Kita Blur" dual photostrip (ref 063938)
 *   - User biasa -> Platinum (Silver)   · Hindia monochrome photobooth doves (ref 063758)
 *   - Premium    -> Biru (Blue)         · Alkateri "kontemplasi" stepped paper sea collage (ref 063502)
 *   - Bot        -> Gradient Merah Ungu · Midnight studio prism showcase
 *
 * When a user has no profile picture (PP botak), a cute waving stickman avatar
 * is rendered inside the glowing circular frame instead of plain initials.
 */

const sharp = require('sharp');
const { injectAppleEmojisInSvg } = require('./appleEmoji');

const RECENT_EVENT_KEYS = new Map();
const DEDUP_WINDOW_MS = 12_000;

function markGroupEventSent(groupId, targetDigits, action) {
  const key = `${groupId}:${targetDigits}:${action}`;
  RECENT_EVENT_KEYS.set(key, Date.now());
  if (RECENT_EVENT_KEYS.size > 200) {
    const cutoff = Date.now() - DEDUP_WINDOW_MS;
    for (const [k, ts] of RECENT_EVENT_KEYS.entries()) {
      if (ts < cutoff) RECENT_EVENT_KEYS.delete(k);
    }
  }
}

function wasGroupEventRecentlySent(groupId, targetDigits, action) {
  const key = `${groupId}:${targetDigits}:${action}`;
  const ts = RECENT_EVENT_KEYS.get(key);
  if (!ts) return false;
  if (Date.now() - ts > DEDUP_WINDOW_MS) {
    RECENT_EVENT_KEYS.delete(key);
    return false;
  }
  return true;
}

function escapeXml(str) {
  return String(str || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncateText(str, maxLen = 28) {
  const s = String(str || '').trim();
  if (s.length <= maxLen) return s;
  return s.slice(0, maxLen - 1) + '…';
}

function getInitials(name) {
  const clean = String(name || 'NB').replace(/[^a-zA-Z0-9\s]/g, '').trim();
  if (!clean) return 'NB';
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

/**
 * Role-based glowing aura definitions for the circular avatar frame.
 */
const AURA_THEMES = {
  admin: {
    key: 'admin',
    label: 'ADMIN',
    ringStart: '#FFF6B8',
    ringMid: '#FBBF24',
    ringEnd: '#B45309',
    glowOuter: '#F59E0B',
    glowInner: '#FEF08A',
    glowSecondary: '#D97706',
    specular: '#FFFBEB',
    accent: '#D97706',
    accentDark: '#78350F',
    bgStart: '#E8F726',
    bgEnd: '#C8E219',
    pillBg: '#2A0C4E',
    stickmanBgStart: '#230B3E',
    stickmanBgEnd: '#120521',
    stickmanStroke: '#FEF08A',
    stickmanBlush: '#F472B6',
    gradientAura: false,
  },
  owner: {
    key: 'owner',
    label: 'OWNER',
    ringStart: '#F3E8FF',
    ringMid: '#A855F7',
    ringEnd: '#6D28D9',
    glowOuter: '#9333EA',
    glowInner: '#D8B4FE',
    glowSecondary: '#581C87',
    specular: '#FAF5FF',
    accent: '#9333EA',
    accentDark: '#4C1D95',
    bgStart: '#141517',
    bgEnd: '#F6F4EE',
    pillBg: '#2E1065',
    stickmanBgStart: '#23103D',
    stickmanBgEnd: '#0E061B',
    stickmanStroke: '#F3E8FF',
    stickmanBlush: '#E879F9',
    gradientAura: false,
  },
  user: {
    key: 'user',
    label: 'MEMBER',
    ringStart: '#FFFFFF',
    ringMid: '#E2E8F0',
    ringEnd: '#94A3B8',
    glowOuter: '#E2E8F0',
    glowInner: '#FFFFFF',
    glowSecondary: '#64748B',
    specular: '#FFFFFF',
    accent: '#334155',
    accentDark: '#0F172A',
    bgStart: '#2B2E35',
    bgEnd: '#666B75',
    pillBg: '#1F2329',
    stickmanBgStart: '#2C313A',
    stickmanBgEnd: '#14171C',
    stickmanStroke: '#F8FAFC',
    stickmanBlush: '#CBD5E1',
    gradientAura: false,
  },
  premium: {
    key: 'premium',
    label: 'PREMIUM',
    ringStart: '#E0F2FE',
    ringMid: '#38BDF8',
    ringEnd: '#1D4ED8',
    glowOuter: '#0EA5E9',
    glowInner: '#7DD3FC',
    glowSecondary: '#1D4ED8',
    specular: '#F0F9FF',
    accent: '#0284C7',
    accentDark: '#0C4A6E',
    bgStart: '#2AC1E8',
    bgEnd: '#084752',
    pillBg: '#0C4A6E',
    stickmanBgStart: '#0E3552',
    stickmanBgEnd: '#071B2C',
    stickmanStroke: '#E0F2FE',
    stickmanBlush: '#38BDF8',
    gradientAura: false,
  },
  bot: {
    key: 'bot',
    label: 'BOT',
    ringStart: '#FF2E63',
    ringMid: '#D946EF',
    ringEnd: '#7C3AED',
    glowOuter: '#EF4444',
    glowInner: '#F43F5E',
    glowSecondary: '#9333EA',
    specular: '#FCE7F3',
    accent: '#E879F9',
    accentDark: '#4C1D95',
    bgStart: '#14091D',
    bgEnd: '#0B1020',
    pillBg: '#271235',
    stickmanBgStart: '#240E2F',
    stickmanBgEnd: '#0D0C1D',
    stickmanStroke: '#FCE7F3',
    stickmanBlush: '#FF5C8A',
    gradientAura: true,
  },
};

/**
 * Resolve canonical aura role key ('admin' | 'owner' | 'user' | 'premium' | 'bot')
 */
function resolveAuraRole(input = {}) {
  if (typeof input === 'string') {
    return resolveAuraRole({ roleKey: input });
  }
  const { roleKey, auraRole, type, isBot, isMainOwner, isOwner, isAdmin, isPremium, role } = input;
  if (isBot) return 'bot';

  const candidates = [auraRole, roleKey].filter(Boolean).map((v) => String(v).toLowerCase().trim());
  for (const key of candidates) {
    if (key === 'bot' || key === 'neara' || key === 'assistant') return 'bot';
    if (
      key === 'mainowner' ||
      key === 'main_owner' ||
      key === 'owner' ||
      key === 'additional_owner' ||
      key === 'co-owner' ||
      key === 'coowner' ||
      key === 'creator' ||
      key === 'dev'
    ) {
      return 'owner';
    }
    if (key === 'admin' || key === 'group_admin' || key === 'superadmin' || key === 'administrator') {
      return 'admin';
    }
    if (key === 'premium' || key === 'vip' || key === 'pro') {
      return 'premium';
    }
    if (key === 'user' || key === 'member' || key === 'regular' || key === 'public' || key === 'platinum') {
      return 'user';
    }
  }

  if (isMainOwner || isOwner) return 'owner';
  if (isAdmin) return 'admin';
  if (isPremium) return 'premium';

  const eventType = String(type || '').toLowerCase();
  if (eventType === 'bot') return 'bot';
  if (eventType === 'addowner') return 'owner';
  if (eventType === 'promote') return 'admin';

  const roleText = String(role || '').toLowerCase();
  if (roleText.includes('bot')) return 'bot';
  if (roleText.includes('owner') || roleText.includes('pemilik')) return 'owner';
  if (roleText.includes('admin')) return 'admin';
  if (roleText.includes('premium') || roleText.includes('vip')) return 'premium';

  return 'user';
}

function getAuraTheme(roleInput) {
  const key = resolveAuraRole(roleInput);
  return AURA_THEMES[key] || AURA_THEMES.user;
}

const EVENT_BADGES = {
  welcome: {
    badge: 'SELAMAT DATANG',
    defaultHeadline: (user) => `Selamat Datang, ${user}!`,
    defaultSub: (ctx) =>
      ctx.groupName
        ? `di ${ctx.groupName}${ctx.memberCount ? ` · Member ke-${ctx.memberCount}` : ''}`
        : 'Semoga betah dan ikuti aturan grup.',
  },
  goodbye: {
    badge: 'SELAMAT TINGGAL',
    defaultHeadline: (user) => `Selamat Tinggal, ${user}`,
    defaultSub: (ctx) =>
      ctx.groupName
        ? `keluar dari ${ctx.groupName} · Sampai jumpa lagi!`
        : 'Terima kasih sudah menjadi bagian dari kami.',
  },
  promote: {
    badge: 'ADMIN BARU',
    defaultHeadline: (user) => `Selamat, ${user}!`,
    defaultSub: (ctx) =>
      ctx.groupName
        ? `Resmi menjadi Admin di ${ctx.groupName}`
        : 'Resmi diangkat menjadi Admin grup.',
  },
  demote: {
    badge: 'GOOD LUCK',
    defaultHeadline: (user) => `Good Luck, ${user}`,
    defaultSub: (ctx) =>
      ctx.groupName
        ? `Tidak lagi menjadi Admin di ${ctx.groupName}`
        : 'Terima kasih atas kontribusimu sebagai Admin.',
  },
  kick: {
    badge: 'DIKELUARKAN',
    defaultHeadline: (user) => `${user} Dikeluarkan`,
    defaultSub: (ctx) =>
      ctx.groupName
        ? `dari ${ctx.groupName} oleh Admin grup`
        : 'Telah dikeluarkan dari grup.',
  },
  addowner: {
    badge: 'OWNER BARU',
    defaultHeadline: (user) => `Welcome Owner, ${user}!`,
    defaultSub: (ctx) =>
      ctx.role ? `Resmi terdaftar sebagai ${ctx.role}` : 'Resmi ditambahkan ke daftar Owner Neara Bot.',
  },
  delowner: {
    badge: 'OWNER DILEPAS',
    defaultHeadline: (user) => `Good Luck, ${user}`,
    defaultSub: () => 'Status Owner tambahan telah dicabut.',
  },
  bot: {
    badge: 'NEARA BOT',
    defaultHeadline: (user) => `${user}`,
    defaultSub: () => 'Asisten WhatsApp resmi · Dekat Meski Jauh',
  },
};

const VALID_EVENT_TYPES = Object.keys(EVENT_BADGES);

/**
 * Safely resolve a WhatsApp user's profile picture URL.
 */
async function fetchUserAvatarUrl(sock, targetJid, fallbackDigits = '') {
  if (!sock || typeof sock.profilePictureUrl !== 'function') return null;
  const candidates = [];
  if (targetJid) candidates.push(targetJid);
  const digits = String(fallbackDigits || '').replace(/[^0-9]/g, '');
  if (digits && !candidates.includes(`${digits}@s.whatsapp.net`)) {
    candidates.push(`${digits}@s.whatsapp.net`);
  }
  for (const jid of candidates) {
    try {
      const url = await sock.profilePictureUrl(jid, 'image');
      if (url && typeof url === 'string' && /^https?:\/\//i.test(url)) return url;
    } catch {
      // User hides PP or JID unavailable — falls back to waving stickman
    }
  }
  return null;
}

/**
 * Normalize an avatar source (URL string, data:image URL, or Buffer)
 * into a 240x240 PNG base64 data URL ready for SVG embedding.
 */
async function resolveAvatarDataUrl({ avatarUrl, avatarBuffer } = {}) {
  try {
    let rawBuf = null;

    if (Buffer.isBuffer(avatarBuffer) && avatarBuffer.length > 0 && avatarBuffer.length <= 5 * 1024 * 1024) {
      rawBuf = avatarBuffer;
    } else if (typeof avatarUrl === 'string' && /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(avatarUrl)) {
      const b64 = avatarUrl.slice(avatarUrl.indexOf(',') + 1);
      const decoded = Buffer.from(b64, 'base64');
      if (decoded.length > 0 && decoded.length <= 5 * 1024 * 1024) rawBuf = decoded;
    } else if (typeof avatarUrl === 'string' && /^https?:\/\//i.test(avatarUrl)) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        const res = await fetch(avatarUrl, {
          signal: controller.signal,
          headers: {
            Accept: 'image/webp,image/png,image/jpeg,image/*;q=0.8',
            'User-Agent': 'Mozilla/5.0 NearaBot/1.0',
          },
        });
        if (res.ok) {
          const arr = await res.arrayBuffer();
          if (arr.byteLength > 0 && arr.byteLength <= 5 * 1024 * 1024) {
            rawBuf = Buffer.from(arr);
          }
        }
      } finally {
        clearTimeout(timer);
      }
    }

    if (!rawBuf) return null;
    // Validate buffer is a real decodable raster image before cropping
    const meta = await sharp(rawBuf).metadata();
    if (!meta || !meta.width || !meta.height) return null;

    const cropped = await sharp(rawBuf)
      .rotate()
      .resize(240, 240, { fit: 'cover', position: 'centre' })
      .png({ compressionLevel: 7 })
      .toBuffer();
    return `data:image/png;base64,${cropped.toString('base64')}`;
  } catch {
    return null;
  }
}

/**
 * Cute waving stickman avatar shown inside the glowing circle when user has no PP.
 */
function buildWavingStickmanMarkup(prefix, cx, cy, radius, aura) {
  const s = radius / 108; // scale factor relative to canonical r=108
  return `
    <g clip-path="url(#${prefix}AvatarClip)">
      <circle cx="${cx}" cy="${cy}" r="${radius}" fill="url(#${prefix}FallbackGrad)" />
      <!-- Soft inner spotlight behind stickman -->
      <circle cx="${cx}" cy="${cy - 14 * s}" r="${76 * s}" fill="${aura.ringMid}" fill-opacity="0.16" />
      <ellipse cx="${cx}" cy="${cy + 78 * s}" rx="${44 * s}" ry="${10 * s}" fill="#000000" fill-opacity="0.32" />

      <g transform="translate(${cx}, ${cy + 8 * s}) scale(${s.toFixed(4)})">
        <!-- Waving motion lines near raised hand -->
        <g stroke="${aura.ringStart}" stroke-width="3.2" stroke-linecap="round" fill="none" stroke-opacity="0.88">
          <path d="M 48 -56 Q 58 -64 62 -76" />
          <path d="M 59 -44 Q 70 -49 76 -59" stroke-opacity="0.62" />
          <path d="M -52 -64 Q -58 -72 -56 -80" stroke-opacity="0.35" />
        </g>

        <!-- Stickman body (cute slightly tilted friendly pose) -->
        <g stroke="${aura.stickmanStroke}" stroke-width="7.2" stroke-linecap="round" stroke-linejoin="round" fill="none">
          <!-- Torso -->
          <path d="M -2 -16 L -4 34" />
          <!-- Left arm relaxed on hip/down -->
          <path d="M -3 -6 Q -26 4 -34 26" />
          <!-- Right arm raised waving happily -->
          <path d="M -1 -8 Q 22 -22 39 -48" />
          <!-- Legs -->
          <path d="M -4 34 Q -18 54 -22 72" />
          <path d="M -4 34 Q 14 54 20 72" />
          <!-- Tiny sneakers/feet -->
          <path d="M -22 72 L -32 72" stroke-width="6.5" />
          <path d="M 20 72 L 30 72" stroke-width="6.5" />
        </g>

        <!-- Cute waving palm + fingers -->
        <g transform="translate(41, -50) rotate(-18)">
          <circle cx="0" cy="0" r="8.5" fill="${aura.stickmanStroke}" />
          <line x1="-5" y1="-5" x2="-9" y2="-15" stroke="${aura.stickmanStroke}" stroke-width="4" stroke-linecap="round" />
          <line x1="0" y1="-6" x2="-1" y2="-17" stroke="${aura.stickmanStroke}" stroke-width="4" stroke-linecap="round" />
          <line x1="5" y1="-5" x2="8" y2="-15" stroke="${aura.stickmanStroke}" stroke-width="4" stroke-linecap="round" />
        </g>

        <!-- Head -->
        <circle cx="-1" cy="-46" r="29" fill="${aura.stickmanBgStart}" stroke="${aura.stickmanStroke}" stroke-width="7.2" />

        <!-- Happy cute eyes -->
        <circle cx="-11" cy="-50" r="3.8" fill="${aura.stickmanStroke}" />
        <circle cx="9" cy="-50" r="3.8" fill="${aura.stickmanStroke}" />
        <circle cx="-9.8" cy="-51.4" r="1.3" fill="#FFFFFF" />
        <circle cx="10.2" cy="-51.4" r="1.3" fill="#FFFFFF" />

        <!-- Rosy cheeks -->
        <ellipse cx="-18" cy="-41" rx="5.2" ry="3.2" fill="${aura.stickmanBlush}" fill-opacity="0.72" />
        <ellipse cx="16" cy="-41" rx="5.2" ry="3.2" fill="${aura.stickmanBlush}" fill-opacity="0.72" />

        <!-- Warm cheerful smile -->
        <path d="M -9 -37 Q -1 -28 8 -37" fill="none" stroke="${aura.stickmanStroke}" stroke-width="3.6" stroke-linecap="round" />

        <!-- Tiny floating halo sparkle for role personality -->
        <path d="M -40 -26 L -38 -20 L -32 -18 L -38 -16 L -40 -10 L -42 -16 L -48 -18 L -42 -20 Z" fill="${aura.ringStart}" fill-opacity="0.85" />
      </g>
    </g>
  `;
}

/**
 * Shared SVG <defs> for role-based glowing aura ring & circular avatar clip.
 */
function buildAuraDefs(prefix, cx, cy, radius, aura) {
  return `
    <linearGradient id="${prefix}RingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${aura.ringStart}" />
      <stop offset="48%" stop-color="${aura.ringMid}" />
      <stop offset="100%" stop-color="${aura.ringEnd}" />
    </linearGradient>
    <linearGradient id="${prefix}HaloGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${aura.glowOuter}" stop-opacity="0.88" />
      <stop offset="50%" stop-color="${aura.ringMid}" stop-opacity="0.68" />
      <stop offset="100%" stop-color="${aura.glowSecondary}" stop-opacity="0.88" />
    </linearGradient>
    <radialGradient id="${prefix}AuraRadial" cx="50%" cy="50%" r="50%">
      <stop offset="48%" stop-color="${aura.glowInner}" stop-opacity="0.72" />
      <stop offset="72%" stop-color="${aura.glowOuter}" stop-opacity="0.36" />
      <stop offset="100%" stop-color="${aura.glowSecondary}" stop-opacity="0" />
    </radialGradient>
    ${
      aura.gradientAura
        ? `
    <linearGradient id="${prefix}AuraBotLinear" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FF2E63" stop-opacity="0.92" />
      <stop offset="50%" stop-color="#D946EF" stop-opacity="0.78" />
      <stop offset="100%" stop-color="#7C3AED" stop-opacity="0.95" />
    </linearGradient>
    <radialGradient id="${prefix}AuraRedLobe" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#FF2E63" stop-opacity="0.74" />
      <stop offset="58%" stop-color="#EF4444" stop-opacity="0.32" />
      <stop offset="100%" stop-color="#EF4444" stop-opacity="0" />
    </radialGradient>
    <radialGradient id="${prefix}AuraPurpleLobe" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#A855F7" stop-opacity="0.78" />
      <stop offset="58%" stop-color="#7C3AED" stop-opacity="0.34" />
      <stop offset="100%" stop-color="#7C3AED" stop-opacity="0" />
    </radialGradient>
    `
        : ''
    }
    <radialGradient id="${prefix}FallbackGrad" cx="35%" cy="28%" r="76%">
      <stop offset="0%" stop-color="${aura.stickmanBgStart}" />
      <stop offset="100%" stop-color="${aura.stickmanBgEnd}" />
    </radialGradient>
    <filter id="${prefix}BlurWide" x="-65%" y="-65%" width="230%" height="230%">
      <feGaussianBlur stdDeviation="20" />
    </filter>
    <filter id="${prefix}BlurSoft" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="7.5" />
    </filter>
    <clipPath id="${prefix}AvatarClip">
      <circle cx="${cx}" cy="${cy}" r="${radius}" />
    </clipPath>
  `;
}

/**
 * Layered glowing aura circle with user PP (or waving stickman fallback when PP is empty).
 */
function buildAuraAvatarMarkup(prefix, cx, cy, radius, aura, avatarDataUrl) {
  const innerSize = radius * 2;
  const imgX = cx - radius;
  const imgY = cy - radius;
  const outerHaloR = Math.round(radius * 1.56);
  const wideRingR = Math.round(radius * 1.18);
  const softRingR = Math.round(radius * 1.14);
  const crispRingR = Math.round(radius * 1.11);
  const backingR = Math.round(radius * 1.05);

  const avatarFill = avatarDataUrl
    ? `<image href="${avatarDataUrl}" xlink:href="${avatarDataUrl}" x="${imgX}" y="${imgY}" width="${innerSize}" height="${innerSize}" clip-path="url(#${prefix}AvatarClip)" preserveAspectRatio="xMidYMid slice" />`
    : buildWavingStickmanMarkup(prefix, cx, cy, radius, aura);

  const dualGradientLobes = aura.gradientAura
    ? `
      <circle cx="${cx - Math.round(radius * 0.28)}" cy="${cy - Math.round(radius * 0.26)}" r="${outerHaloR}" fill="url(#${prefix}AuraRedLobe)" />
      <circle cx="${cx + Math.round(radius * 0.30)}" cy="${cy + Math.round(radius * 0.26)}" r="${outerHaloR}" fill="url(#${prefix}AuraPurpleLobe)" />
      <circle cx="${cx}" cy="${cy}" r="${wideRingR}" fill="none" stroke="url(#${prefix}AuraBotLinear)" stroke-width="30" stroke-opacity="0.72" filter="url(#${prefix}BlurWide)" />
    `
    : '';

  return `
    <circle cx="${cx}" cy="${cy}" r="${outerHaloR}" fill="url(#${prefix}AuraRadial)" />
    ${dualGradientLobes}
    <circle cx="${cx}" cy="${cy}" r="${wideRingR}" fill="none" stroke="url(#${prefix}HaloGrad)" stroke-width="24" stroke-opacity="0.78" filter="url(#${prefix}BlurWide)" />
    <circle cx="${cx}" cy="${cy}" r="${softRingR}" fill="none" stroke="url(#${prefix}RingGrad)" stroke-width="11" stroke-opacity="0.94" filter="url(#${prefix}BlurSoft)" />
    <circle cx="${cx}" cy="${cy}" r="${crispRingR}" fill="none" stroke="url(#${prefix}RingGrad)" stroke-width="6.5" />
    <circle cx="${cx}" cy="${cy}" r="${backingR}" fill="#090D12" />
    ${avatarFill}
    <circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="${aura.specular}" stroke-opacity="0.42" stroke-width="2" />
    <circle cx="${cx}" cy="${cy}" r="${wideRingR + 2}" fill="none" stroke="${aura.ringStart}" stroke-opacity="0.28" stroke-width="1.2" />
  `;
}

/**
 * Hand-drawn multi-loop scribbled oval border matching the Sal Priadi "Foto Kita Blur" (063938) photostrip.
 */
function buildScribbledOvalSvg(cx, cy, rx, ry, strokeColor = '#F5F5F4', seedOffset = 0) {
  const loops = [
    { rot: -4.2, sx: 1.0, sy: 1.0, sw: 2.2, op: 0.94, dx: 0, dy: 0 },
    { rot: 3.1, sx: 1.035, sy: 0.98, sw: 1.6, op: 0.82, dx: 1.5, dy: -1.5 },
    { rot: -1.8, sx: 0.975, sy: 1.03, sw: 1.4, op: 0.78, dx: -1.5, dy: 1 },
    { rot: 5.8, sx: 1.015, sy: 1.018, sw: 1.05, op: 0.6, dx: 0.5, dy: 2 },
  ];

  const makePath = (idx) => {
    const s = idx + seedOffset;
    const wob = (a, f) => Math.sin(s * 2.13 + a * f) * (Math.min(rx, ry) * 0.042);
    const pts = [];
    const steps = 16;
    for (let i = 0; i < steps; i++) {
      const ang = (i / steps) * Math.PI * 2;
      const rModX = rx + wob(ang, 3) + Math.cos(ang * 2 + s) * (rx * 0.025);
      const rModY = ry + wob(ang + 1.1, 4) + Math.sin(ang * 3 + s) * (ry * 0.025);
      pts.push([Math.cos(ang) * rModX, Math.sin(ang) * rModY]);
    }
    let d = '';
    for (let i = 0; i < steps; i++) {
      const p0 = pts[i];
      const p1 = pts[(i + 1) % steps];
      const mx = (p0[0] + p1[0]) / 2;
      const my = (p0[1] + p1[1]) / 2;
      if (i === 0) {
        const pLast = pts[steps - 1];
        d += `M ${((pLast[0] + p0[0]) / 2).toFixed(1)} ${((pLast[1] + p0[1]) / 2).toFixed(1)} `;
      }
      d += `Q ${p0[0].toFixed(1)} ${p0[1].toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)} `;
    }
    return d + 'Z';
  };

  return `<g transform="translate(${cx}, ${cy})">
    ${loops
      .map(
        (l, idx) =>
          `<path d="${makePath(idx)}" transform="translate(${l.dx}, ${l.dy}) rotate(${l.rot}) scale(${l.sx}, ${l.sy})" fill="none" stroke="${strokeColor}" stroke-width="${l.sw}" stroke-opacity="${l.op}" stroke-linecap="round" stroke-linejoin="round" />`
      )
      .join('\n    ')}
  </g>`;
}

/**
 * Reusable background theme artwork tailored to the user's 4 reference screenshots:
 *   - premium (ref 063502): Alkateri "kontemplasi" — cyan sky + sparkling teal ocean + stepped creased paper collage + cyan micro-slits
 *   - owner   (ref 063938): Sal Priadi "Foto Kita Blur" — dual matte black & warm cream photostrips + scribbled ovals + poetic captions
 *   - user    (ref 063758): Hindia — monochrome charcoal-silver photobooth strips + flying dove silhouettes
 *   - admin   (ref 064404): rumahsakit — electric acid-chartreuse halftone + violet duotone + lens flare + pixel art + CD
 *   - bot                 : Midnight red-magenta-purple neon studio prism showcase
 */
function buildThemeBackgroundDefs(roleKey, width, height) {
  if (roleKey === 'premium') {
    return `
      <linearGradient id="alkSkyGrad" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#22BEE8" />
        <stop offset="48%" stop-color="#35CBF0" />
        <stop offset="52%" stop-color="#44D1F3" />
        <stop offset="52.6%" stop-color="#0E7382" />
        <stop offset="68%" stop-color="#0A5A66" />
        <stop offset="100%" stop-color="#063942" />
      </linearGradient>
      <linearGradient id="alkPaperGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#F4F3EF" />
        <stop offset="38%" stop-color="#EEEDE8" />
        <stop offset="65%" stop-color="#F6F5F1" />
        <stop offset="100%" stop-color="#ECEAE4" />
      </linearGradient>
      <linearGradient id="alkCreaseV" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#C8C6BE" stop-opacity="0" />
        <stop offset="46%" stop-color="#B9B6AC" stop-opacity="0.34" />
        <stop offset="50%" stop-color="#FFFFFF" stop-opacity="0.72" />
        <stop offset="56%" stop-color="#CBC8C0" stop-opacity="0.24" />
        <stop offset="100%" stop-color="#C8C6BE" stop-opacity="0" />
      </linearGradient>
      <linearGradient id="alkCreaseH" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#C8C6BE" stop-opacity="0" />
        <stop offset="45%" stop-color="#B5B2A8" stop-opacity="0.32" />
        <stop offset="50%" stop-color="#FFFFFF" stop-opacity="0.76" />
        <stop offset="58%" stop-color="#CFCBC3" stop-opacity="0.22" />
        <stop offset="100%" stop-color="#C8C6BE" stop-opacity="0" />
      </linearGradient>
      <linearGradient id="alkSeaShimmer" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#7EE8FA" stop-opacity="0.06" />
        <stop offset="50%" stop-color="#E0F7FA" stop-opacity="0.38" />
        <stop offset="100%" stop-color="#2DD4BF" stop-opacity="0.08" />
      </linearGradient>
      <radialGradient id="alkWrinkle1" cx="28%" cy="32%" r="36%">
        <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.55" />
        <stop offset="70%" stop-color="#D6D3C9" stop-opacity="0.14" />
        <stop offset="100%" stop-color="#D6D3C9" stop-opacity="0" />
      </radialGradient>
      <radialGradient id="alkWrinkle2" cx="72%" cy="68%" r="42%">
        <stop offset="0%" stop-color="#DFDCD3" stop-opacity="0.32" />
        <stop offset="100%" stop-color="#F1EFEA" stop-opacity="0" />
      </radialGradient>
      <filter id="alkPaperShadow" x="-10%" y="-10%" width="122%" height="125%">
        <feDropShadow dx="0" dy="6" stdDeviation="10" flood-color="#052C33" flood-opacity="0.2" />
      </filter>
      <filter id="alkGrain" x="0%" y="0%" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency="0.78" numOctaves="2" seed="17" result="noise" />
        <feColorMatrix type="saturate" values="0" in="noise" result="gray" />
        <feComponentTransfer in="gray">
          <feFuncA type="linear" slope="0.065" />
        </feComponentTransfer>
      </filter>
      <filter id="alkBokehBlur" x="-40%" y="-40%" width="180%" height="180%">
        <feGaussianBlur stdDeviation="1.4" />
      </filter>
    `;
  }

  if (roleKey === 'owner') {
    return `
      <linearGradient id="salOuterBg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#2B1F36" />
        <stop offset="50%" stop-color="#1E1826" />
        <stop offset="100%" stop-color="#35263B" />
      </linearGradient>
      <radialGradient id="salPurpleGlow" cx="22%" cy="46%" r="55%">
        <stop offset="0%" stop-color="#A855F7" stop-opacity="0.34" />
        <stop offset="100%" stop-color="#A855F7" stop-opacity="0" />
      </radialGradient>
      <linearGradient id="salBlackStrip" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#191A1D" />
        <stop offset="52%" stop-color="#121316" />
        <stop offset="100%" stop-color="#1D1E22" />
      </linearGradient>
      <linearGradient id="salCreamStrip" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#F9F7F2" />
        <stop offset="52%" stop-color="#F3F0E8" />
        <stop offset="100%" stop-color="#EFEBE2" />
      </linearGradient>
      <filter id="salStripShadow" x="-8%" y="-8%" width="118%" height="122%">
        <feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#000000" flood-opacity="0.42" />
      </filter>
      <filter id="salPaperGrain" x="0%" y="0%" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="9" result="n" />
        <feColorMatrix type="saturate" values="0" in="n" result="g" />
        <feComponentTransfer in="g">
          <feFuncA type="linear" slope="0.045" />
        </feComponentTransfer>
      </filter>
    `;
  }

  if (roleKey === 'bot') {
    return `
      <linearGradient id="botBgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#16081E" />
        <stop offset="48%" stop-color="#0F0B22" />
        <stop offset="100%" stop-color="#1C0C2E" />
      </linearGradient>
      <radialGradient id="botRedGlow" cx="14%" cy="22%" r="48%">
        <stop offset="0%" stop-color="#FF2E63" stop-opacity="0.42" />
        <stop offset="100%" stop-color="#FF2E63" stop-opacity="0" />
      </radialGradient>
      <radialGradient id="botVioletGlow" cx="88%" cy="80%" r="50%">
        <stop offset="0%" stop-color="#7C3AED" stop-opacity="0.44" />
        <stop offset="100%" stop-color="#7C3AED" stop-opacity="0" />
      </radialGradient>
      <pattern id="botGrid" width="36" height="36" patternUnits="userSpaceOnUse">
        <path d="M 36 0 L 0 0 0 36" fill="none" stroke="#FFFFFF" stroke-opacity="0.04" stroke-width="1" />
      </pattern>
      <linearGradient id="botPrismLine" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#FF2E63" />
        <stop offset="50%" stop-color="#D946EF" />
        <stop offset="100%" stop-color="#7C3AED" />
      </linearGradient>
    `;
  }

  if (roleKey === 'user') {
    return `
      <linearGradient id="userOuterGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#1A1D24" />
        <stop offset="50%" stop-color="#2F333B" />
        <stop offset="100%" stop-color="#4D525C" />
      </linearGradient>
      <radialGradient id="userSpotlight" cx="84%" cy="16%" r="58%">
        <stop offset="0%" stop-color="#F1F5F9" stop-opacity="0.62" />
        <stop offset="52%" stop-color="#CBD5E1" stop-opacity="0.18" />
        <stop offset="100%" stop-color="#0F172A" stop-opacity="0" />
      </radialGradient>
      <linearGradient id="stripGradL" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#2A2D33" />
        <stop offset="55%" stop-color="#585D66" />
        <stop offset="100%" stop-color="#353840" />
      </linearGradient>
      <linearGradient id="stripGradR" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#9CA3AF" />
        <stop offset="45%" stop-color="#D7D9DF" />
        <stop offset="100%" stop-color="#6B7280" />
      </linearGradient>
      <linearGradient id="doveFillDark" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#F8FAFC" />
        <stop offset="65%" stop-color="#64748B" />
        <stop offset="100%" stop-color="#1E293B" />
      </linearGradient>
      <filter id="boothShadow" x="-10%" y="-10%" width="120%" height="125%">
        <feDropShadow dx="0" dy="10" stdDeviation="16" flood-color="#000000" flood-opacity="0.48" />
      </filter>
    `;
  }

  // admin (rumahsakit Y2K halftone ref 064404)
  return `
    <linearGradient id="adminBaseGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#F2FF3A" />
      <stop offset="58%" stop-color="#DCF21D" />
      <stop offset="100%" stop-color="#B9D914" />
    </linearGradient>
    <linearGradient id="adminVioletGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#2D0C53" />
      <stop offset="55%" stop-color="#5A1382" />
      <stop offset="100%" stop-color="#1A0630" />
    </linearGradient>
    <linearGradient id="adminChromePill" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" />
      <stop offset="46%" stop-color="#CBD5E1" />
      <stop offset="54%" stop-color="#64748B" />
      <stop offset="100%" stop-color="#F8FAFC" />
    </linearGradient>
    <pattern id="adminHalftone" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(24)">
      <circle cx="3" cy="3" r="2.2" fill="#8C9F0A" fill-opacity="0.34" />
    </pattern>
    <pattern id="adminHalftoneFine" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(24)">
      <circle cx="2.2" cy="2.2" r="1.4" fill="#FF3BA7" fill-opacity="0.28" />
    </pattern>
    <filter id="flareBlur" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="5" />
    </filter>
    <rect x="0" y="0" width="${width}" height="${height}" fill="none" />
  `;
}

function buildDoveSvg(x, y, scale, rotate, flipX = false) {
  const sx = flipX ? -scale : scale;
  return `
    <g transform="translate(${x}, ${y}) rotate(${rotate}) scale(${sx}, ${scale})">
      <path d="M 0 0 C -8 -22 -24 -44 -48 -54 C -36 -30 -32 -14 -24 2 C -38 -6 -52 -6 -66 -1 C -46 10 -24 14 -6 12 C 4 22 18 28 36 28 C 22 18 14 10 10 2 C 24 -4 38 -14 48 -28 C 28 -22 14 -14 0 0 Z" fill="url(#doveFillDark)" fill-opacity="0.92" />
      <path d="M -8 -6 C -16 -24 -28 -38 -42 -47" fill="none" stroke="#FFFFFF" stroke-opacity="0.55" stroke-width="1.4" />
      <path d="M -12 -2 C -22 -18 -34 -30 -44 -37" fill="none" stroke="#FFFFFF" stroke-opacity="0.4" stroke-width="1.1" />
      <path d="M -16 3 C -26 -10 -36 -20 -44 -25" fill="none" stroke="#FFFFFF" stroke-opacity="0.3" stroke-width="1" />
    </g>
  `;
}

function buildAlkateriSeaLayer(width, height, horizonRatio = 0.525) {
  const horizonY = Math.round(height * horizonRatio);
  const seaH = height - horizonY;
  const waves = [];
  for (let i = 0; i < 16; i++) {
    const wy = Math.round(horizonY + 6 + i * (seaH / 16));
    const wx = (i * 131 + 23) % (width - 80);
    const wl = 58 + (i % 4) * 44;
    waves.push(
      `<rect x="${wx}" y="${wy}" width="${wl}" height="${2 + (i % 2) * 1.4}" rx="1.5" fill="url(#alkSeaShimmer)" />`
    );
    waves.push(
      `<rect x="${(wx + 420) % (width - 90)}" y="${wy + 3}" width="${Math.round(wl * 0.72)}" height="1.8" rx="1" fill="#042D36" fill-opacity="0.42" />`
    );
  }
  const bokeh = [];
  for (let i = 0; i < 95; i++) {
    const bx = (i * 89 + 13) % width;
    const by = Math.round(horizonY + 6 + ((i * 47 + 7) % Math.max(20, seaH - 12)));
    const br = 1.1 + (i % 5) * 0.95;
    const op = 0.18 + ((i * 23) % 68) / 100;
    bokeh.push(
      `<circle cx="${bx}" cy="${by}" r="${br.toFixed(1)}" fill="${i % 6 === 0 ? '#99F6E4' : '#FFFFFF'}" fill-opacity="${op.toFixed(2)}" />`
    );
  }
  return `
    <rect width="${width}" height="${height}" fill="url(#alkSkyGrad)" />
    <rect x="0" y="${horizonY - 1}" width="${width}" height="3" fill="#B2F5EA" fill-opacity="0.34" />
    ${waves.join('')}
    <g filter="url(#alkBokehBlur)">${bokeh.slice(0, 36).join('')}</g>
    ${bokeh.slice(36).join('')}
    <!-- Sea foam drifting along very bottom edge matching 063502 -->
    <ellipse cx="${Math.round(width * 0.16)}" cy="${height - 2}" rx="${Math.round(width * 0.24)}" ry="26" fill="#E0F7FA" fill-opacity="0.54" />
    <ellipse cx="${Math.round(width * 0.56)}" cy="${height + 4}" rx="${Math.round(width * 0.28)}" ry="22" fill="#B2F5EA" fill-opacity="0.36" />
    <ellipse cx="${Math.round(width * 0.88)}" cy="${height}" rx="${Math.round(width * 0.22)}" ry="28" fill="#CFFAFE" fill-opacity="0.46" />
  `;
}

/**
 * Render background artwork for each role theme.
 */
function buildThemeBackgroundLayers(roleKey, width, height, brandTop = 'alkateri', brandBottom = 'kontemplasi') {
  if (roleKey === 'premium') {
    // Ref 063502: Faithful Alkateri "kontemplasi" stepped white creased-paper collage over sky/ocean
    const leftBlockW = 112;
    const leftBlockX = 36;
    const leftBlockY = Math.round(height * 0.42);
    const leftBlockH = height - leftBlockY - 30;

    const mainX = 146;
    const mainY = 74;
    const mainW = 636;
    const mainH = height - 134;

    const topCapX = 412;
    const topCapY = 22;
    const topCapW = 318;
    const topCapH = 58;

    const rightX = 716;
    const rightY = 62;
    const rightW = 268;
    const rightH = height - 196;

    const rightFootX = 716;
    const rightFootY = rightY + rightH - 6;
    const rightFootW = 166;
    const rightFootH = 74;

    const midFoldX = Math.round(width * 0.506);
    const midFoldY = Math.round(height * 0.405);

    return `
      ${buildAlkateriSeaLayer(width, height, 0.525)}

      <!-- Stepped off-white crumpled paper collage (exact silhouette of 063502) -->
      <g filter="url(#alkPaperShadow)">
        <rect x="${mainX}" y="${mainY}" width="${mainW}" height="${mainH}" fill="url(#alkPaperGrad)" />
        <rect x="${leftBlockX}" y="${leftBlockY}" width="${leftBlockW}" height="${leftBlockH}" fill="#EFECE6" />
        <rect x="${topCapX}" y="${topCapY}" width="${topCapW}" height="${topCapH}" fill="#F6F5F0" />
        <rect x="${rightX}" y="${rightY}" width="${rightW}" height="${rightH}" fill="#F2F0EB" />
        <rect x="${rightFootX}" y="${rightFootY}" width="${rightFootW}" height="${rightFootH}" fill="#EFEDE7" />
      </g>

      <!-- Subtle paper wrinkle shading patches -->
      <rect x="${mainX}" y="${mainY}" width="${mainW}" height="${mainH}" fill="url(#alkWrinkle1)" />
      <rect x="${mainX}" y="${mainY}" width="${mainW}" height="${mainH}" fill="url(#alkWrinkle2)" />

      <!-- Iconic crosshair fold crease across the paper collage -->
      <rect x="${midFoldX - 10}" y="${topCapY}" width="20" height="${mainY + mainH - topCapY}" fill="url(#alkCreaseV)" />
      <rect x="${leftBlockX}" y="${midFoldY - 9}" width="${rightX + rightW - leftBlockX}" height="18" fill="url(#alkCreaseH)" />
      <line x1="${midFoldX}" y1="${topCapY + 2}" x2="${midFoldX - 1}" y2="${mainY + mainH - 2}" stroke="#FFFFFF" stroke-opacity="0.72" stroke-width="1.2" />
      <line x1="${mainX + 2}" y1="${midFoldY}" x2="${rightX + rightW - 2}" y2="${midFoldY - 3}" stroke="#C9C5BC" stroke-opacity="0.45" stroke-width="1" />
      <path d="M ${mainX + 36} ${midFoldY - 40} L ${midFoldX - 12} ${midFoldY + 2} L ${mainX + 18} ${midFoldY + 95}" fill="none" stroke="#FFFFFF" stroke-opacity="0.42" stroke-width="1.2" />
      <path d="M ${midFoldX + 64} ${mainY + 24} L ${midFoldX + 18} ${midFoldY + 8} L ${rightX + 90} ${midFoldY + 110}" fill="none" stroke="#D1CEC5" stroke-opacity="0.34" stroke-width="1.1" />

      <!-- Iconic thin cyan micro-slits where stepped blocks interlock (ref 063502) -->
      <line x1="${mainX}" y1="${leftBlockY - 1}" x2="${mainX}" y2="${leftBlockY + 84}" stroke="#35CBF0" stroke-width="2.2" />
      <line x1="${topCapX - 1}" y1="${mainY}" x2="${topCapX + 76}" y2="${mainY}" stroke="#35CBF0" stroke-width="2.2" />
      <line x1="${rightFootX + rightFootW - 84}" y1="${rightFootY + 22}" x2="${rightFootX + rightFootW - 84}" y2="${rightFootY + rightFootH}" stroke="#0E6F7D" stroke-width="2.1" />

      <!-- Signature lowercase tight-tracked white display labels hugging the outer notches -->
      <text x="${mainX - 4}" y="58" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="40" font-weight="700" fill="#FFFFFF" letter-spacing="-1.6">${escapeXml(String(brandTop || 'alkateri').toLowerCase())}</text>
      <text x="${rightX + rightW - 2}" y="${height - 18}" text-anchor="end" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="34" font-weight="700" fill="#FFFFFF" letter-spacing="-1.3">${escapeXml(String(brandBottom || 'kontemplasi').toLowerCase())}</text>

      <!-- Subtle film grain texture overlay across entire poster -->
      <rect width="${width}" height="${height}" fill="#808080" filter="url(#alkGrain)" opacity="0.55" pointer-events="none" />
    `;
  }

  if (roleKey === 'owner') {
    // Ref 063938: Sal Priadi "Foto Kita Blur" side-by-side black & cream dual photostrips
    const stripY = 20;
    const stripH = height - 40;
    const leftX = 32;
    const stripW = 472;
    const rightX = 520;

    return `
      <rect width="${width}" height="${height}" fill="url(#salOuterBg)" />
      <rect width="${width}" height="${height}" fill="url(#salPurpleGlow)" />

      <!-- Side-by-side contrast strips: matte charcoal black + warm cream -->
      <g filter="url(#salStripShadow)">
        <rect x="${leftX}" y="${stripY}" width="${stripW}" height="${stripH}" rx="2" fill="url(#salBlackStrip)" />
        <rect x="${rightX}" y="${stripY}" width="${stripW}" height="${stripH}" rx="2" fill="url(#salCreamStrip)" />
      </g>

      <!-- Top *Neara Bot* italic headers -->
      <text x="${leftX + stripW / 2}" y="${stripY + 34}" text-anchor="middle" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="22" font-weight="700" fill="#F5F5F4" letter-spacing="0.4">✦ Neara Bot ✦</text>
      <text x="${rightX + stripW / 2}" y="${stripY + 34}" text-anchor="middle" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="22" font-weight="700" fill="#18181B" letter-spacing="0.4">✦ Neara Bot ✦</text>

      <!-- Scattered poetic lyric words on black strip (echoing 063938) -->
      <text x="${leftX + 34}" y="${stripY + 76}" font-family="Liberation Serif, DejaVu Serif, serif" font-size="17" fill="#E7E5E4" fill-opacity="0.88">tak</text>
      <text x="${leftX + stripW - 34}" y="${stripY + 76}" text-anchor="end" font-family="Liberation Serif, DejaVu Serif, serif" font-size="16" fill="#E7E5E4" fill-opacity="0.82">banyak</text>
      <text x="${leftX + 34}" y="${stripY + stripH - 96}" font-family="Liberation Serif, DejaVu Serif, serif" font-size="16" fill="#E7E5E4" fill-opacity="0.84">yang</text>
      <text x="${leftX + stripW - 34}" y="${stripY + stripH - 96}" text-anchor="end" font-family="Liberation Serif, DejaVu Serif, serif" font-size="16" fill="#E7E5E4" fill-opacity="0.84">kulihat</text>

      <!-- Scattered poetic lyric words on cream strip (top corners kept clear of stats & footer) -->
      <text x="${rightX + 30}" y="${stripY + 74}" font-family="Liberation Serif, DejaVu Serif, serif" font-size="16" fill="#1F2937" fill-opacity="0.84">tapi</text>
      <text x="${rightX + stripW - 30}" y="${stripY + 74}" text-anchor="end" font-family="Liberation Serif, DejaVu Serif, serif" font-size="16" fill="#1F2937" fill-opacity="0.84">banyak</text>

      <!-- Tiny decorative stars around footer -->
      <g fill="#E9D5FF" opacity="0.75">
        <circle cx="${leftX + 86}" cy="${stripY + stripH - 52}" r="1.8" />
        <circle cx="${leftX + 104}" cy="${stripY + stripH - 42}" r="1.2" />
        <circle cx="${leftX + stripW - 88}" cy="${stripY + stripH - 50}" r="1.8" />
        <circle cx="${leftX + stripW - 72}" cy="${stripY + stripH - 38}" r="1.2" />
      </g>
      <g fill="#581C87" opacity="0.7">
        <circle cx="${rightX + 86}" cy="${stripY + stripH - 52}" r="1.8" />
        <circle cx="${rightX + 104}" cy="${stripY + stripH - 42}" r="1.2" />
        <circle cx="${rightX + stripW - 88}" cy="${stripY + stripH - 50}" r="1.8" />
        <circle cx="${rightX + stripW - 72}" cy="${stripY + stripH - 38}" r="1.2" />
      </g>

      <!-- Signature "Foto Kita Blur" + handwritten Sal flourish -->
      <text x="${leftX + stripW / 2}" y="${stripY + stripH - 42}" text-anchor="middle" font-family="Liberation Serif, DejaVu Serif, serif" font-weight="700" font-size="25" fill="#FAF5FF" letter-spacing="0.4">Foto Kita Blur</text>
      <path d="M ${leftX + stripW / 2 - 42} ${stripY + stripH - 22} Q ${leftX + stripW / 2 - 12} ${stripY + stripH - 34} ${leftX + stripW / 2 + 8} ${stripY + stripH - 20} T ${leftX + stripW / 2 + 44} ${stripY + stripH - 26}" fill="none" stroke="#E9D5FF" stroke-width="1.8" stroke-linecap="round" />

      <text x="${rightX + stripW / 2}" y="${stripY + stripH - 42}" text-anchor="middle" font-family="Liberation Serif, DejaVu Serif, serif" font-weight="700" font-size="25" fill="#18181B" letter-spacing="0.4">Foto Kita Blur</text>
      <path d="M ${rightX + stripW / 2 - 42} ${stripY + stripH - 22} Q ${rightX + stripW / 2 - 12} ${stripY + stripH - 34} ${rightX + stripW / 2 + 8} ${stripY + stripH - 20} T ${rightX + stripW / 2 + 44} ${stripY + stripH - 26}" fill="none" stroke="#4C1D95" stroke-width="1.8" stroke-linecap="round" />

      <!-- Subtle paper grain -->
      <rect width="${width}" height="${height}" fill="#808080" filter="url(#salPaperGrain)" opacity="0.4" pointer-events="none" />
    `;
  }

  if (roleKey === 'bot') {
    // Sleek dark midnight prism studio showcasing Bot's signature Red->Magenta->Purple gradient aura
    return `
      <rect width="${width}" height="${height}" fill="url(#botBgGrad)" />
      <rect width="${width}" height="${height}" fill="url(#botGrid)" />
      <rect width="${width}" height="${height}" fill="url(#botRedGlow)" />
      <rect width="${width}" height="${height}" fill="url(#botVioletGlow)" />
      <rect x="28" y="28" width="${width - 56}" height="${height - 56}" rx="28" fill="#0E091A" fill-opacity="0.56" stroke="url(#botPrismLine)" stroke-opacity="0.48" stroke-width="1.6" />
      <rect x="28" y="108" width="6" height="${height - 216}" rx="3" fill="url(#botPrismLine)" />
      <path d="M ${width - 140} 58 L ${width - 135} 70 L ${width - 123} 75 L ${width - 135} 80 L ${width - 140} 92 L ${width - 145} 80 L ${width - 157} 75 L ${width - 145} 70 Z" fill="#F472B6" fill-opacity="0.65" />
      <circle cx="${width - 84}" cy="84" r="22" fill="none" stroke="#D946EF" stroke-opacity="0.28" stroke-width="1.4" />
    `;
  }

  if (roleKey === 'user') {
    // Ref 063758: Monochrome charcoal-silver photobooth double-strip + flying doves
    return `
      <rect width="${width}" height="${height}" fill="url(#userOuterGrad)" />
      <rect width="${width}" height="${height}" fill="url(#userSpotlight)" />

      <!-- Outer double-strip photobooth container -->
      <g filter="url(#boothShadow)">
        <rect x="44" y="26" width="936" height="${height - 52}" rx="6" fill="url(#stripGradL)" />
        <rect x="512" y="26" width="468" height="${height - 52}" rx="6" fill="url(#stripGradR)" />
        <rect x="44" y="26" width="936" height="${height - 52}" rx="6" fill="none" stroke="#FFFFFF" stroke-opacity="0.22" stroke-width="1.2" />
        <!-- Center strip vertical crease -->
        <line x1="512" y1="26" x2="512" y2="${height - 26}" stroke="#1E2025" stroke-opacity="0.55" stroke-width="3" />
        <line x1="514" y1="26" x2="514" y2="${height - 26}" stroke="#FFFFFF" stroke-opacity="0.32" stroke-width="1" />
      </g>

      <!-- Left & Right matte photobooth photo slots -->
      <rect x="78" y="64" width="400" height="${height - 134}" rx="18" fill="#F3F4F6" />
      <rect x="546" y="64" width="400" height="${height - 134}" rx="18" fill="#F8F9FA" />

      <!-- Subtle dark inner matte window on left strip for dramatic platinum aura pop -->
      <rect x="94" y="80" width="368" height="${height - 166}" rx="14" fill="#1F242C" />

      <!-- Subtle top/bottom italic script markings echoing 063758 -->
      <text x="84" y="${height - 38}" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="19" fill="#E5E7EB">everything u are · neara member</text>
      <text x="940" y="50" text-anchor="end" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="18" fill="#27272A">Neara Bot</text>

      <!-- Flying monochrome doves sweeping across corners -->
      ${buildDoveSvg(76, 86, 0.72, -16, false)}
      ${buildDoveSvg(958, 102, 0.76, 14, true)}
      ${buildDoveSvg(938, height - 88, 0.84, -18, true)}
      ${buildDoveSvg(478, height - 74, 0.52, 22, false)}
    `;
  }

  // admin — Ref 064404: Electric acid-chartreuse Y2K halftone zine poster + violet duotone + flare + pixel block + CD
  const pixelBlocks = [];
  const pxPattern = [
    [0, 1, 1, 0, 1, 0],
    [1, 1, 0, 1, 1, 1],
    [1, 1, 1, 1, 0, 1],
    [0, 1, 1, 1, 1, 1],
    [1, 1, 0, 1, 1, 0],
  ];
  for (let r = 0; r < pxPattern.length; r++) {
    for (let c = 0; c < pxPattern[r].length; c++) {
      if (pxPattern[r][c]) {
        pixelBlocks.push(
          `<rect x="${844 + c * 24}" y="${height - 148 + r * 24}" width="21" height="21" fill="#F43FA5" fill-opacity="0.92" />`
        );
      }
    }
  }

  return `
    <rect width="${width}" height="${height}" fill="url(#adminBaseGrad)" />
    <rect width="${width}" height="${height}" fill="url(#adminHalftone)" />

    <!-- Bold royal-violet duotone poster slash behind avatar -->
    <polygon points="0,0 420,0 326,${height} 0,${height}" fill="url(#adminVioletGrad)" />
    <polygon points="0,0 420,0 326,${height} 0,${height}" fill="url(#adminHalftoneFine)" />

    <!-- Retro pink pixel art accent bottom-right -->
    <g>${pixelBlocks.join('')}</g>

    <!-- Wireframe CD graphic top-right corner -->
    <g transform="translate(956, 74) rotate(-18)" opacity="0.5">
      <circle cx="0" cy="0" r="88" fill="none" stroke="#2D0C53" stroke-width="2.5" />
      <circle cx="0" cy="0" r="64" fill="none" stroke="#2D0C53" stroke-width="1.2" stroke-dasharray="6 5" />
      <circle cx="0" cy="0" r="24" fill="none" stroke="#2D0C53" stroke-width="2.2" />
      <circle cx="0" cy="0" r="9" fill="#2D0C53" />
      <path d="M -84 0 L 84 0" stroke="#2D0C53" stroke-width="1.2" />
    </g>

    <!-- Globe wireframe arc bottom-left -->
    <g transform="translate(110, ${height - 20})" opacity="0.46" fill="none" stroke="#F43FA5" stroke-width="1.8">
      <circle cx="0" cy="0" r="92" />
      <ellipse cx="0" cy="0" rx="92" ry="34" />
      <ellipse cx="0" cy="0" rx="44" ry="92" />
    </g>

    <!-- Crisp 4-point Y2K stars & plus marks positioned clear of text -->
    <path d="M 454 56 L 458 68 L 470 72 L 458 76 L 454 88 L 450 76 L 438 72 L 450 68 Z" fill="#FFFFFF" />
    <path d="M 762 96 L 765 105 L 774 108 L 765 111 L 762 120 L 759 111 L 750 108 L 759 105 Z" fill="#2D0C53" />
    <path d="M 380 ${height - 68} L 383 ${height - 59} L 392 ${height - 56} L 383 ${height - 53} L 380 ${height - 44} L 377 ${height - 53} L 368 ${height - 56} L 377 ${height - 59} Z" fill="#FFFFFF" />
    <g stroke="#2D0C53" stroke-width="2.4" stroke-linecap="round">
      <path d="M 962 214 L 962 228 M 955 221 L 969 221" />
      <path d="M 358 142 L 358 156 M 351 149 L 365 149" stroke="#FFFFFF" />
    </g>

    <!-- Signature diagonal white lens-flare gleam streak -->
    <path d="M 36 -20 L 210 218 L 352 ${height + 24}" fill="none" stroke="#FFFFFF" stroke-width="14" stroke-opacity="0.55" filter="url(#flareBlur)" />
    <path d="M 36 -20 L 210 218 L 352 ${height + 24}" fill="none" stroke="#FFFFFF" stroke-width="4.5" stroke-opacity="0.92" />
    <rect x="28" y="18" width="12" height="12" fill="#FFFFFF" fill-opacity="0.82" />
    <rect x="822" y="${height - 178}" width="10" height="10" fill="#2D0C53" />

    <!-- Retro metallic chrome pill top-right -->
    <rect x="802" y="34" width="166" height="44" rx="22" fill="url(#adminChromePill)" stroke="#2D0C53" stroke-width="2.5" />
    <text x="885" y="62" text-anchor="middle" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="16" font-weight="700" fill="#2D0C53" letter-spacing="1.2">ADMIN</text>
  `;
}

function getThemeTextPalette(roleKey) {
  if (roleKey === 'premium') {
    return {
      title: '#0F172A',
      subtitle: '#334155',
      tag: '#0284C7',
      footerBrand: '#0C4A6E',
      footerSub: '#475569',
      divider: '#94A3B8',
      badgeBg: '#0C4A6E',
      badgeText: '#F0F9FF',
      roleBg: '#E0F2FE',
      roleText: '#0369A1',
      statBg: '#E8E6E0',
      statStroke: '#C8C5BC',
      statLabel: '#475569',
      statValue: '#0F172A',
      barTrack: '#D4D1C8',
    };
  }
  if (roleKey === 'owner') {
    return {
      title: '#18181B',
      subtitle: '#44403C',
      tag: '#7E22CE',
      footerBrand: '#18181B',
      footerSub: '#57534E',
      divider: '#D6D3D1',
      badgeBg: '#2E1065',
      badgeText: '#F3E8FF',
      roleBg: '#F3E8FF',
      roleText: '#6B21A8',
      statBg: '#EAE6DC',
      statStroke: '#D1CCC0',
      statLabel: '#57534E',
      statValue: '#18181B',
      barTrack: '#D6D3D1',
    };
  }
  if (roleKey === 'user') {
    return {
      title: '#111827',
      subtitle: '#4B5563',
      tag: '#1F2937',
      footerBrand: '#111827',
      footerSub: '#6B7280',
      divider: '#D1D5DB',
      badgeBg: '#111827',
      badgeText: '#F9FAFB',
      roleBg: '#E5E7EB',
      roleText: '#1F2937',
      statBg: '#ECEDF0',
      statStroke: '#D4D7DD',
      statLabel: '#4B5563',
      statValue: '#111827',
      barTrack: '#D1D5DB',
    };
  }
  if (roleKey === 'admin') {
    return {
      title: '#1E0836',
      subtitle: '#3B1464',
      tag: '#9D174D',
      footerBrand: '#1E0836',
      footerSub: '#4C1D95',
      divider: '#2D0C53',
      badgeBg: '#2D0C53',
      badgeText: '#F2FF3A',
      roleBg: '#F43FA5',
      roleText: '#FFFFFF',
      statBg: '#2D0C53',
      statStroke: '#F2FF3A',
      statLabel: '#FDE047',
      statValue: '#FFFFFF',
      barTrack: '#4C1D95',
    };
  }
  // bot (dark midnight red-purple gradient prism)
  return {
    title: '#F8FAFC',
    subtitle: '#CBD5E1',
    tag: '#F472B6',
    footerBrand: '#F8FAFC',
    footerSub: '#94A3B8',
    divider: '#FFFFFF',
    badgeBg: '#2E103A',
    badgeText: '#FCE7F3',
    roleBg: '#4A1238',
    roleText: '#FBCFE8',
    statBg: '#120C1F',
    statStroke: '#D946EF',
    statLabel: '#D8B4FE',
    statValue: '#F8FAFC',
    barTrack: '#2D1B3B',
  };
}

/**
 * Render a polished 1024×512 PNG event card with role-based theme & glowing avatar aura.
 */
async function renderEventCard(options = {}) {
  const type = EVENT_BADGES[options.type] ? options.type : 'welcome';
  const eventMeta = EVENT_BADGES[type];
  const auraKey = resolveAuraRole({
    auraRole: options.auraRole,
    roleKey: options.roleKey,
    type,
    isBot: options.isBot,
    isMainOwner: options.isMainOwner,
    isOwner: options.isOwner,
    isAdmin: options.isAdmin,
    isPremium: options.isPremium,
    role: options.role,
  });
  const aura = AURA_THEMES[auraKey];
  const palette = getThemeTextPalette(auraKey);

  const displayName = truncateText(options.userName || options.userTag || 'Member', 24);
  const tagText = options.userTag ? `@${String(options.userTag).replace(/^@/, '')}` : '';
  const headline = truncateText(options.headline || eventMeta.defaultHeadline(displayName), 32);
  const subtitle = truncateText(
    options.subtitle ||
      eventMeta.defaultSub({
        groupName: options.groupName ? truncateText(options.groupName, 28) : '',
        memberCount: options.memberCount,
        role: options.role,
      }),
    54
  );

  const avatarDataUrl = await resolveAvatarDataUrl({
    avatarUrl: options.avatarUrl,
    avatarBuffer: options.avatarBuffer,
  });
  const dateLabel = new Date().toLocaleDateString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  // Coordinate positioning per theme for seamless composition
  const isDualStrip = auraKey === 'user' || auraKey === 'owner';
  const isOwnerSal = auraKey === 'owner';
  const isAdminZine = auraKey === 'admin';
  const isPremiumAlk = auraKey === 'premium';

  const cx = isOwnerSal ? 268 : auraKey === 'user' ? 278 : isAdminZine ? 202 : isPremiumAlk ? 276 : 196;
  const cy = isOwnerSal ? 250 : 256;
  const radius = isDualStrip ? 98 : 104;

  const textX = isOwnerSal ? 560 : auraKey === 'user' ? 580 : isAdminZine ? 392 : isPremiumAlk ? 430 : 362;
  const textRight = isOwnerSal ? 950 : auraKey === 'user' ? 920 : isAdminZine ? 954 : isPremiumAlk ? 772 : 948;
  const maxCharsForSize = isDualStrip ? 18 : 22;

  const badgeText = escapeXml(eventMeta.badge);
  const badgeWidth = Math.max(142, eventMeta.badge.length * 11.5 + 38);
  const auraPillText = escapeXml(aura.label);
  const auraPillX = textX + badgeWidth + 10;
  const auraPillWidth = Math.max(82, aura.label.length * 11 + 26);

  const headlineFontSize =
    headline.length <= maxCharsForSize - 4
      ? isDualStrip
        ? 34
        : 42
      : headline.length <= maxCharsForSize + 2
      ? isDualStrip
        ? 29
        : 36
      : headline.length <= maxCharsForSize + 8
      ? isDualStrip
        ? 25
        : 30
      : isDualStrip
      ? 22
      : 26;

  const svg = `
<svg width="1024" height="512" viewBox="0 0 1024 512" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
  <defs>
    ${buildThemeBackgroundDefs(auraKey, 1024, 512)}
    ${buildAuraDefs('ev', cx, cy, radius, aura)}
    <linearGradient id="evRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${aura.ringStart}" />
      <stop offset="48%" stop-color="${aura.ringMid}" />
      <stop offset="100%" stop-color="${aura.ringEnd}" />
    </linearGradient>
  </defs>

  ${buildThemeBackgroundLayers(
    auraKey,
    1024,
    512,
    isPremiumAlk ? 'alkateri' : 'neara bot',
    isPremiumAlk ? 'kontemplasi' : eventMeta.badge.toLowerCase()
  )}

  <!-- Circular PP (or waving stickman!) wrapped in glowing role aura -->
  ${buildAuraAvatarMarkup('ev', cx, cy, radius, aura, avatarDataUrl)}

  <!-- Signature hand-drawn scribbled oval frame around owner avatar (ref 063938) -->
  ${isOwnerSal ? buildScribbledOvalSvg(cx, cy, radius + 44, radius + 30, '#F5F5F4', 2) : ''}

  <!-- Event Badge -->
  <rect x="${textX}" y="122" width="${badgeWidth}" height="34" rx="17" fill="${palette.badgeBg}" />
  <circle cx="${textX + 19}" cy="139" r="4.2" fill="${aura.ringStart}" />
  <text x="${textX + 33}" y="144" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="12.5" font-weight="700" fill="${palette.badgeText}" letter-spacing="1.4">${badgeText}</text>

  <!-- Role Aura Tag on dark/collage cards when space fits cleanly -->
  ${
    auraKey === 'premium' || auraKey === 'bot'
      ? `
  <rect x="${auraPillX}" y="122" width="${auraPillWidth}" height="34" rx="17" fill="${palette.roleBg}" stroke="url(#evRingGrad)" stroke-width="1.3" />
  <text x="${auraPillX + auraPillWidth / 2}" y="144" text-anchor="middle" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="11.5" font-weight="700" fill="${palette.roleText}" letter-spacing="1.3">${auraPillText}</text>
  `
      : ''
  }

  <!-- Main Headline -->
  <text x="${textX}" y="220" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="${headlineFontSize}" font-weight="700" fill="${palette.title}" letter-spacing="-0.8">${escapeXml(headline)}</text>

  <!-- Subtitle -->
  <text x="${textX}" y="264" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="${isDualStrip ? 18 : 21}" font-weight="400" fill="${palette.subtitle}">${escapeXml(truncateText(subtitle, isDualStrip ? 38 : 48))}</text>

  <!-- Mention Tag -->
  ${
    tagText
      ? `<text x="${textX}" y="308" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="${isDualStrip ? 16.5 : 19}" font-weight="600" fill="${palette.tag}">${escapeXml(tagText)}</text>`
      : ''
  }

  <!-- Divider & Footer -->
  <line x1="${textX}" y1="350" x2="${textRight}" y2="350" stroke="${palette.divider}" stroke-opacity="${isAdminZine ? 0.28 : auraKey === 'bot' ? 0.18 : 0.6}" stroke-width="1.4" />
  <text x="${textX}" y="382" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="16" font-weight="700" fill="${palette.footerBrand}">Neara Bot</text>
  <text x="${textX + 82}" y="382" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="16" fill="${palette.footerSub}">· Dekat Meski Jauh</text>
  ${
    isAdminZine
      ? `<rect x="${textRight - 134}" y="361" width="134" height="30" rx="15" fill="#2D0C53" />
         <text x="${textRight - 67}" y="381" text-anchor="middle" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="12.5" font-weight="600" fill="#F2FF3A">${escapeXml(dateLabel)}</text>`
      : `<text x="${textRight}" y="382" text-anchor="end" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="13" fill="${palette.footerSub}">${escapeXml(dateLabel)}</text>`
  }
</svg>
  `;

  const finalSvg = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(finalSvg)).png({ compressionLevel: 8 }).toBuffer();
}

/**
 * Render a polished 1024×580 PNG profile card for .me and .profile
 * with circular PP (or waving stickman fallback) and role-based theme & aura.
 */
async function renderProfileCard(options = {}) {
  const auraKey = resolveAuraRole({
    auraRole: options.auraRole,
    roleKey: options.roleKey,
    isBot: options.isBot,
    isMainOwner: options.isMainOwner,
    isOwner: options.isOwner,
    isAdmin: options.isAdmin,
    isPremium: options.isPremium,
    role: options.roleBadge,
  });
  const aura = AURA_THEMES[auraKey];
  const palette = getThemeTextPalette(auraKey);

  const defaultBadge =
    String(options.roleKey || '').toLowerCase() === 'mainowner' ||
    String(options.roleKey || '').toLowerCase() === 'main_owner'
      ? 'MAIN OWNER'
      : aura.label;
  const badgeLabel = truncateText(String(options.roleBadge || defaultBadge).toUpperCase(), 18);
  const displayName = truncateText(options.name || options.number || 'Pengguna', 22);
  const numberTag = options.number ? `@${String(options.number).replace(/^@/, '')}` : '';
  const bioText = truncateText(options.bio || 'Pengguna Neara Bot — Dekat Meski Jauh', 42);
  const level = Math.max(1, Number(options.level) || 1);
  const xp = Math.max(0, Number(options.xp) || 0);
  const xpPerLevel = 200;
  const xpIntoLevel = xp % xpPerLevel;
  const progressRatio = Math.min(1, Math.max(0.05, xpIntoLevel / xpPerLevel));

  const balanceText = truncateText(options.balanceText || 'Rp0', 14);
  const commandText = `${Number(options.commandCount) || 0}x`;
  const winsText = `${Number(options.gameWins) || 0}`;
  const promoText = options.promoOptIn ? 'Aktif' : 'Nonaktif';

  const joinedLabel = options.joinedAt
    ? new Date(options.joinedAt).toLocaleDateString('id-ID', {
        timeZone: 'Asia/Jakarta',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : 'Baru bergabung';

  const avatarDataUrl = await resolveAvatarDataUrl({
    avatarUrl: options.avatarUrl,
    avatarBuffer: options.avatarBuffer,
  });

  const isUserBooth = auraKey === 'user';
  const isOwnerSal = auraKey === 'owner';
  const isDualStrip = isUserBooth || isOwnerSal;
  const isAdminZine = auraKey === 'admin';
  const isPremiumAlk = auraKey === 'premium';

  const cx = isOwnerSal ? 268 : isUserBooth ? 278 : isAdminZine ? 202 : isPremiumAlk ? 276 : 196;
  const cy = isOwnerSal ? 286 : isUserBooth ? 268 : 228;
  const radius = isDualStrip ? 98 : 102;

  const textX = isOwnerSal ? 560 : isUserBooth ? 580 : isAdminZine ? 392 : isPremiumAlk ? 430 : 362;
  const textRight = isOwnerSal ? 950 : isUserBooth ? 920 : isAdminZine ? 954 : isPremiumAlk ? 948 : 948;
  const barWidth = textRight - textX;
  const fillWidth = Math.round(barWidth * progressRatio);

  const badgeWidth = Math.max(128, badgeLabel.length * 11.5 + 36);

  // Adaptive stat cards positioned seamlessly inside each theme
  const stats = [
    { label: 'SALDO GAME', value: balanceText },
    { label: 'PERINTAH', value: commandText },
    { label: 'MENANG', value: winsText },
    { label: 'PROMO', value: promoText },
  ];

  let statMarkup = '';
  if (isDualStrip) {
    // 2×2 clean matte grid right inside the right-hand photostrip
    const gridW = isOwnerSal ? 186 : 164;
    const gridGap = 16;
    const gridY1 = isOwnerSal ? 314 : 318;
    const gridY2 = isOwnerSal ? 392 : 404;
    const positions = [
      { x: textX, y: gridY1 },
      { x: textX + gridW + gridGap, y: gridY1 },
      { x: textX, y: gridY2 },
      { x: textX + gridW + gridGap, y: gridY2 },
    ];
    statMarkup = stats
      .map((s, i) => {
        const p = positions[i];
        return `
          <rect x="${p.x}" y="${p.y}" width="${gridW}" height="${isOwnerSal ? 68 : 74}" rx="12" fill="${palette.statBg}" stroke="${palette.statStroke}" stroke-width="1.2" />
          <text x="${p.x + 14}" y="${p.y + (isOwnerSal ? 24 : 26)}" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="10.5" font-weight="600" fill="${palette.statLabel}" letter-spacing="1">${escapeXml(s.label)}</text>
          <text x="${p.x + 14}" y="${p.y + (isOwnerSal ? 52 : 56)}" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="19.5" font-weight="700" fill="${palette.statValue}">${escapeXml(s.value)}</text>
        `;
      })
      .join('');
  } else {
    const startX = isPremiumAlk ? 166 : isAdminZine ? 66 : 74;
    const totalSpan = isPremiumAlk ? 684 : isAdminZine ? 888 : 876;
    const gap = 16;
    const cardW = Math.floor((totalSpan - gap * 3) / 4);
    const cardY = isPremiumAlk ? 386 : 398;
    statMarkup = stats
      .map((s, i) => {
        const sx = startX + i * (cardW + gap);
        return `
          <rect x="${sx}" y="${cardY}" width="${cardW}" height="${isPremiumAlk ? 82 : 88}" rx="14" fill="${palette.statBg}" fill-opacity="${auraKey === 'bot' ? '0.68' : '1'}" stroke="${palette.statStroke}" stroke-opacity="${auraKey === 'bot' ? '0.32' : '0.9'}" stroke-width="1.4" />
          <text x="${sx + 16}" y="${cardY + 28}" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="11" font-weight="700" fill="${palette.statLabel}" letter-spacing="1.1">${escapeXml(s.label)}</text>
          <text x="${sx + 16}" y="${cardY + 62}" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="${isPremiumAlk ? 20 : 23}" font-weight="700" fill="${palette.statValue}">${escapeXml(s.value)}</text>
        `;
      })
      .join('');
  }

  const svg = `
<svg width="1024" height="580" viewBox="0 0 1024 580" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
  <defs>
    ${buildThemeBackgroundDefs(auraKey, 1024, 580)}
    ${buildAuraDefs('prof', cx, cy, radius, aura)}
    <linearGradient id="evRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${aura.ringStart}" />
      <stop offset="48%" stop-color="${aura.ringMid}" />
      <stop offset="100%" stop-color="${aura.ringEnd}" />
    </linearGradient>
  </defs>

  ${buildThemeBackgroundLayers(
    auraKey,
    1024,
    580,
    isPremiumAlk ? 'alkateri' : 'neara profile',
    isPremiumAlk ? 'kontemplasi' : displayName.toLowerCase()
  )}

  <!-- Circular PP (or waving stickman!) wrapped in glowing role aura -->
  ${buildAuraAvatarMarkup('prof', cx, cy, radius, aura, avatarDataUrl)}

  <!-- Signature scribbled oval frame on Owner Sal Priadi strip -->
  ${isOwnerSal ? buildScribbledOvalSvg(cx, cy, radius + 44, radius + 32, '#F5F5F4', 5) : ''}

  <!-- Role Badge -->
  <rect x="${textX}" y="${isDualStrip ? 104 : 96}" width="${badgeWidth}" height="32" rx="16" fill="${palette.badgeBg}" />
  <circle cx="${textX + 18}" cy="${isDualStrip ? 120 : 112}" r="4" fill="${aura.ringStart}" />
  <text x="${textX + 31}" y="${isDualStrip ? 125 : 117}" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="12" font-weight="700" fill="${palette.badgeText}" letter-spacing="1.4">${escapeXml(badgeLabel)}</text>

  <!-- Name & Number -->
  <text x="${textX}" y="${isDualStrip ? 178 : 182}" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="${isDualStrip ? 33 : 40}" font-weight="700" fill="${palette.title}" letter-spacing="-0.8">${escapeXml(displayName)}</text>
  <text x="${textX}" y="${isDualStrip ? 206 : 216}" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="${isDualStrip ? 15 : 18}" font-weight="600" fill="${palette.tag}">${escapeXml(numberTag)}</text>

  <!-- Bio -->
  <text x="${textX}" y="${isDualStrip ? 234 : 254}" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="${isDualStrip ? 14 : 17.5}" font-weight="400" fill="${palette.subtitle}">${escapeXml(truncateText(bioText, isDualStrip ? 40 : 44))}</text>

  <!-- Level & XP Progress -->
  <text x="${textX}" y="${isDualStrip ? 268 : 302}" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="13" font-weight="700" fill="${palette.title}" letter-spacing="1">LEVEL ${level}</text>
  <text x="${textRight}" y="${isDualStrip ? 268 : 302}" text-anchor="end" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="12.5" font-weight="500" fill="${palette.subtitle}">${xp} XP · ${xpIntoLevel}/${xpPerLevel}</text>
  <rect x="${textX}" y="${isDualStrip ? 280 : 318}" width="${barWidth}" height="12" rx="6" fill="${palette.barTrack}" />
  <rect x="${textX}" y="${isDualStrip ? 280 : 318}" width="${Math.max(12, fillWidth)}" height="12" rx="6" fill="url(#evRingGrad)" />

  <!-- Stat Cards -->
  ${statMarkup}

  <!-- Footer (theme-aware contrast and zero overlap) -->
  ${
    isOwnerSal
      ? `
        <text x="${textX}" y="478" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="12.5" font-weight="700" fill="${palette.footerBrand}">Neara Bot</text>
        <text x="${textRight}" y="478" text-anchor="end" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="11.5" fill="${palette.footerSub}">${options.joinedAt ? `Join ${escapeXml(joinedLabel)}` : 'Baru bergabung'}</text>
      `
      : isUserBooth
      ? `
        <text x="580" y="500" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="13.5" font-weight="700" fill="${palette.footerBrand}">Neara Bot</text>
        <text x="920" y="500" text-anchor="end" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="11.5" fill="${palette.footerSub}">${options.joinedAt ? `Join ${escapeXml(joinedLabel)}` : 'Baru bergabung'}</text>
      `
      : isAdminZine
      ? `
        <text x="66" y="528" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="16" font-weight="700" fill="#F2FF3A">Neara Bot</text>
        <text x="150" y="528" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="16" fill="#FFFFFF">· Dekat Meski Jauh</text>
        <rect x="738" y="508" width="216" height="30" rx="15" fill="#2D0C53" />
        <text x="846" y="528" text-anchor="middle" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="12" font-weight="600" fill="#F2FF3A">${options.joinedAt ? `Bergabung ${escapeXml(joinedLabel)}` : 'Baru bergabung'}</text>
      `
      : isPremiumAlk
      ? `
        <text x="166" y="498" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="14" font-weight="700" fill="${palette.footerBrand}">Neara Bot</text>
        <text x="238" y="498" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="14" fill="${palette.footerSub}">· Dekat Meski Jauh</text>
        <text x="770" y="498" text-anchor="end" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="11.5" fill="${palette.footerSub}">${options.joinedAt ? `Join ${escapeXml(joinedLabel)}` : 'Baru bergabung'}</text>
      `
      : `
        <text x="74" y="520" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="15" font-weight="700" fill="${palette.footerBrand}">Neara Bot</text>
        <text x="152" y="520" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="15" fill="${palette.footerSub}">· Dekat Meski Jauh</text>
        <text x="950" y="520" text-anchor="end" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="12.5" fill="${palette.footerSub}">${options.joinedAt ? `Bergabung ${escapeXml(joinedLabel)}` : 'Baru bergabung'}</text>
      `
  }
</svg>
  `;

  const finalSvg = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(finalSvg)).png({ compressionLevel: 8 }).toBuffer();
}

/**
 * Render a poetic 1024×580 PNG confess/menfess greeting card in the
 * Sal Priadi "Foto Kita Blur" dual photostrip aesthetic.
 * STRICT PRIVACY: never accepts or renders any sender name, number, or avatar.
 */
async function renderConfessCard(options = {}) {
  const rawKind = String(options.kind || 'confess').toLowerCase().trim();
  const kind = rawKind === 'menfess' ? 'menfess' : 'confess';
  const kindUpper = kind.toUpperCase();
  const badgeText = `${kindUpper} ANONIM`;
  const maxMessages = Math.max(1, Number(options.maxMessages) || 25);

  const width = 1024;
  const height = 580;
  const stripY = 26;
  const stripH = height - 52;
  const leftX = 34;
  const stripW = 468;
  const rightX = 522;

  const ovalCx = leftX + stripW / 2;
  const ovalCy = stripY + Math.round(stripH * 0.49);

  const dateLabel = new Date().toLocaleDateString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  const leftTextX = rightX + 42;
  const rightEdgeX = rightX + stripW - 42;
  const cardCenterX = rightX + stripW / 2;

  const mainLine1 = 'Seseorang telah melakukan';
  const mainLine2 = `${kind} kepadamu,`;
  const mainLine3 = 'yuk intip pesannya.';

  const svg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="cfOuterBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#281C26" />
      <stop offset="48%" stop-color="#1B1522" />
      <stop offset="100%" stop-color="#352534" />
    </linearGradient>
    <radialGradient id="cfCandleGlow" cx="22%" cy="20%" r="58%">
      <stop offset="0%" stop-color="#E7A977" stop-opacity="0.30" />
      <stop offset="52%" stop-color="#A855F7" stop-opacity="0.14" />
      <stop offset="100%" stop-color="#000000" stop-opacity="0" />
    </radialGradient>
    <radialGradient id="cfPlumGlow" cx="84%" cy="84%" r="52%">
      <stop offset="0%" stop-color="#9333EA" stop-opacity="0.26" />
      <stop offset="100%" stop-color="#000000" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="cfBlackStrip" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1B161E" />
      <stop offset="52%" stop-color="#111014" />
      <stop offset="100%" stop-color="#1E1821" />
    </linearGradient>
    <radialGradient id="cfDarkMist" cx="50%" cy="48%" r="48%">
      <stop offset="0%" stop-color="#C084FC" stop-opacity="0.26" />
      <stop offset="48%" stop-color="#E7A977" stop-opacity="0.14" />
      <stop offset="100%" stop-color="#000000" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="cfCreamStrip" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FAF6EE" />
      <stop offset="55%" stop-color="#F4EEE3" />
      <stop offset="100%" stop-color="#ECE3D5" />
    </linearGradient>
    <radialGradient id="cfCreamWarm" cx="82%" cy="14%" r="58%">
      <stop offset="0%" stop-color="#FDE6C4" stop-opacity="0.62" />
      <stop offset="100%" stop-color="#F4EEE3" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="cfEnvBody" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FAF5EC" />
      <stop offset="100%" stop-color="#E6DAC9" />
    </linearGradient>
    <linearGradient id="cfEnvFlap" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#EFE5D6" />
      <stop offset="100%" stop-color="#DCCCB8" />
    </linearGradient>
    <radialGradient id="cfSealGrad" cx="38%" cy="32%" r="68%">
      <stop offset="0%" stop-color="#C084FC" />
      <stop offset="52%" stop-color="#7E22CE" />
      <stop offset="100%" stop-color="#4C1D95" />
    </radialGradient>
    <filter id="cfStripShadow" x="-10%" y="-8%" width="122%" height="122%">
      <feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#090609" flood-opacity="0.56" />
    </filter>
    <filter id="cfBlurSoft" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="12" />
    </filter>
    <filter id="cfBlurTiny" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="1.3" />
    </filter>
    <filter id="cfGrain" x="0%" y="0%" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="11" result="n" />
      <feColorMatrix type="saturate" values="0" in="n" result="g" />
      <feComponentTransfer in="g">
        <feFuncA type="linear" slope="0.05" />
      </feComponentTransfer>
    </filter>
    <clipPath id="cfOvalClip">
      <ellipse cx="${ovalCx}" cy="${ovalCy}" rx="128" ry="144" />
    </clipPath>
  </defs>

  <!-- Outer dreamy Sal Priadi twilight backdrop -->
  <rect width="${width}" height="${height}" fill="url(#cfOuterBg)" />
  <rect width="${width}" height="${height}" fill="url(#cfCandleGlow)" />
  <rect width="${width}" height="${height}" fill="url(#cfPlumGlow)" />

  <!-- Dual side-by-side photostrips: matte charcoal black + warm archival cream -->
  <g filter="url(#cfStripShadow)">
    <rect x="${leftX}" y="${stripY}" width="${stripW}" height="${stripH}" rx="2" fill="url(#cfBlackStrip)" />
    <rect x="${rightX}" y="${stripY}" width="${stripW}" height="${stripH}" rx="2" fill="url(#cfCreamStrip)" />
    <rect x="${rightX}" y="${stripY}" width="${stripW}" height="${stripH}" rx="2" fill="url(#cfCreamWarm)" />
  </g>

  <!-- Delicate archival hairline inset borders -->
  <rect x="${leftX + 12}" y="${stripY + 12}" width="${stripW - 24}" height="${stripH - 24}" fill="none" stroke="#F5EBE0" stroke-opacity="0.14" stroke-width="0.9" />
  <rect x="${rightX + 12}" y="${stripY + 12}" width="${stripW - 24}" height="${stripH - 24}" fill="none" stroke="#4C1D95" stroke-opacity="0.16" stroke-width="0.9" />

  <!-- Center strip seam shadow -->
  <line x1="511" y1="${stripY + 8}" x2="511" y2="${stripY + stripH - 8}" stroke="#000000" stroke-opacity="0.35" stroke-width="1.2" />

  <!-- ===== LEFT STRIP (Matte Charcoal Velvet — Poetic Mystery Frame) ===== -->
  <text x="${ovalCx}" y="${stripY + 46}" text-anchor="middle" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="22" font-weight="700" fill="#F5EBE0" letter-spacing="0.4">✦ Neara Bot ✦</text>

  <!-- Scattered Sal Priadi poetic margin words -->
  <text x="${leftX + 36}" y="${stripY + 104}" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="16" fill="#E7E5E4" fill-opacity="0.72">diam</text>
  <text x="${leftX + stripW - 36}" y="${stripY + 104}" text-anchor="end" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="16" fill="#E7E5E4" fill-opacity="0.72">ada</text>
  <text x="${leftX + 32}" y="${stripY + 276}" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="15.5" fill="#E7E5E4" fill-opacity="0.62">rasa</text>
  <text x="${leftX + stripW - 32}" y="${stripY + 276}" text-anchor="end" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="15.5" fill="#E7E5E4" fill-opacity="0.62">yang</text>
  <text x="${leftX + 38}" y="${stripY + 420}" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="15.5" fill="#E7E5E4" fill-opacity="0.68">tak</text>
  <text x="${leftX + stripW - 38}" y="${stripY + 420}" text-anchor="end" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="15.5" fill="#E7E5E4" fill-opacity="0.68">terucap</text>

  <!-- Dreamy blurred bokeh backdrop inside oval frame -->
  <g clip-path="url(#cfOvalClip)">
    <rect x="${ovalCx - 140}" y="${ovalCy - 156}" width="280" height="312" fill="#1C1524" />
    <ellipse cx="${ovalCx - 38}" cy="${ovalCy - 56}" rx="94" ry="86" fill="#A855F7" fill-opacity="0.34" filter="url(#cfBlurSoft)" />
    <ellipse cx="${ovalCx + 52}" cy="${ovalCy + 42}" rx="88" ry="82" fill="#E7A977" fill-opacity="0.28" filter="url(#cfBlurSoft)" />
    <ellipse cx="${ovalCx}" cy="${ovalCy + 8}" rx="110" ry="110" fill="url(#cfDarkMist)" />

    <!-- Soft bokeh light dots -->
    <g filter="url(#cfBlurTiny)">
      <circle cx="${ovalCx - 66}" cy="${ovalCy - 88}" r="5.5" fill="#FDE6C4" fill-opacity="0.62" />
      <circle cx="${ovalCx + 74}" cy="${ovalCy - 68}" r="4.2" fill="#E9D5FF" fill-opacity="0.58" />
      <circle cx="${ovalCx - 82}" cy="${ovalCy + 74}" r="3.6" fill="#E9D5FF" fill-opacity="0.48" />
      <circle cx="${ovalCx + 68}" cy="${ovalCy + 90}" r="5" fill="#FDE6C4" fill-opacity="0.45" />
    </g>

    <!-- Anonymous floating wax-sealed envelope (slightly tilted, poetic 35mm feel) -->
    <g transform="translate(${ovalCx}, ${ovalCy - 2}) rotate(-6)">
      <!-- Cast soft shadow -->
      <rect x="-86" y="-50" width="172" height="114" rx="10" fill="#000000" fill-opacity="0.42" transform="translate(5, 10)" />
      <!-- Envelope body -->
      <rect x="-86" y="-54" width="172" height="112" rx="9" fill="url(#cfEnvBody)" stroke="#F8F5EE" stroke-opacity="0.6" stroke-width="1.2" />
      <!-- Subtle folded bottom triangle lines -->
      <path d="M -83 55 L 0 -2 L 83 55" fill="none" stroke="#C7B6A0" stroke-width="1.5" stroke-opacity="0.7" />
      <!-- Top envelope flap -->
      <path d="M -84 -51 L 0 12 L 84 -51 Z" fill="url(#cfEnvFlap)" stroke="#C7B6A0" stroke-width="1.1" stroke-opacity="0.65" />
      <!-- Delicate postal lines -->
      <line x1="-66" y1="36" x2="-36" y2="36" stroke="#B6A38C" stroke-width="1.2" stroke-opacity="0.55" />
      <line x1="-66" y1="43" x2="-46" y2="43" stroke="#B6A38C" stroke-width="1" stroke-opacity="0.4" />
      <!-- Glowing violet wax heart seal -->
      <circle cx="0" cy="10" r="24" fill="#A855F7" fill-opacity="0.24" />
      <circle cx="0" cy="10" r="19" fill="url(#cfSealGrad)" stroke="#F5EBE0" stroke-opacity="0.45" stroke-width="1.2" />
      <path d="M 0 18.5 C -1 18.5 -10 12.2 -10 6.8 C -10 3.2 -7.2 0.8 -4 0.8 C -2.1 0.8 -0.7 1.8 0 3.2 C 0.7 1.8 2.1 0.8 4 0.8 C 7.2 0.8 10 3.2 10 6.8 C 10 12.2 1 18.5 0 18.5 Z" fill="#FAF5FF" fill-opacity="0.96" />
    </g>

    <!-- Subtle caption inside bottom of oval -->
    <text x="${ovalCx}" y="${ovalCy + 108}" text-anchor="middle" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="14" fill="#F5EBE0" fill-opacity="0.82">dari seseorang</text>
  </g>

  <!-- Iconic Sal Priadi hand-drawn scribbled oval frame -->
  ${buildScribbledOvalSvg(ovalCx, ovalCy, 134, 150, '#F5EBE0', 4)}

  <!-- Tiny stars flanking bottom footer on black strip -->
  <g fill="#E9D5FF" opacity="0.78">
    <path d="M ${leftX + 82} ${stripY + stripH - 58} L ${leftX + 85} ${stripY + stripH - 50} L ${leftX + 93} ${stripY + stripH - 47} L ${leftX + 85} ${stripY + stripH - 44} L ${leftX + 82} ${stripY + stripH - 36} L ${leftX + 79} ${stripY + stripH - 44} L ${leftX + 71} ${stripY + stripH - 47} L ${leftX + 79} ${stripY + stripH - 50} Z" />
    <circle cx="${leftX + stripW - 84}" cy="${stripY + stripH - 52}" r="2.2" />
    <circle cx="${leftX + stripW - 68}" cy="${stripY + stripH - 40}" r="1.4" />
  </g>

  <text x="${ovalCx}" y="${stripY + stripH - 48}" text-anchor="middle" font-family="Liberation Serif, DejaVu Serif, serif" font-weight="700" font-size="25" fill="#FAF5FF" letter-spacing="0.4">Foto Kita Blur</text>
  <path d="M ${ovalCx - 48} ${stripY + stripH - 28} Q ${ovalCx - 16} ${stripY + stripH - 40} ${ovalCx + 10} ${stripY + stripH - 26} T ${ovalCx + 50} ${stripY + stripH - 32}" fill="none" stroke="#E9D5FF" stroke-width="1.8" stroke-linecap="round" />

  <!-- ===== RIGHT STRIP (Warm Archival Cream — Greeting & Confess Notice) ===== -->
  <text x="${cardCenterX}" y="${stripY + 46}" text-anchor="middle" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="21" font-weight="700" fill="#1E1528" letter-spacing="0.3">✦ Rahasia · Anonim ✦</text>

  <!-- Minimal top pill badge -->
  <rect x="${leftTextX}" y="${stripY + 96}" width="174" height="32" rx="16" fill="#2E103B" />
  <circle cx="${leftTextX + 18}" cy="${stripY + 112}" r="3.8" fill="#E9D5FF" />
  <text x="${leftTextX + 32}" y="${stripY + 116.5}" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="11.5" font-weight="700" fill="#FAF5FF" letter-spacing="1.2">${escapeXml(badgeText)}</text>

  <!-- Subtle edition number on the right -->
  <text x="${rightEdgeX}" y="${stripY + 117}" text-anchor="end" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="11.5" fill="#6B5E62">01 / ${maxMessages}</text>

  <!-- Warm poetic greeting -->
  <text x="${leftTextX}" y="${stripY + 178}" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="23" fill="#6B21A8">Halo, ada pesan untukmu…</text>

  <!-- Requested core confess/menfess copy with crisp hierarchy -->
  <text x="${leftTextX}" y="${stripY + 236}" font-family="Liberation Serif, DejaVu Serif, serif" font-weight="700" font-size="31" fill="#1A1520" letter-spacing="-0.4">${escapeXml(mainLine1)}</text>
  <text x="${leftTextX}" y="${stripY + 278}" font-family="Liberation Serif, DejaVu Serif, serif" font-weight="700" font-size="31" fill="#4C1D95" letter-spacing="-0.4">${escapeXml(mainLine2)}</text>
  <text x="${leftTextX}" y="${stripY + 320}" font-family="Liberation Serif, DejaVu Serif, serif" font-weight="700" font-size="31" fill="#1A1520" letter-spacing="-0.4">${escapeXml(mainLine3)}</text>

  <!-- Delicate ink underline flourish -->
  <path d="M ${leftTextX} ${stripY + 340} Q ${leftTextX + 86} ${stripY + 332} ${leftTextX + 168} ${stripY + 342} T ${leftTextX + 264} ${stripY + 336}" fill="none" stroke="#9333EA" stroke-opacity="0.55" stroke-width="1.6" stroke-linecap="round" />

  <!-- Privacy assurance note -->
  <text x="${leftTextX}" y="${stripY + 378}" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="14.5" fill="#4B434A">Identitas pengirim dirahasiakan sepenuhnya.</text>
  <text x="${leftTextX}" y="${stripY + 402}" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="14.5" fill="#6B5E62">Cukup balas chat ini tanpa perintah apa pun.</text>

  <!-- Subtle bottom divider & footer -->
  <line x1="${leftTextX}" y1="${stripY + stripH - 78}" x2="${rightEdgeX}" y2="${stripY + stripH - 78}" stroke="#1E1528" stroke-opacity="0.16" stroke-width="1.2" />

  <!-- Tiny plum sparkle accent -->
  <path d="M ${rightEdgeX - 8} ${stripY + stripH - 122} L ${rightEdgeX - 5} ${stripY + stripH - 114} L ${rightEdgeX + 3} ${stripY + stripH - 111} L ${rightEdgeX - 5} ${stripY + stripH - 108} L ${rightEdgeX - 8} ${stripY + stripH - 100} L ${rightEdgeX - 11} ${stripY + stripH - 108} L ${rightEdgeX - 19} ${stripY + stripH - 111} L ${rightEdgeX - 11} ${stripY + stripH - 114} Z" fill="#7E22CE" fill-opacity="0.45" />

  <text x="${leftTextX}" y="${stripY + stripH - 46}" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="14" font-weight="700" fill="#1A1520">Neara Bot</text>
  <text x="${leftTextX + 74}" y="${stripY + stripH - 46}" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="14" fill="#6B5E62">· Dekat Meski Jauh</text>
  <text x="${rightEdgeX}" y="${stripY + stripH - 46}" text-anchor="end" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="11.5" fill="#6B5E62">${escapeXml(dateLabel)}</text>

  <!-- Subtle 35mm paper grain over entire composition -->
  <rect width="${width}" height="${height}" fill="#808080" filter="url(#cfGrain)" opacity="0.42" pointer-events="none" />
</svg>
  `;

  const finalSvg = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(finalSvg)).png({ compressionLevel: 8 }).toBuffer();
}

module.exports = {
  AURA_THEMES,
  VALID_EVENT_TYPES,
  resolveAuraRole,
  getAuraTheme,
  fetchUserAvatarUrl,
  resolveAvatarDataUrl,
  renderEventCard,
  renderProfileCard,
  renderConfessCard,
  markGroupEventSent,
  wasGroupEventRecentlySent,
  escapeXml,
  truncateText,
  buildWavingStickmanMarkup,
  buildAuraDefs,
  buildAuraAvatarMarkup,
  buildDoveSvg,
  buildScribbledOvalSvg,
  buildAlkateriSeaLayer,
};
