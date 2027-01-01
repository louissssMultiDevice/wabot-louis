'use strict';

/**
 * plugins/entertainment/fakeMockupHelpers.js — Shared helpers for Neara Mockup Generators
 * (Fake iMessage, Fake IG/TT Story, Fake Threads, Fake X, Fake Notif).
 * Marked isHelper: true so PluginManager skips validation on this helper module.
 */

const dns = require('dns').promises;
const net = require('net');
const sharp = require('sharp');
const { getAttachedMedia, downloadMediaBuffer, unwrapContent, extractContextInfo: mediaExtractContextInfo } = require('../../lib/mediaInput');
const { toJid, normalizePhone } = require('../../lib/helpers');
const { injectAppleEmojisInSvg, estimateTextRunWidth } = require('../../lib/appleEmoji');
let defaultSettings = null;
try {
  defaultSettings = require('../../settings');
} catch {
  defaultSettings = null;
}

function getBotTimezone() {
  return (defaultSettings && defaultSettings.timezone) || process.env.BOT_TIMEZONE || 'Asia/Jakarta';
}

const FONT_FAMILY = 'DejaVu Sans, Arial, sans-serif';
const MAX_MEDIA_BYTES = 8 * 1024 * 1024;

function esc(str) {
  return String(str || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getInitials(name) {
  const parts = String(name || 'N')
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0] || 'N').slice(0, 2).toUpperCase();
}

function pickAvatarColor(name) {
  const palette = ['#0284c7', '#7c3aed', '#0f766e', '#db2777', '#ea580c', '#4f46e5', '#059669'];
  let hash = 0;
  for (const ch of String(name || '')) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[hash % palette.length];
}

function wrapByWidth(text, maxWidthPx, fontSize, isBold = false, maxLines = 12) {
  const rawParagraphs = String(text || '').split(/\r?\n/);
  const out = [];
  for (const para of rawParagraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      if (out.length > 0 && out.length < maxLines) out.push('');
      continue;
    }
    let cur = '';
    for (const w of words) {
      const candidate = cur ? `${cur} ${w}` : w;
      if (estimateTextRunWidth(candidate, fontSize, isBold) <= maxWidthPx) {
        cur = candidate;
      } else {
        if (cur) {
          out.push(cur);
          if (out.length >= maxLines) break;
        }
        // Hard-split extremely long unbroken words
        if (estimateTextRunWidth(w, fontSize, isBold) > maxWidthPx) {
          let chunk = '';
          for (const ch of w) {
            if (estimateTextRunWidth(chunk + ch, fontSize, isBold) <= maxWidthPx) {
              chunk += ch;
            } else {
              out.push(chunk);
              if (out.length >= maxLines) break;
              chunk = ch;
            }
          }
          cur = chunk;
        } else {
          cur = w;
        }
      }
      if (out.length >= maxLines) break;
    }
    if (cur && out.length < maxLines) out.push(cur);
    if (out.length >= maxLines) break;
  }
  return out.length > 0 ? out : [''];
}

function formatCurrentTimeHHMM(timezone = getBotTimezone()) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    let hh = parts.find((p) => p.type === 'hour')?.value || '00';
    const mm = parts.find((p) => p.type === 'minute')?.value || '00';
    if (hh === '24') hh = '00';
    return `${hh.padStart(2, '0')}:${mm.padStart(2, '0')}`;
  } catch {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
}

function formatShortNumber(num) {
  const n = Math.max(0, Number(num) || 0);
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace('.', ',')} jt`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace('.', ',')} rb`;
  return String(Math.round(n));
}

function sanitizeHandle(raw, fallback = 'neara.user') {
  const clean = String(raw || '').trim().replace(/^@+/, '').replace(/\s+/g, '.').replace(/[^a-zA-Z0-9._-]/g, '');
  return (clean || fallback).slice(0, 24);
}

