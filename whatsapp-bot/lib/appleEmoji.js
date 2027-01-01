'use strict';

/**
 * lib/appleEmoji.js — Apple / iPhone Color Emoji Injector for Sharp SVG->PNG/WebP Canvases
 * Fetches real Apple Color Emoji PNGs (64px) from jsDelivr (emoji-datasource-apple),
 * caches them in memory & on disk (whatsapp-bot/temp/emoji-cache/), and replaces emoji
 * runs inside SVG <text> elements with inline base64 <image> elements positioned cleanly.
 */

const fs = require('fs');
const path = require('path');
const config = require('../config');

const APPLE_CDN_BASE = 'https://cdn.jsdelivr.net/npm/emoji-datasource-apple@15.1.2/img/apple/64';
const CACHE_DIR = path.join(config.paths.temp || path.join(__dirname, '..', 'temp'), 'emoji-cache');

// In-memory cache: codepointKey -> data URI string | null (null = known miss)
const memoryCache = new Map();

// Matches full emoji sequences (flags, keycaps, ZWJ sequences, skin tones, Extended_Pictographic)
// Intentionally excludes plain digits/ASCII/#/*/checkmarks like U+2713.
const EMOJI_SEQUENCE_RE =
  /(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*))/gu;

function ensureCacheDir() {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function unescapeXml(str) {
  return String(str || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function hasEmoji(text) {
  if (!text) return false;
  EMOJI_SEQUENCE_RE.lastIndex = 0;
  return EMOJI_SEQUENCE_RE.test(String(text));
}

function emojiToCodepoints(emoji, { stripFe0f = false } = {}) {
  const cps = [];
  for (const ch of String(emoji)) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    if (stripFe0f && cp === 0xfe0f) continue;
    cps.push(cp.toString(16));
  }
  return cps.join('-');
}

async function fetchAppleEmojiDataUri(emoji) {
  const fullKey = emojiToCodepoints(emoji, { stripFe0f: false });
  const strippedKey = emojiToCodepoints(emoji, { stripFe0f: true });
  if (!fullKey) return null;

  if (memoryCache.has(fullKey)) return memoryCache.get(fullKey);
  if (memoryCache.has(strippedKey)) return memoryCache.get(strippedKey);

  const candidates = fullKey === strippedKey ? [fullKey] : [fullKey, strippedKey];

  ensureCacheDir();

  // 1. Check disk cache first
  for (const key of candidates) {
    const diskPath = path.join(CACHE_DIR, `${key}.png`);
    if (fs.existsSync(diskPath)) {
      try {
        const buf = fs.readFileSync(diskPath);
        if (buf.length > 50) {
          const uri = `data:image/png;base64,${buf.toString('base64')}`;
          memoryCache.set(fullKey, uri);
          memoryCache.set(key, uri);
          return uri;
        }
      } catch {
        // Ignore corrupt cache file and re-fetch
      }
    }
  }

  // 2. Fetch from Apple emoji CDN (try exact, then without FE0F)
  for (const key of candidates) {
    try {
      const res = await fetch(`${APPLE_CDN_BASE}/${key}.png`, {
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 50) continue;
      const diskPath = path.join(CACHE_DIR, `${key}.png`);
      try {
        fs.writeFileSync(diskPath, buf);
      } catch {
        // Non-fatal disk write failure
      }
      const uri = `data:image/png;base64,${buf.toString('base64')}`;
      memoryCache.set(fullKey, uri);
      memoryCache.set(key, uri);
      return uri;
    } catch {
      // Try fallback candidate
    }
  }

  memoryCache.set(fullKey, null);
  return null;
}

// Exact advance widths measured from DejaVu Sans @ 100px in librsvg/sharp
const DEJAVU_WIDTH_500 = {
  ' ': 0.318, '!': 0.40, '"': 0.46, '#': 0.84, '$': 0.64, '%': 0.95, '&': 0.78, "'": 0.28,
  '(': 0.39, ')': 0.39, '*': 0.50, '+': 0.84, ',': 0.32, '-': 0.36, '.': 0.30, '/': 0.34,
  '0': 0.64, '1': 0.64, '2': 0.64, '3': 0.64, '4': 0.64, '5': 0.64, '6': 0.64, '7': 0.64, '8': 0.64, '9': 0.64,
  ':': 0.34, ';': 0.34, '<': 0.84, '=': 0.84, '>': 0.84, '?': 0.53, '@': 1.00,
  'A': 0.68, 'B': 0.69, 'C': 0.70, 'D': 0.77, 'E': 0.63, 'F': 0.58, 'G': 0.78, 'H': 0.75,
  'I': 0.30, 'J': 0.30, 'K': 0.66, 'L': 0.56, 'M': 0.86, 'N': 0.75, 'O': 0.79, 'P': 0.60,
  'Q': 0.79, 'R': 0.70, 'S': 0.64, 'T': 0.61, 'U': 0.73, 'V': 0.68, 'W': 0.99, 'X': 0.69,
  'Y': 0.61, 'Z': 0.69,
  '[': 0.39, '\\': 0.34, ']': 0.39, '_': 0.50, '`': 0.50,
  'a': 0.61, 'b': 0.64, 'c': 0.55, 'd': 0.64, 'e': 0.62, 'f': 0.35, 'g': 0.64, 'h': 0.63,
  'i': 0.28, 'j': 0.28, 'k': 0.58, 'l': 0.28, 'm': 0.97, 'n': 0.63, 'o': 0.61, 'p': 0.64,
  'q': 0.64, 'r': 0.41, 's': 0.52, 't': 0.39, 'u': 0.63, 'v': 0.59, 'w': 0.82, 'x': 0.59,
  'y': 0.59, 'z': 0.53,
  '…': 1.00, '·': 0.32, '•': 0.42, '✓': 0.78, '–': 0.50, '—': 1.00,
};

const DEJAVU_WIDTH_800 = {
  ' ': 0.34, 'a': 0.67, 'b': 0.71, 'c': 0.59, 'd': 0.71, 'e': 0.67, 'f': 0.43, 'g': 0.71,
  'h': 0.71, 'i': 0.34, 'j': 0.34, 'k': 0.67, 'l': 0.34, 'm': 1.04, 'n': 0.71, 'o': 0.68,
  'p': 0.71, 'q': 0.71, 'r': 0.49, 's': 0.59, 't': 0.47, 'u': 0.71, 'v': 0.65, 'w': 0.92,
  'x': 0.65, 'y': 0.65, 'z': 0.59,
  'A': 0.77, 'B': 0.76, 'C': 0.74, 'D': 0.83, 'E': 0.68, 'F': 0.64, 'G': 0.83, 'H': 0.83,
  'I': 0.37, 'J': 0.37, 'K': 0.76, 'L': 0.63, 'M': 0.99, 'N': 0.84, 'O': 0.85, 'P': 0.72,
  'Q': 0.85, 'R': 0.77, 'S': 0.72, 'T': 0.68, 'U': 0.81, 'V': 0.77, 'W': 1.10, 'X': 0.77,
  'Y': 0.72, 'Z': 0.73,
};

// Optical ratio matching iOS San Francisco + Apple Color Emoji balance against DejaVu Sans (cap=0.73)
const EMOJI_SCALE = 0.92;
const EMOJI_SIDE_PAD = 0.04;
const CAP_CENTER_OFFSET = 0.365; // exact measured center of capital 'H' above alphabetic baseline

function estimateTextRunWidth(str, fontSize, isBold = false, letterSpacing = 0) {
  let units = 0;
  const s = String(str || '');
  for (const ch of s) {
    if (isBold && DEJAVU_WIDTH_800[ch] !== undefined) {
      units += DEJAVU_WIDTH_800[ch];
    } else if (DEJAVU_WIDTH_500[ch] !== undefined) {
      units += DEJAVU_WIDTH_500[ch] * (isBold ? 1.11 : 1.0);
    } else if ((ch.codePointAt(0) || 0) > 0x2000) {
      units += EMOJI_SCALE + EMOJI_SIDE_PAD * 2;
    } else {
      units += isBold ? 0.67 : 0.60;
    }
  }
  const extraSpacing = Math.max(0, s.length - 1) * (Number(letterSpacing) || 0);
  return units * fontSize + extraSpacing;
}

function parseAttr(attrs, name, fallback = null) {
  const re = new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i');
  const m = attrs.match(re);
  return m ? m[1] : fallback;
}

function removeAttr(attrs, name) {
  return attrs.replace(new RegExp(`\\s*\\b${name}\\s*=\\s*["'][^"']*["']`, 'gi'), '');
}

function splitTextAndEmojis(decoded) {
  const segments = [];
  EMOJI_SEQUENCE_RE.lastIndex = 0;
  let lastIdx = 0;
  let match;
  while ((match = EMOJI_SEQUENCE_RE.exec(decoded)) !== null) {
    if (match.index > lastIdx) {
      segments.push({ type: 'text', value: decoded.slice(lastIdx, match.index) });
    }
    segments.push({ type: 'emoji', value: match[0] });
    lastIdx = match.index + match[0].length;
  }
  if (lastIdx < decoded.length) {
    segments.push({ type: 'text', value: decoded.slice(lastIdx) });
  }
  return segments;
}

/**
 * Replaces emoji characters inside every SVG <text> element with Apple Color Emoji PNG <image> nodes.
 * Uses exact measured DejaVu Sans glyph advances and optical sizing (0.92x font-size) centered
 * cleanly against cap-height so emojis feel balanced and never oversized or overlapping.
 */
async function injectAppleEmojisInSvg(svg) {
  const input = String(svg || '');
  if (!hasEmoji(input)) return input;

  // Collect all unique emojis inside <text>...</text> tags first
  const textTagRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  const uniqueEmojis = new Set();
  let scanMatch;
  while ((scanMatch = textTagRe.exec(input)) !== null) {
    const inner = scanMatch[2];
    if (/<tspan\b/i.test(inner)) continue; // Skip complex multi-tspan nodes
    const decoded = unescapeXml(inner);
    EMOJI_SEQUENCE_RE.lastIndex = 0;
    let em;
    while ((em = EMOJI_SEQUENCE_RE.exec(decoded)) !== null) {
      uniqueEmojis.add(em[0]);
    }
  }

  if (uniqueEmojis.size === 0) return input;

  // Fetch all needed Apple emojis in parallel (cached in memory + disk)
  const emojiMap = new Map();
  await Promise.all(
    [...uniqueEmojis].map(async (em) => {
      const uri = await fetchAppleEmojiDataUri(em);
      if (uri) emojiMap.set(em, uri);
    })
  );

  if (emojiMap.size === 0) return input;

  // Rewrite matching <text> elements into crisp <g> containing text runs + balanced Apple <image> icons
  return input.replace(textTagRe, (fullMatch, attrs, inner) => {
    if (/<tspan\b/i.test(inner)) return fullMatch;
    const decoded = unescapeXml(inner);
    const segments = splitTextAndEmojis(decoded);
    const hasResolvedEmoji = segments.some((s) => s.type === 'emoji' && emojiMap.has(s.value));
    if (!hasResolvedEmoji) return fullMatch;

    const x = parseFloat(parseAttr(attrs, 'x', '0')) || 0;
    const y = parseFloat(parseAttr(attrs, 'y', '0')) || 0;
    const fontSize = parseFloat(parseAttr(attrs, 'font-size', '20')) || 20;
    const anchor = String(parseAttr(attrs, 'text-anchor', 'start') || 'start').toLowerCase();
    const fontWeightRaw = String(parseAttr(attrs, 'font-weight', '400') || '400').toLowerCase();
    const isBold = fontWeightRaw === 'bold' || Number(fontWeightRaw) >= 600;
    const letterSpacing = parseFloat(parseAttr(attrs, 'letter-spacing', '0')) || 0;
    const domBaseline = String(parseAttr(attrs, 'dominant-baseline', 'alphabetic') || 'alphabetic').toLowerCase();
    const transform = parseAttr(attrs, 'transform', null);

    const emojiSize = fontSize * EMOJI_SCALE;
    const emojiPadX = fontSize * EMOJI_SIDE_PAD;
    const spaceW = estimateTextRunWidth(' ', fontSize, isBold, letterSpacing);

    // Measure every segment, explicitly tracking leading/trailing spaces so librsvg never collapses them
    const measured = segments.map((seg) => {
      if (seg.type === 'emoji' && emojiMap.has(seg.value)) {
        return { ...seg, width: emojiSize + emojiPadX * 2, isAppleImg: true };
      }
      const rawText = seg.value;
      const leadSpaces = (rawText.match(/^ +/) || [''])[0].length;
      const trailSpaces = rawText.trim().length > 0 ? (rawText.match(/ +$/) || [''])[0].length : 0;
      const coreText = rawText.trim();
      const coreW = coreText ? estimateTextRunWidth(coreText, fontSize, isBold, letterSpacing) : 0;
      const totalSegW = leadSpaces * spaceW + coreW + trailSpaces * spaceW;
      return {
        ...seg,
        coreText,
        leadPad: leadSpaces * spaceW,
        trailPad: trailSpaces * spaceW,
        width: totalSegW,
        isAppleImg: false,
      };
    });

    const totalW = measured.reduce((acc, s) => acc + s.width, 0);
    let cursorX = x;
    if (anchor === 'middle') cursorX = x - totalW / 2;
    else if (anchor === 'end') cursorX = x - totalW;

    // Center emoji vertically on the exact optical midline of capital letters (measured: -0.365 * fontSize)
    let emojiY = y - fontSize * CAP_CENTER_OFFSET - emojiSize / 2;
    if (domBaseline === 'central' || domBaseline === 'middle') {
      emojiY = y - emojiSize / 2;
    }

    const baseTextAttrs = removeAttr(
      removeAttr(removeAttr(removeAttr(attrs, 'x'), 'y'), 'text-anchor'),
      'transform'
    );

    const parts = [];
    for (const seg of measured) {
      if (seg.isAppleImg) {
        const uri = emojiMap.get(seg.value);
        parts.push(
          `<image href="${uri}" x="${(cursorX + emojiPadX).toFixed(1)}" y="${emojiY.toFixed(1)}" width="${emojiSize.toFixed(1)}" height="${emojiSize.toFixed(1)}" preserveAspectRatio="xMidYMid meet"/>`
        );
      } else if (seg.coreText) {
        parts.push(
          `<text x="${(cursorX + seg.leadPad).toFixed(1)}" y="${y}" text-anchor="start"${baseTextAttrs}>${escapeXml(seg.coreText)}</text>`
        );
      }
      cursorX += seg.width;
    }

    return transform ? `<g transform="${transform}">${parts.join('')}</g>` : `<g>${parts.join('')}</g>`;
  });
}

module.exports = {
  hasEmoji,
  emojiToCodepoints,
  estimateTextRunWidth,
  fetchAppleEmojiDataUri,
  injectAppleEmojisInSvg,
};