function isHttpUrl(raw) {
  const s = String(raw || '').trim();
  if (!/^https?:\/\/\S+$/i.test(s)) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function splitMockupArgs(rawText) {
  const s = String(rawText || '').trim();
  if (!s) return { delimiter: ',', parts: [] };
  const delimiter = s.includes('|') ? '|' : ',';
  const parts = s.split(delimiter).map((p) => p.trim());
  return { delimiter, parts };
}

function parseVerifiedToken(raw) {
  const low = String(raw || '').trim().toLowerCase();
  if (!low) return null;
  if (['centang', 'centang biru', 'biru', 'yes', 'ya', 'iya', 'y', 'v', 'verified', 'verify', 'true', 'on', 'cb', 'ceklist', 'ceklis'].includes(low)) {
    return true;
  }
  if (['gak', 'ga', 'gk', 'nggak', 'enggak', 'engga', 'tidak', 'no', 'n', 'false', 'off', 'polos', 'none', 'tanpa', 'tanpa centang', 'no centang', 'gak centang', 'ga centang'].includes(low)) {
    return false;
  }
  return null;
}

function parseThemeToken(raw) {
  const low = String(raw || '').trim().toLowerCase();
  if (['light', 'putih', 'terang'].includes(low)) return 'light';
  if (['dark', 'gelap', 'hitam'].includes(low)) return 'dark';
  return null;
}

function parseOrientationToken(raw) {
  const low = String(raw || '').trim().toLowerCase();
  if (!low) return null;
  if (['portrait', 'potrait', 'potret', 'vertikal', 'vertical', 'tegak', '9:16', '9/16'].includes(low)) {
    return 'portrait';
  }
  if (['landscape', 'landskap', 'lanskap', 'horizontal', 'mendatar', 'lebar', 'wide', '16:9', '16/9'].includes(low)) {
    return 'landscape';
  }
  return null;
}

function extractClockHHMM(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const cleaned = s.replace(/^(?:jam|pukul|pk\.?)\s*/i, '').trim();
  const m = cleaned.match(/^(\d{1,2})\s*[:.]\s*(\d{1,2})(?:\s*(wib|wita|wit|am|pm))?$/i);
  if (!m) return null;
  let hh = Number(m[1]);
  const mm = Number(m[2]);
  const meridiem = (m[3] || '').toLowerCase();
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || mm < 0 || mm > 59) return null;
  if (meridiem === 'am' || meridiem === 'pm') {
    if (hh < 1 || hh > 12) return null;
    if (meridiem === 'am') hh = hh === 12 ? 0 : hh;
    else hh = hh === 12 ? 12 : hh + 12;
  } else if (hh < 0 || hh > 23) {
    return null;
  }
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function looksLikeTimeLabel(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 24) return false;
  if (extractClockHHMM(s) !== null) return true;
  if (/^(?:sekarang|now|barusan|baru\s*saja|baru|tadi|kemarin|yesterday|hari\s*ini|today)$/i.test(s)) return true;
  if (/^\d{1,3}\s*(?:d|dtk|detik|s|sec|m|mnt|menit|min|j|jam|h|hr|hari|mg|mgg|minggu|w|bln|bulan|thn|tahun)(?:\s*lalu)?$/i.test(s)) return true;
  return false;
}

function isPrivateOrReservedIp(ip) {
  const clean = String(ip || '').toLowerCase().trim();
  if (!clean) return true;
  if (net.isIPv4(clean)) {
    const [a, b] = clean.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(clean)) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('::ffff:')) return isPrivateOrReservedIp(clean.slice(7));
    if (clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe80:')) return true;
    if (clean.startsWith('ff')) return true;
    return false;
  }
  return true;
}

async function isSafePublicUrl(rawUrl) {
  if (!isHttpUrl(rawUrl)) return false;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
  if (net.isIP(host)) return !isPrivateOrReservedIp(host);
  try {
    const records = await dns.lookup(host, { all: true });
    if (!records || records.length === 0) return false;
    return records.every((r) => !isPrivateOrReservedIp(r.address));
  } catch {
    return false;
  }
}

async function getAttachedImageBuffer(rawMessage) {
  try {
    const media = getAttachedMedia(rawMessage, ['image']);
    if (!media) return null;
    const buf = await downloadMediaBuffer(media, MAX_MEDIA_BYTES);
    return buf && buf.length > 0 ? buf : null;
  } catch {
    return null;
  }
}

async function bufferToRoundedDataUri(imgBuf, width, height, radius = 0) {
  const resized = await sharp(imgBuf)
    .rotate()
    .resize(width, height, { fit: 'cover', position: 'centre' })
    .png()
    .toBuffer();

  if (!radius) {
    return `data:image/png;base64,${resized.toString('base64')}`;
  }

  const mask = Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="${width}" height="${height}" rx="${radius}" ry="${radius}" fill="#fff"/></svg>`
  );
  const rounded = await sharp(resized)
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer();
  return `data:image/png;base64,${rounded.toString('base64')}`;
}

async function bufferToCircleAvatarDataUri(imgBuf, size = 128) {
  return bufferToRoundedDataUri(imgBuf, size, size, Math.round(size / 2));
}

async function fetchAvatarFromUrlDataUri(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!(await isSafePublicUrl(url))) return null;
  try {
    let currentUrl = url;
    for (let hops = 0; hops < 3; hops++) {
      const res = await fetch(currentUrl, {
        redirect: 'manual',
        signal: AbortSignal.timeout(4000),
        headers: { 'User-Agent': 'NearaBot/1.0' },
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) return null;
        const nextUrl = new URL(loc, currentUrl).toString();
        if (!(await isSafePublicUrl(nextUrl))) return null;
        currentUrl = nextUrl;
        continue;
      }
      if (!res.ok) return null;
      const contentType = String(res.headers.get('content-type') || '').toLowerCase();
      if (!contentType.startsWith('image/')) return null;
      const lenHeader = Number(res.headers.get('content-length') || 0);
      if (lenHeader > MAX_MEDIA_BYTES) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 100 || buf.length > MAX_MEDIA_BYTES) return null;
      return bufferToCircleAvatarDataUri(buf, 128);
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchWaAvatarDataUri(sock, jid) {
  if (!sock || !jid || typeof sock.profilePictureUrl !== 'function') return null;
  const modes = ['image', 'preview'];
  for (const mode of modes) {
    try {
      const url = await sock.profilePictureUrl(jid, mode);
      if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url)) continue;
      const res = await fetch(url, {
        signal: AbortSignal.timeout(4500),
        headers: { 'User-Agent': 'NearaBot/1.0' },
      });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 100 || buf.length > MAX_MEDIA_BYTES) continue;
      return bufferToCircleAvatarDataUri(buf, 160);
    } catch {
      // Try preview fallback or next candidate JID
    }
  }
  return null;
}

function extractContextInfo(rawMessage) {
  return mediaExtractContextInfo(rawMessage);
}

function extractQuotedImageBuffer(rawMessage) {
  const root = unwrapContent(rawMessage);
  if (!root) return null;
  const ctxInfo = mediaExtractContextInfo(rawMessage);
  if (ctxInfo?.quotedMessage) {
    const q = unwrapContent(ctxInfo.quotedMessage);
    if (q?.imageMessage) {
      return getAttachedMedia(rawMessage, ['image']);
    }
  }
  if (root.imageMessage) {
    return getAttachedMedia(rawMessage, ['image']);
  }
  return null;
}

async function resolveAvatarCandidates({ sock, rawMessage, ctxInfo }) {
  const seen = new Set();
  const candidates = [];
  const push = (jid) => {
    const clean = String(jid || '').trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    candidates.push(clean);
  };

  const mentioned = Array.isArray(ctxInfo?.mentionedJid) ? ctxInfo.mentionedJid[0] : null;
  const participantAlt = ctxInfo?.participantAlt || null;
  const participant = ctxInfo?.participant || null;
  const remoteJid = String(rawMessage?.key?.remoteJid || '').trim();

  // Order: explicit mention -> participantAlt -> quoted participant -> DM remoteJid (when replying)
  for (const raw of [mentioned, participantAlt, participant]) {
    if (!raw) continue;
    push(raw);
    if (!String(raw).endsWith('@lid')) {
      const normalized = normalizePhone(raw);
      if (normalized) push(toJid(normalized));
    }
  }

  // If replying inside a group and sender JID is @lid, resolve phone JID via groupMetadata too
  if (remoteJid.endsWith('@g.us') && sock && typeof sock.groupMetadata === 'function') {
    const lidCandidates = candidates.filter((c) => c.endsWith('@lid'));
    if (lidCandidates.length > 0) {
      try {
        const meta = await sock.groupMetadata(remoteJid);
        const participants = Array.isArray(meta?.participants) ? meta.participants : [];
        for (const lid of lidCandidates) {
          const hit = participants.find(
            (p) => p?.id === lid || p?.lid === lid
          );
          if (hit) {
            if (hit.jid) push(hit.jid);
            if (hit.phoneNumber) {
              const phone = normalizePhone(hit.phoneNumber);
              if (phone) push(toJid(phone));
            }
            if (hit.id && !hit.id.endsWith('@lid')) {
              push(hit.id);
            }
          }
        }
      } catch {
        // Ignore metadata failures and fall back to existing candidates
      }
    }
  }

  // In a 1-on-1 DM reply where participant isn't set, use the peer remoteJid
  if (ctxInfo?.quotedMessage && !participant && remoteJid.endsWith('@s.whatsapp.net')) {
    push(remoteJid);
  }

  return candidates;
}

async function resolveMockupAvatarDataUri({
  sock,
  rawMessage,
  avatarUrl = null,
  allowQuotedImageAsAvatar = false,
} = {}) {
  if (avatarUrl && isHttpUrl(avatarUrl)) {
    const fromUrl = await fetchAvatarFromUrlDataUri(avatarUrl);
    if (fromUrl) return fromUrl;
  }

  // If replying directly to a photo (or sending a photo caption) on avatar-only mockups like .fakei / .fakenotif
  if (allowQuotedImageAsAvatar && rawMessage) {
    const imgMedia = extractQuotedImageBuffer(rawMessage);
    if (imgMedia) {
      try {
        const buf = await downloadMediaBuffer(imgMedia, MAX_MEDIA_BYTES);
        if (Buffer.isBuffer(buf) && buf.length > 100) {
          return bufferToCircleAvatarDataUri(buf, 160);
        }
      } catch {
        // Fall through to WhatsApp profile picture lookup
      }
    }
  }

  const ctxInfo = extractContextInfo(rawMessage);
  if (ctxInfo && sock) {
    const candidates = await resolveAvatarCandidates({ sock, rawMessage, ctxInfo });
    for (const jid of candidates) {
      const dataUri = await fetchWaAvatarDataUri(sock, jid);
      if (dataUri) return dataUri;
    }
  }
  return null;
}

function renderAvatarSvg(cx, cy, r, name, avatarDataUri = null, borderColor = null) {
  const bg = pickAvatarColor(name);
  const border = borderColor ? `<circle cx="${cx}" cy="${cy}" r="${r + 2}" fill="none" stroke="${borderColor}" stroke-width="2.5"/>` : '';
  if (avatarDataUri) {
    return `${border}<image href="${avatarDataUri}" x="${cx - r}" y="${cy - r}" width="${r * 2}" height="${r * 2}" preserveAspectRatio="xMidYMid slice"/>`;
  }
  return `
    ${border}
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="${bg}"/>
    <text x="${cx}" y="${cy + 1}" text-anchor="middle" dominant-baseline="central" font-family="${FONT_FAMILY}" font-size="${Math.round(r * 0.78)}" font-weight="800" fill="#ffffff">${esc(getInitials(name))}</text>
  `;
}

function renderIosStatusBarSvg(width, textColor = '#f8fafc', timeStr = null) {
  const t = timeStr || formatCurrentTimeHHMM();
  return `
    <text x="38" y="34" font-family="${FONT_FAMILY}" font-size="17" font-weight="700" fill="${textColor}">${esc(t)}</text>
    <!-- Dynamic Island hint -->
    <rect x="${width / 2 - 58}" y="14" width="116" height="32" rx="16" fill="#000000"/>
    <!-- Signal bars -->
    <g fill="${textColor}" transform="translate(${width - 112}, 22)">
      <rect x="0" y="9" width="3.5" height="5" rx="1"/>
      <rect x="5.5" y="6.5" width="3.5" height="7.5" rx="1"/>
      <rect x="11" y="3.5" width="3.5" height="10.5" rx="1"/>
      <rect x="16.5" y="0" width="3.5" height="14" rx="1"/>
      <!-- Wifi arc -->
      <path d="M 31 12.5 a 1.8 1.8 0 1 0 3.6 0 a 1.8 1.8 0 1 0 -3.6 0 M 28.2 9.2 a 7 7 0 0 1 9.2 0 M 25.5 6.2 a 11 11 0 0 1 14.6 0" fill="none" stroke="${textColor}" stroke-width="2" stroke-linecap="round"/>
      <!-- Battery -->
      <rect x="47" y="1.5" width="24" height="12" rx="3.5" fill="none" stroke="${textColor}" stroke-width="1.5" stroke-opacity="0.75"/>
      <rect x="49.5" y="4" width="17" height="7" rx="1.5" fill="${textColor}"/>
      <rect x="72.5" y="5" width="2" height="5" rx="1" fill="${textColor}" opacity="0.6"/>
    </g>
  `;
}

function renderVerifiedBadgeSvg(x, y, size = 18, color = '#1d9bf0') {
  return `
    <g transform="translate(${x}, ${y})">
      <circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="${color}"/>
      <path d="M ${(size * 0.28).toFixed(1)} ${(size * 0.52).toFixed(1)} L ${(size * 0.44).toFixed(1)} ${(size * 0.68).toFixed(1)} L ${(size * 0.74).toFixed(1)} ${(size * 0.34).toFixed(1)}" fill="none" stroke="#ffffff" stroke-width="${(size * 0.13).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>
    </g>
  `;
}

async function svgToPngWithAppleEmoji(svg) {
  const enriched = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(enriched)).png().toBuffer();
}

module.exports = {
  isHelper: true,
  FONT_FAMILY,
  esc,
  getInitials,
  pickAvatarColor,
  wrapByWidth,
  formatCurrentTimeHHMM,
  getBotTimezone,
  extractClockHHMM,
  formatShortNumber,
  sanitizeHandle,
  isHttpUrl,
  splitMockupArgs,
  parseVerifiedToken,
  parseThemeToken,
  parseOrientationToken,
  looksLikeTimeLabel,
  getAttachedImageBuffer,
  bufferToRoundedDataUri,
  bufferToCircleAvatarDataUri,
  fetchAvatarFromUrlDataUri,
  fetchWaAvatarDataUri,
  extractContextInfo,
  resolveMockupAvatarDataUri,
  renderAvatarSvg,
  renderIosStatusBarSvg,
  renderVerifiedBadgeSvg,
  svgToPngWithAppleEmoji,
  estimateTextRunWidth,
};
