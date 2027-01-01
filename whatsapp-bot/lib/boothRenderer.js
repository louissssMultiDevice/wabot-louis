'use strict';

/**
 * Creative-Studio Photobooth Renderer (.booth) powered by Sharp + layered SVG + pure-JS PDF 1.4 export.
 *
 * 4 Iconic Musician Art Directions:
 *   - alkateri   (ref 063502 — Premium) : Deep ocean pelagic light, god-rays, caustic ripples, stepped creased paper collage
 *                                         (EXACTLY 1 "alkateri" & 1 "kontemplasi" label across entire canvas)
 *   - hindia     (ref 063758 — Member)  : Experimental alt-rock editorial zine, mixed-font brutalist typography,
 *                                         silver-halide film grading, oxblood accent, layered sweeping doves & grain
 *   - salpriadi  (ref 063938 — Owner)   : Dreamy poetic 35mm cinema dual strips (espresso velvet & warm cream),
 *                                         hand-drawn ink scribbled ovals, poetic margin stanzas, SUBTLE blur on photos 3–4
 *   - rumahsakit (ref 064404 — Admin)   : Loud Y2K promotional gig campaign zine — layered halftone, starburst stickers,
 *                                         chrome pill, giant extruded wordmark, barcode, pixel blocks, CD & lens flare
 *
 * Also renders the Instagram follow requirement canvas card for non-admin/non-owner users:
 *   - Owner IG: @bukhrrhndi
 *   - Bot IG:   @nearahost.id
 */

const sharp = require('sharp');
const { injectAppleEmojisInSvg } = require('./appleEmoji');
const {
  AURA_THEMES,
  escapeXml,
  truncateText,
  buildWavingStickmanMarkup,
} = require('./canvas');

const BOOTH_IG_ACCOUNTS = {
  owner: '@bukhrrhndi',
  bot: '@nearahost.id',
};

const BOOTH_STYLES = {
  alkateri: {
    key: 'alkateri',
    label: 'Alkateri',
    subtitle: 'kontemplasi',
    roleLabel: 'Premium Style',
    aura: AURA_THEMES.premium,
    aliases: ['alkateri', 'alk', 'kontemplasi', 'premium', 'sea', 'laut', '0635', '063502'],
  },
  hindia: {
    key: 'hindia',
    label: 'Hindia',
    subtitle: 'everything u are',
    roleLabel: 'Member Style',
    aura: AURA_THEMES.user,
    aliases: ['hindia', 'doves', 'dove', 'member', 'user', 'mono', 'monochrome', '0637', '063758'],
  },
  salpriadi: {
    key: 'salpriadi',
    label: 'Sal Priadi',
    subtitle: 'Foto Kita Blur',
    roleLabel: 'Owner Style',
    aura: AURA_THEMES.owner,
    aliases: ['salpriadi', 'sal', 'priadi', 'foto', 'fotokitablur', 'blur', 'photomatics', 'owner', '0639', '063938'],
  },
  rumahsakit: {
    key: 'rumahsakit',
    label: 'rumahsakit',
    subtitle: 'bunuh bunuhlah aku',
    roleLabel: 'Admin Style',
    aura: AURA_THEMES.admin,
    aliases: ['rumahsakit', 'rs', 'newpop', 'pop', 'y2k', 'halftone', 'admin', '0644', '064404'],
  },
};

function resolveBoothStyle(input) {
  const token = String(input || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!token) return null;
  for (const style of Object.values(BOOTH_STYLES)) {
    if (style.key === token || style.aliases.includes(token)) {
      return style.key;
    }
  }
  return null;
}

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/**
 * Prepare user photo buffers resized cleanly to slot aspect ratio with subtle musician color grading.
 * Supports optional per-slot manual transforms ({ zoom, offsetX, offsetY, rotate, flipX, brightness, saturation, blur }).
 * For Sal Priadi ("Foto Kita Blur"), applies a tasteful progressive subtle blur on photos 3 & 4 unless overridden.
 */
async function prepareSlotDataUrls(photoBuffers = [], slotW, slotH, styleKey = 'hindia', photoTransforms = []) {
  const targetW = Math.max(16, Math.round(slotW));
  const targetH = Math.max(16, Math.round(slotH));
  const results = [];

  for (let i = 0; i < photoBuffers.length; i++) {
    const item = photoBuffers[i];
    if (!item || !Buffer.isBuffer(item) || item.length === 0) {
      results.push(null);
      continue;
    }
    try {
      const meta = await sharp(item).metadata();
      if (!meta || !meta.width || !meta.height) {
        results.push(null);
        continue;
      }

      const tf = photoTransforms && photoTransforms[i] && typeof photoTransforms[i] === 'object' ? photoTransforms[i] : null;
      const zoom = tf ? clampNum(tf.zoom, 1, 3.2, 1) : 1;
      const offsetX = tf ? clampNum(tf.offsetX, -100, 100, 0) : 0;
      const offsetY = tf ? clampNum(tf.offsetY, -100, 100, 0) : 0;
      const rotateDeg = tf ? clampNum(tf.rotate, -180, 180, 0) : 0;
      const flipX = Boolean(tf && tf.flipX);
      const customBrightness = tf && tf.brightness !== undefined && tf.brightness !== null ? clampNum(tf.brightness, 0.4, 1.8, 1) : null;
      const customSaturation = tf && tf.saturation !== undefined && tf.saturation !== null ? clampNum(tf.saturation, 0, 2.2, 1) : null;
      const customBlur = tf && tf.blur !== undefined && tf.blur !== null && tf.blur !== '' ? clampNum(tf.blur, 0, 10, null) : null;

      let pipe;
      const hasCustomGeom = tf && (zoom !== 1 || offsetX !== 0 || offsetY !== 0 || rotateDeg !== 0 || flipX);

      if (hasCustomGeom) {
        // Step 1: auto-orient, optional flip, optional rotate to a materialized buffer for accurate dimensions
        let prep = sharp(item).rotate();
        if (flipX) prep = prep.flop();
        if (rotateDeg !== 0) {
          prep = prep.rotate(rotateDeg, { background: { r: 17, g: 17, b: 17, alpha: 1 } });
        }
        const preppedBuf = await prep.png().toBuffer();
        const preppedMeta = await sharp(preppedBuf).metadata();
        const srcW = preppedMeta.width || targetW;
        const srcH = preppedMeta.height || targetH;

        // Step 2: cover-scale multiplied by zoom, ensuring scaled canvas >= targetW x targetH
        const coverScale = Math.max(targetW / srcW, targetH / srcH) * zoom;
        const scaledW = Math.max(targetW, Math.round(srcW * coverScale));
        const scaledH = Math.max(targetH, Math.round(srcH * coverScale));
        const maxShiftX = Math.max(0, scaledW - targetW);
        const maxShiftY = Math.max(0, scaledH - targetH);

        // offsetX = -100 shifts crop window left (shows left side); +100 shows right side
        const left = Math.min(maxShiftX, Math.max(0, Math.round((maxShiftX / 2) * (1 + offsetX / 100))));
        const top = Math.min(maxShiftY, Math.max(0, Math.round((maxShiftY / 2) * (1 + offsetY / 100))));

        pipe = sharp(preppedBuf)
          .resize(scaledW, scaledH, { fit: 'fill' })
          .extract({ left, top, width: targetW, height: targetH });
      } else {
        pipe = sharp(item)
          .rotate()
          .resize(targetW, targetH, { fit: 'cover', position: 'centre' });
      }

      // Signature subtle color grading per musician identity (scaled gently by manual sliders if provided)
      if (styleKey === 'salpriadi') {
        const b = 1.04 * (customBrightness !== null ? customBrightness : 1);
        const s = 0.88 * (customSaturation !== null ? customSaturation : 1);
        pipe = pipe.modulate({ brightness: b, saturation: s }).tint({ r: 248, g: 236, b: 224 });
        const blurAmt = customBlur !== null ? customBlur : i === 2 ? 1.45 : i >= 3 ? 2.65 : 0;
        if (blurAmt > 0.3) {
          pipe = pipe.blur(Math.max(0.3, blurAmt));
        }
      } else if (styleKey === 'hindia') {
        if (customBrightness !== null && customBrightness !== 1) {
          pipe = pipe.modulate({ brightness: customBrightness });
        }
        pipe = pipe.grayscale().linear(1.14, -10);
        if (customBlur !== null && customBlur > 0.3) {
          pipe = pipe.blur(customBlur);
        }
      } else if (styleKey === 'alkateri') {
        const b = 1.03 * (customBrightness !== null ? customBrightness : 1);
        const s = 1.08 * (customSaturation !== null ? customSaturation : 1);
        pipe = pipe.modulate({ brightness: b, saturation: s });
        if (customBlur !== null && customBlur > 0.3) {
          pipe = pipe.blur(customBlur);
        }
      } else if (styleKey === 'rumahsakit') {
        const b = 1.05 * (customBrightness !== null ? customBrightness : 1);
        const s = 1.2 * (customSaturation !== null ? customSaturation : 1);
        pipe = pipe.modulate({ brightness: b, saturation: s }).sharpen(0.8);
        if (customBlur !== null && customBlur > 0.3) {
          pipe = pipe.blur(customBlur);
        }
      }

      const pngBuf = await pipe.png({ compressionLevel: 7 }).toBuffer();
      results.push(`data:image/png;base64,${pngBuf.toString('base64')}`);
    } catch {
      results.push(null);
    }
  }
  return results;
}

/* ============================================================================
 * REUSABLE ARTISTIC VECTOR GENERATORS
 * ============================================================================ */

/**
 * Fountain-pen organic scribbled oval border (Sal Priadi "Foto Kita Blur").
 * Varied line weights & gentle asymmetry feel hand-drawn on darkroom prints.
 */
function buildArtisticScribbledOval(cx, cy, rx, ry, strokeColor = '#F5F0E6', seedOffset = 0) {
  const loops = [
    { rot: -3.6, sx: 1.0, sy: 1.0, sw: 2.35, op: 0.94, dx: 0, dy: 0 },
    { rot: 2.4, sx: 1.03, sy: 0.975, sw: 1.45, op: 0.78, dx: 1.5, dy: -1.4 },
    { rot: -1.3, sx: 0.978, sy: 1.028, sw: 1.25, op: 0.72, dx: -1.4, dy: 1.1 },
    { rot: 4.9, sx: 1.016, sy: 1.016, sw: 0.9, op: 0.52, dx: 0.6, dy: 1.8 },
    { rot: -5.4, sx: 1.024, sy: 0.99, sw: 0.7, op: 0.36, dx: -0.8, dy: -1.2 },
  ];

  const makePath = (idx) => {
    const s = idx + seedOffset;
    const pts = [];
    const steps = 18;
    for (let i = 0; i < steps; i++) {
      const ang = (i / steps) * Math.PI * 2;
      const wobX = Math.sin(s * 2.13 + ang * 3) * (rx * 0.036) + Math.cos(ang * 2 + s * 1.4) * (rx * 0.022);
      const wobY = Math.cos(s * 1.77 + ang * 4) * (ry * 0.038) + Math.sin(ang * 3 + s) * (ry * 0.02);
      pts.push([Math.cos(ang) * (rx + wobX), Math.sin(ang) * (ry + wobY)]);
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
 * Sculpted photographic-style silhouette dove with feathered wing gradients (Hindia "everything u are").
 */
function buildEditorialDove(x, y, scale, rotate, flipX = false, fillId = 'hinDoveGrad') {
  const sx = flipX ? -scale : scale;
  return `
    <g transform="translate(${x}, ${y}) rotate(${rotate}) scale(${sx}, ${scale})">
      <!-- Soft cast shadow -->
      <path d="M -8 6 C -26 -14 -42 -36 -50 -62 C -26 -46 -6 -28 6 -6 C 14 -14 26 -18 36 -14 C 30 -8 24 -2 18 4 C 30 6 44 10 56 18 C 36 22 18 22 2 16 C -14 26 -30 30 -44 26 C -30 18 -18 12 -8 6 Z" fill="#000000" fill-opacity="0.3" transform="translate(4, 6)" />
      <!-- Graceful raised wing + streamlined body -->
      <path d="M -10 2 C -28 -18 -44 -40 -52 -66 C -28 -50 -8 -32 4 -10 C 12 -18 24 -22 34 -18 C 28 -12 22 -6 16 0 C 28 2 42 6 54 14 C 34 18 16 18 0 12 C -16 22 -32 26 -46 22 C -32 14 -20 8 -10 2 Z" fill="url(#${fillId})" fill-opacity="0.97" />
      <!-- Delicate primary wing feather lines -->
      <path d="M -6 -6 C -20 -24 -34 -42 -45 -58" fill="none" stroke="#FFFFFF" stroke-opacity="0.72" stroke-width="1.35" stroke-linecap="round" />
      <path d="M -12 0 C -26 -15 -38 -29 -47 -41" fill="none" stroke="#FFFFFF" stroke-opacity="0.52" stroke-width="1.1" stroke-linecap="round" />
      <path d="M -16 5 C -27 -5 -36 -14 -44 -22" fill="none" stroke="#FFFFFF" stroke-opacity="0.36" stroke-width="0.95" stroke-linecap="round" />
      <path d="M 10 4 C 24 6 36 10 47 14" fill="none" stroke="#FFFFFF" stroke-opacity="0.48" stroke-width="1.05" stroke-linecap="round" />
    </g>
  `;
}

/**
 * Rich deep pelagic ocean background with volumetric god-rays, caustic ripples, surface reflections,
 * bokeh sparkle, bubbles, and sea foam (Alkateri "kontemplasi").
 */
function buildDeepOceanBackdrop(width, height, horizonRatio = 0.38) {
  const hy = Math.round(height * horizonRatio);
  const seaH = height - hy;

  // Volumetric underwater sunbeams fanning downwards from horizon center-left
  const rays = [
    { x1: width * 0.24, w1: 38, x2: width * 0.04, w2: 120, op: 0.14 },
    { x1: width * 0.42, w1: 52, x2: width * 0.28, w2: 165, op: 0.17 },
    { x1: width * 0.61, w1: 42, x2: width * 0.72, w2: 145, op: 0.13 },
    { x1: width * 0.78, w1: 28, x2: width * 0.96, w2: 110, op: 0.1 },
  ].map(
    (r) =>
      `<polygon points="${r.x1.toFixed(0)},${hy} ${(r.x1 + r.w1).toFixed(0)},${hy} ${(r.x2 + r.w2).toFixed(0)},${height} ${r.x2.toFixed(0)},${height}" fill="url(#alkGodRay)" opacity="${r.op}" />`
  );

  // Organic curved wave bands & shimmering water reflection highlights
  const waveBands = [];
  for (let i = 0; i < 18; i++) {
    const wy = hy + 6 + i * (seaH / 18);
    const amp = 6 + (i % 4) * 3.5;
    const freq = 0.22 + (i % 3) * 0.08;
    const op = Math.max(0.08, 0.42 - i * 0.018);
    const d = `M -24 ${wy.toFixed(1)} C ${(width * freq).toFixed(1)} ${(wy - amp).toFixed(1)}, ${(width * (0.55 + (i % 2) * 0.12)).toFixed(1)} ${(wy + amp).toFixed(1)}, ${(width + 24).toFixed(1)} ${(wy - amp * 0.35).toFixed(1)}`;
    waveBands.push(
      `<path d="${d}" fill="none" stroke="${i < 6 ? '#E0F7FA' : '#2DD4BF'}" stroke-opacity="${op.toFixed(2)}" stroke-width="${(1.4 + (i % 3) * 1.1).toFixed(1)}" />`
    );
  }

  // Shimmering specular water reflection dashes across the sea surface (063502 feel)
  const reflections = [];
  for (let i = 0; i < 42; i++) {
    const rx = (i * 89 + 23) % Math.max(40, width - 60);
    const ry = hy + 10 + ((i * 47 + 9) % Math.max(30, seaH - 28));
    const rw = 16 + (i % 5) * 14;
    const op = 0.14 + ((i * 17) % 34) / 100;
    reflections.push(
      `<rect x="${rx}" y="${ry}" width="${rw}" height="${(1.8 + (i % 3) * 0.8).toFixed(1)}" rx="2" fill="${i % 3 === 0 ? '#FFFFFF' : '#99F6E4'}" fill-opacity="${op.toFixed(2)}" />`
    );
  }

  // Horizon shimmer & deep water bokeh glints
  const sparkles = [];
  for (let i = 0; i < 78; i++) {
    const sx = (i * 97 + 19) % width;
    const sy = hy + 4 + ((i * 59 + 11) % Math.max(20, seaH - 10));
    const sr = i % 6 === 0 ? 4.4 : 1.1 + (i % 4) * 0.8;
    const op = i % 5 === 0 ? 0.62 : 0.18 + ((i * 19) % 44) / 100;
    sparkles.push(
      `<circle cx="${sx}" cy="${sy}" r="${sr.toFixed(1)}" fill="${i % 5 === 0 ? '#A7F3D0' : '#FFFFFF'}" fill-opacity="${op.toFixed(2)}" />`
    );
  }

  // Rising underwater micro-bubbles
  const bubbles = [];
  for (let i = 0; i < 22; i++) {
    const bx = (i * 113 + 31) % width;
    const by = hy + 30 + ((i * 71 + 17) % Math.max(40, seaH - 42));
    const br = 2.8 + (i % 4) * 2.2;
    bubbles.push(
      `<circle cx="${bx}" cy="${by}" r="${br.toFixed(1)}" fill="#E0F7FA" fill-opacity="0.1" stroke="#CCFBF1" stroke-opacity="0.4" stroke-width="1" />`
    );
  }

  return `
    <rect width="${width}" height="${height}" fill="url(#alkDeepOcean)" />
    <!-- Subtle sunlit sky reflection clouds -->
    <ellipse cx="${Math.round(width * 0.24)}" cy="${Math.round(hy * 0.42)}" rx="${Math.round(width * 0.34)}" ry="46" fill="#E0F7FA" fill-opacity="0.14" />
    <ellipse cx="${Math.round(width * 0.78)}" cy="${Math.round(hy * 0.56)}" rx="${Math.round(width * 0.28)}" ry="34" fill="#A5F3FC" fill-opacity="0.12" />
    <!-- Sunlit atmospheric horizon glow -->
    <ellipse cx="${Math.round(width * 0.48)}" cy="${hy}" rx="${Math.round(width * 0.62)}" ry="68" fill="url(#alkHorizonGlow)" />
    <rect x="0" y="${hy - 1.5}" width="${width}" height="3" fill="#E0F7FA" fill-opacity="0.62" />
    <!-- Volumetric underwater god-rays -->
    <g>${rays.join('')}</g>
    <!-- Layered organic wave ridges & specular reflections -->
    <g>${waveBands.join('')}</g>
    <g>${reflections.join('')}</g>
    <!-- Water reflection bokeh & rising micro-bubbles -->
    <g filter="url(#alkSoftGlow)">${sparkles.slice(0, 30).join('')}</g>
    <g>${sparkles.slice(30).join('')}</g>
    <g>${bubbles.join('')}</g>
    <!-- Translucent sea foam veil along bottom edge -->
    <ellipse cx="${Math.round(width * 0.16)}" cy="${height + 2}" rx="${Math.round(width * 0.3)}" ry="38" fill="#A5F3FC" fill-opacity="0.32" />
    <ellipse cx="${Math.round(width * 0.54)}" cy="${height + 8}" rx="${Math.round(width * 0.36)}" ry="32" fill="#E0F7FA" fill-opacity="0.26" />
    <ellipse cx="${Math.round(width * 0.88)}" cy="${height}" rx="${Math.round(width * 0.28)}" ry="36" fill="#67E8F9" fill-opacity="0.28" />
  `;
}

/**
 * Vector barcode graphic for Hindia archival stamp & rumahsakit gig ticket.
 */
function buildBarcodeSvg(x, y, w, h, color = '#FFFFFF', opacity = 0.72, seed = 3) {
  const bars = [];
  let cursor = x;
  let i = 0;
  while (cursor < x + w - 2) {
    const bw = ((i * 7 + seed) % 3 === 0 ? 3.2 : (i * 3 + seed) % 2 === 0 ? 1.8 : 1.0);
    const gap = ((i * 5 + seed) % 4 === 0 ? 2.8 : 1.5);
    bars.push(`<rect x="${cursor.toFixed(1)}" y="${y}" width="${bw}" height="${h}" fill="${color}" fill-opacity="${opacity}" />`);
    cursor += bw + gap;
    i++;
  }
  return `<g>${bars.join('')}</g>`;
}

/**
 * 8-point / 10-point jagged gig poster starburst sticker (rumahsakit).
 */
function buildStarburstSvg(cx, cy, outerR, innerR, points, fill, stroke = null) {
  const coords = [];
  for (let i = 0; i < points * 2; i++) {
    const ang = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
    const r = i % 2 === 0 ? outerR : innerR;
    coords.push(`${(cx + Math.cos(ang) * r).toFixed(1)},${(cy + Math.sin(ang) * r).toFixed(1)}`);
  }
  return `<polygon points="${coords.join(' ')}" fill="${fill}" ${stroke ? `stroke="${stroke}" stroke-width="1.8"` : ''} />`;
}

/**
 * Expressive pixel-art cluster for Y2K campaign poster (rumahsakit).
 */
function buildPixelCluster(x, y, cell, color, opacity = 0.9) {
  const pattern = [
    [0, 1, 1, 0, 1],
    [1, 1, 0, 1, 1],
    [1, 1, 1, 1, 0],
    [0, 1, 1, 1, 1],
  ];
  const rects = [];
  for (let r = 0; r < pattern.length; r++) {
    for (let c = 0; c < pattern[r].length; c++) {
      if (pattern[r][c]) {
        rects.push(`<rect x="${x + c * cell}" y="${y + r * cell}" width="${cell - 2}" height="${cell - 2}" fill="${color}" fill-opacity="${opacity}" />`);
      }
    }
  }
  return `<g>${rects.join('')}</g>`;
}

/**
 * Art-directed, musician-matched demo placeholder (shown only when previewing without user photos).
 * Renders 4 distinct editorial vector scenes per style (16 unique compositions total) with
 * proper depth, atmospheric lighting, and subtle photographic accents.
 */
function buildDemoSlotPlaceholder(slotId, x, y, w, h, styleKey, slotIndex, darkSlot = false) {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const idx = slotIndex % 4;
  const sc = Math.min(w / 360, h / 230);
  const f = (n) => Number(n).toFixed(1);

  const poseLabels = {
    alkateri: ['drift', 'horizon', 'tide', 'still'],
    hindia: ['intro', 'static', 'pulang', 'outro'],
    salpriadi: ['hangat', 'dekat', 'pelan blur', 'kabur'],
    rumahsakit: ['SIDE A', 'TRACK 02', 'VINYL', 'LIVE'],
  };
  const label = (poseLabels[styleKey] || poseLabels.hindia)[idx];

  // Progressive dreamy blur ONLY on Sal Priadi demo slots 3 & 4
  const blurFilterId = styleKey === 'salpriadi' && idx >= 2 ? `${slotId}Blur` : null;
  const blurStd = idx === 2 ? '1.0' : '1.55';

  const makeScene = () => {
    if (styleKey === 'salpriadi') {
      const warmInk = darkSlot ? '#FDE6C4' : '#3B1D54';
      const subInk = darkSlot ? '#E9D5FF' : '#6B21A8';
      const frameDefs = darkSlot
        ? `<linearGradient id="${slotId}Sky" x1="0%" y1="0%" x2="0%" y2="100%">
             <stop offset="0%" stop-color="#221730" />
             <stop offset="48%" stop-color="#4A2545" />
             <stop offset="78%" stop-color="#8B4850" />
             <stop offset="100%" stop-color="#261724" />
           </linearGradient>
           <radialGradient id="${slotId}Glow" cx="50%" cy="62%" r="55%">
             <stop offset="0%" stop-color="#F6B982" stop-opacity="0.58" />
             <stop offset="55%" stop-color="#C084FC" stop-opacity="0.16" />
             <stop offset="100%" stop-color="#000000" stop-opacity="0" />
           </radialGradient>`
        : `<linearGradient id="${slotId}Sky" x1="0%" y1="0%" x2="0%" y2="100%">
             <stop offset="0%" stop-color="#F5EDE3" />
             <stop offset="48%" stop-color="#E7D8EC" />
             <stop offset="78%" stop-color="#F3CBB0" />
             <stop offset="100%" stop-color="#DFCCB9" />
           </linearGradient>
           <radialGradient id="${slotId}Glow" cx="50%" cy="60%" r="56%">
             <stop offset="0%" stop-color="#FDBA74" stop-opacity="0.48" />
             <stop offset="55%" stop-color="#FFFFFF" stop-opacity="0.34" />
             <stop offset="100%" stop-color="#000000" stop-opacity="0" />
           </radialGradient>`;

      const defs = `${frameDefs}
        <filter id="${slotId}Bokeh" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="5.5" /></filter>
        <filter id="${slotId}Soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="2.4" /></filter>
        ${blurFilterId ? `<filter id="${blurFilterId}" x="-15%" y="-15%" width="130%" height="130%"><feGaussianBlur stdDeviation="${blurStd}" /></filter>` : ''}`;

      let art = '';
      if (idx === 0) {
        // Golden twilight rooftop with glowing crescent moon & soft city bokeh
        art = `
          <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${slotId}Sky)" />
          <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${slotId}Glow)" />
          <!-- Soft crescent moon -->
          <circle cx="${f(cx + 88 * sc)}" cy="${f(cy - 54 * sc)}" r="${f(22 * sc)}" fill="#FEF3C7" fill-opacity="0.16" filter="url(#${slotId}Bokeh)" />
          <path d="M ${f(cx + 90 * sc)} ${f(cy - 68 * sc)} A ${f(15 * sc)} ${f(15 * sc)} 0 1 0 ${f(cx + 102 * sc)} ${f(cy - 44 * sc)} A ${f(12 * sc)} ${f(12 * sc)} 0 1 1 ${f(cx + 90 * sc)} ${f(cy - 68 * sc)} Z" fill="#FEF3C7" fill-opacity="0.92" />
          <!-- Warm evening cloud veil -->
          <ellipse cx="${f(cx - 56 * sc)}" cy="${f(cy - 22 * sc)}" rx="${f(92 * sc)}" ry="${f(18 * sc)}" fill="#FCD9BD" fill-opacity="${darkSlot ? '0.16' : '0.42'}" filter="url(#${slotId}Soft)" />
          <ellipse cx="${f(cx + 38 * sc)}" cy="${f(cy + 2 * sc)}" rx="${f(76 * sc)}" ry="${f(14 * sc)}" fill="#E9D5FF" fill-opacity="${darkSlot ? '0.12' : '0.35'}" filter="url(#${slotId}Soft)" />
          <!-- Floating golden bokeh streetlamps -->
          <g filter="url(#${slotId}Bokeh)">
            <circle cx="${f(cx - 98 * sc)}" cy="${f(cy + 34 * sc)}" r="${f(16 * sc)}" fill="#FDBA74" fill-opacity="0.58" />
            <circle cx="${f(cx - 32 * sc)}" cy="${f(cy + 22 * sc)}" r="${f(22 * sc)}" fill="#FDE68A" fill-opacity="0.46" />
            <circle cx="${f(cx + 28 * sc)}" cy="${f(cy + 36 * sc)}" r="${f(19 * sc)}" fill="#F9A8D4" fill-opacity="0.44" />
            <circle cx="${f(cx + 92 * sc)}" cy="${f(cy + 26 * sc)}" r="${f(14 * sc)}" fill="#FDBA74" fill-opacity="0.55" />
          </g>
          <!-- Crisp tiny sparkles & distant stars -->
          <g fill="#FFF7ED" opacity="0.82">
            <circle cx="${f(cx - 102 * sc)}" cy="${f(cy - 48 * sc)}" r="${f(1.6 * sc)}" />
            <circle cx="${f(cx - 38 * sc)}" cy="${f(cy - 66 * sc)}" r="${f(1.2 * sc)}" />
            <circle cx="${f(cx + 18 * sc)}" cy="${f(cy - 44 * sc)}" r="${f(1.8 * sc)}" />
            <circle cx="${f(cx + 46 * sc)}" cy="${f(cy - 70 * sc)}" r="${f(1.1 * sc)}" />
          </g>
          <!-- Nostalgic silhouetted rooftop & glowing window dots -->
          <path d="M ${x} ${f(y + h)} L ${x} ${f(cy + 58 * sc)} L ${f(cx - 96 * sc)} ${f(cy + 58 * sc)} L ${f(cx - 96 * sc)} ${f(cy + 32 * sc)} L ${f(cx - 48 * sc)} ${f(cy + 32 * sc)} L ${f(cx - 48 * sc)} ${f(cy + 50 * sc)} L ${f(cx + 18 * sc)} ${f(cy + 50 * sc)} L ${f(cx + 18 * sc)} ${f(cy + 26 * sc)} L ${f(cx + 72 * sc)} ${f(cy + 26 * sc)} L ${f(cx + 72 * sc)} ${f(cy + 54 * sc)} L ${f(x + w)} ${f(cy + 46 * sc)} L ${f(x + w)} ${f(y + h)} Z" fill="${darkSlot ? '#140C1C' : '#3E2346'}" fill-opacity="0.92" />
          <!-- Tiny amber apartment windows -->
          <g fill="#FDE68A" fill-opacity="0.85">
            <rect x="${f(cx - 82 * sc)}" y="${f(cy + 44 * sc)}" width="${f(6 * sc)}" height="${f(8 * sc)}" rx="1" />
            <rect x="${f(cx - 68 * sc)}" y="${f(cy + 44 * sc)}" width="${f(6 * sc)}" height="${f(8 * sc)}" rx="1" />
            <rect x="${f(cx + 32 * sc)}" y="${f(cy + 40 * sc)}" width="${f(7 * sc)}" height="${f(9 * sc)}" rx="1" />
            <rect x="${f(cx + 48 * sc)}" y="${f(cy + 40 * sc)}" width="${f(7 * sc)}" height="${f(9 * sc)}" rx="1" />
            <rect x="${f(cx + 32 * sc)}" y="${f(cy + 56 * sc)}" width="${f(7 * sc)}" height="${f(9 * sc)}" rx="1" />
          </g>
        `;
      } else if (idx === 1) {
        // Warm steaming coffee cup by sunlit dusk windowsill with gentle floating motes
        art = `
          <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${slotId}Sky)" />
          <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${slotId}Glow)" />
          <!-- Soft diagonal afternoon window light beam -->
          <polygon points="${f(cx - 110 * sc)},${y} ${f(cx + 35 * sc)},${y} ${f(cx + 125 * sc)},${f(y + h)} ${f(cx - 35 * sc)},${f(y + h)}" fill="#FEF3C7" fill-opacity="${darkSlot ? '0.11' : '0.32'}" />
          <!-- Out-of-focus curtain folds left & right -->
          <rect x="${x}" y="${y}" width="${f(54 * sc)}" height="${h}" fill="${darkSlot ? '#1D1226' : '#8B6D88'}" fill-opacity="0.28" filter="url(#${slotId}Soft)" />
          <rect x="${f(x + w - 48 * sc)}" y="${y}" width="${f(48 * sc)}" height="${h}" fill="${darkSlot ? '#1D1226' : '#8B6D88'}" fill-opacity="0.22" filter="url(#${slotId}Soft)" />
          <!-- Wooden windowsill shelf -->
          <rect x="${x}" y="${f(cy + 42 * sc)}" width="${w}" height="${f(h - (cy + 42 * sc - y))}" fill="${darkSlot ? '#26141F' : '#5E3A4C'}" />
          <rect x="${x}" y="${f(cy + 42 * sc)}" width="${w}" height="${f(3.5 * sc)}" fill="#F6B982" fill-opacity="0.52" />
          <!-- Warm bokeh glow halo behind mug -->
          <circle cx="${f(cx - 4 * sc)}" cy="${f(cy + 4 * sc)}" r="${f(56 * sc)}" fill="#FDBA74" fill-opacity="0.26" filter="url(#${slotId}Bokeh)" />
          <!-- Ceramic saucer -->
          <ellipse cx="${f(cx)}" cy="${f(cy + 46 * sc)}" rx="${f(48 * sc)}" ry="${f(9 * sc)}" fill="#F5EBE0" fill-opacity="0.9" />
          <ellipse cx="${f(cx)}" cy="${f(cy + 45 * sc)}" rx="${f(36 * sc)}" ry="${f(5.5 * sc)}" fill="#D6C7BC" fill-opacity="0.7" />
          <!-- Handle & mug body -->
          <path d="M ${f(cx + 26 * sc)} ${f(cy + 4 * sc)} C ${f(cx + 50 * sc)} ${f(cy + 2 * sc)}, ${f(cx + 50 * sc)} ${f(cy + 34 * sc)}, ${f(cx + 23 * sc)} ${f(cy + 32 * sc)}" fill="none" stroke="#F5EBE0" stroke-width="${f(6.5 * sc)}" stroke-linecap="round" />
          <path d="M ${f(cx - 30 * sc)} ${f(cy - 6 * sc)} L ${f(cx + 30 * sc)} ${f(cy - 6 * sc)} L ${f(cx + 24 * sc)} ${f(cy + 36 * sc)} Q ${f(cx)} ${f(cy + 47 * sc)} ${f(cx - 24 * sc)} ${f(cy + 36 * sc)} Z" fill="#FBF4EC" />
          <path d="M ${f(cx + 4 * sc)} ${f(cy - 6 * sc)} L ${f(cx + 30 * sc)} ${f(cy - 6 * sc)} L ${f(cx + 24 * sc)} ${f(cy + 36 * sc)} Q ${f(cx + 10 * sc)} ${f(cy + 43 * sc)} ${f(cx + 4 * sc)} ${f(cy + 43 * sc)} Z" fill="#E6D5C6" fill-opacity="0.45" />
          <ellipse cx="${f(cx)}" cy="${f(cy - 6 * sc)}" rx="${f(30 * sc)}" ry="${f(6.5 * sc)}" fill="#5B3328" />
          <ellipse cx="${f(cx)}" cy="${f(cy - 5 * sc)}" rx="${f(23 * sc)}" ry="${f(4 * sc)}" fill="#7F4F3C" fill-opacity="0.7" />
          <!-- Delicate rising steam ribbons -->
          <g fill="none" stroke="#FEF3C7" stroke-width="${f(2.4 * sc)}" stroke-linecap="round" stroke-opacity="0.68" filter="url(#${slotId}Soft)">
            <path d="M ${f(cx - 12 * sc)} ${f(cy - 18 * sc)} C ${f(cx - 22 * sc)} ${f(cy - 38 * sc)}, ${f(cx - 2 * sc)} ${f(cy - 54 * sc)}, ${f(cx - 14 * sc)} ${f(cy - 76 * sc)}" />
            <path d="M ${f(cx + 6 * sc)} ${f(cy - 16 * sc)} C ${f(cx + 18 * sc)} ${f(cy - 36 * sc)}, ${f(cx - 4 * sc)} ${f(cy - 52 * sc)}, ${f(cx + 8 * sc)} ${f(cy - 72 * sc)}" />
          </g>
          <!-- Warm dust motes -->
          <g fill="#FEF3C7" fill-opacity="0.7">
            <circle cx="${f(cx - 52 * sc)}" cy="${f(cy - 28 * sc)}" r="${f(2 * sc)}" />
            <circle cx="${f(cx + 58 * sc)}" cy="${f(cy - 18 * sc)}" r="${f(1.6 * sc)}" />
            <circle cx="${f(cx + 38 * sc)}" cy="${f(cy - 52 * sc)}" r="${f(2.2 * sc)}" />
            <circle cx="${f(cx - 66 * sc)}" cy="${f(cy + 12 * sc)}" r="${f(1.4 * sc)}" />
          </g>
        `;
      } else if (idx === 2) {
        // Rainy night window with soft glowing amber/rose city bokeh (subtle progressive blur)
        art = `
          <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${slotId}Sky)" />
          <g filter="url(#${slotId}Bokeh)">
            <circle cx="${f(cx - 88 * sc)}" cy="${f(cy - 18 * sc)}" r="${f(24 * sc)}" fill="#F59E0B" fill-opacity="0.48" />
            <circle cx="${f(cx - 42 * sc)}" cy="${f(cy + 12 * sc)}" r="${f(30 * sc)}" fill="#FB7185" fill-opacity="0.45" />
            <circle cx="${f(cx + 14 * sc)}" cy="${f(cy - 22 * sc)}" r="${f(26 * sc)}" fill="#FDE68A" fill-opacity="0.52" />
            <circle cx="${f(cx + 58 * sc)}" cy="${f(cy + 18 * sc)}" r="${f(32 * sc)}" fill="#C084FC" fill-opacity="0.42" />
            <circle cx="${f(cx + 102 * sc)}" cy="${f(cy - 8 * sc)}" r="${f(20 * sc)}" fill="#FDBA74" fill-opacity="0.52" />
            <circle cx="${f(cx - 12 * sc)}" cy="${f(cy + 46 * sc)}" r="${f(22 * sc)}" fill="#FDA4AF" fill-opacity="0.44" />
            <circle cx="${f(cx - 96 * sc)}" cy="${f(cy + 40 * sc)}" r="${f(16 * sc)}" fill="#FDE68A" fill-opacity="0.42" />
          </g>
          <!-- Windowpane mullion bars -->
          <line x1="${f(cx)}" y1="${y}" x2="${f(cx)}" y2="${f(y + h)}" stroke="${darkSlot ? '#140D1B' : '#4C2A5E'}" stroke-opacity="0.55" stroke-width="${f(5 * sc)}" />
          <line x1="${x}" y1="${f(cy + 16 * sc)}" x2="${f(x + w)}" y2="${f(cy + 16 * sc)}" stroke="${darkSlot ? '#140D1B' : '#4C2A5E'}" stroke-opacity="0.55" stroke-width="${f(4 * sc)}" />
          <!-- Diagonal soft rain droplets & streaks -->
          <g stroke="#FFF7ED" stroke-opacity="0.48" stroke-linecap="round">
            <line x1="${f(cx - 96 * sc)}" y1="${f(cy - 68 * sc)}" x2="${f(cx - 102 * sc)}" y2="${f(cy - 28 * sc)}" stroke-width="${f(1.4 * sc)}" />
            <line x1="${f(cx - 52 * sc)}" y1="${f(cy - 54 * sc)}" x2="${f(cx - 60 * sc)}" y2="${f(cy - 6 * sc)}" stroke-width="${f(1.2 * sc)}" />
            <line x1="${f(cx + 34 * sc)}" y1="${f(cy - 62 * sc)}" x2="${f(cx + 26 * sc)}" y2="${f(cy - 18 * sc)}" stroke-width="${f(1.5 * sc)}" />
            <line x1="${f(cx + 78 * sc)}" y1="${f(cy - 38 * sc)}" x2="${f(cx + 72 * sc)}" y2="${f(cy + 18 * sc)}" stroke-width="${f(1.3 * sc)}" />
            <line x1="${f(cx - 18 * sc)}" y1="${f(cy + 2 * sc)}" x2="${f(cx - 24 * sc)}" y2="${f(cy + 48 * sc)}" stroke-width="${f(1.2 * sc)}" />
            <line x1="${f(cx + 12 * sc)}" y1="${f(cy + 12 * sc)}" x2="${f(cx + 6 * sc)}" y2="${f(cy + 58 * sc)}" stroke-width="${f(1.4 * sc)}" />
          </g>
          <g fill="#FEF3C7" fill-opacity="0.65">
            <circle cx="${f(cx - 72 * sc)}" cy="${f(cy - 12 * sc)}" r="${f(2.6 * sc)}" />
            <circle cx="${f(cx - 24 * sc)}" cy="${f(cy - 36 * sc)}" r="${f(2.1 * sc)}" />
            <circle cx="${f(cx + 42 * sc)}" cy="${f(cy - 4 * sc)}" r="${f(3.0 * sc)}" />
            <circle cx="${f(cx + 88 * sc)}" cy="${f(cy + 24 * sc)}" r="${f(2.2 * sc)}" />
            <circle cx="${f(cx - 46 * sc)}" cy="${f(cy + 34 * sc)}" r="${f(2.5 * sc)}" />
          </g>
        `;
      } else {
        // Dreamy blurred dusk horizon with wide amber sunset veil & quiet rooftop skyline
        art = `
          <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${slotId}Sky)" />
          <!-- Wide golden sunset wash (avoiding concentric bullseye) -->
          <ellipse cx="${f(cx - 28 * sc)}" cy="${f(cy + 14 * sc)}" rx="${f(138 * sc)}" ry="${f(54 * sc)}" fill="#F6B982" fill-opacity="0.54" filter="url(#${slotId}Bokeh)" />
          <ellipse cx="${f(cx + 54 * sc)}" cy="${f(cy - 18 * sc)}" rx="${f(84 * sc)}" ry="${f(26 * sc)}" fill="#FDA4AF" fill-opacity="0.34" filter="url(#${slotId}Bokeh)" />
          <circle cx="${f(cx - 48 * sc)}" cy="${f(cy - 4 * sc)}" r="${f(28 * sc)}" fill="#FEF3C7" fill-opacity="0.68" filter="url(#${slotId}Soft)" />
          <!-- Soft drifting twilight cloud bands -->
          <ellipse cx="${f(cx + 24 * sc)}" cy="${f(cy - 36 * sc)}" rx="${f(76 * sc)}" ry="${f(12 * sc)}" fill="#FFFFFF" fill-opacity="${darkSlot ? '0.14' : '0.42'}" filter="url(#${slotId}Soft)" />
          <!-- Layered misty dusk hills & distant telephone pole -->
          <path d="M ${x} ${f(cy + 34 * sc)} Q ${f(cx - 60 * sc)} ${f(cy + 16 * sc)} ${f(cx + 12 * sc)} ${f(cy + 30 * sc)} T ${f(x + w)} ${f(cy + 20 * sc)} L ${f(x + w)} ${f(y + h)} L ${x} ${f(y + h)} Z" fill="${darkSlot ? '#351D38' : '#7E5475'}" fill-opacity="0.72" />
          <path d="M ${x} ${f(cy + 48 * sc)} Q ${f(cx + 40 * sc)} ${f(cy + 32 * sc)} ${f(x + w)} ${f(cy + 46 * sc)} L ${f(x + w)} ${f(y + h)} L ${x} ${f(y + h)} Z" fill="${darkSlot ? '#1A0F20' : '#4B2A48'}" fill-opacity="0.92" />
          <!-- Quiet silhouetted telephone pole & drooping dusk wire -->
          <g stroke="${darkSlot ? '#140B1A' : '#3B1E3E'}" stroke-opacity="0.86" fill="none">
            <line x1="${f(cx + 68 * sc)}" y1="${f(cy - 36 * sc)}" x2="${f(cx + 68 * sc)}" y2="${f(cy + 58 * sc)}" stroke-width="${f(4 * sc)}" />
            <line x1="${f(cx + 48 * sc)}" y1="${f(cy - 22 * sc)}" x2="${f(cx + 88 * sc)}" y2="${f(cy - 22 * sc)}" stroke-width="${f(2.6 * sc)}" />
            <path d="M ${x} ${f(cy - 6 * sc)} Q ${f(cx + 12 * sc)} ${f(cy + 8 * sc)} ${f(cx + 52 * sc)} ${f(cy - 22 * sc)}" stroke-width="${f(1.2 * sc)}" stroke-opacity="0.6" />
            <path d="M ${f(cx + 84 * sc)} ${f(cy - 22 * sc)} Q ${f(cx + 128 * sc)} ${f(cy - 8 * sc)} ${f(x + w)} ${f(cy - 18 * sc)}" stroke-width="${f(1.2 * sc)}" stroke-opacity="0.6" />
          </g>
          <!-- Soft warm distant lights on ridge -->
          <g filter="url(#${slotId}Soft)" fill="#FDE68A" fill-opacity="0.82">
            <circle cx="${f(cx - 88 * sc)}" cy="${f(cy + 42 * sc)}" r="${f(4.5 * sc)}" />
            <circle cx="${f(cx - 62 * sc)}" cy="${f(cy + 39 * sc)}" r="${f(3.2 * sc)}" />
            <circle cx="${f(cx + 16 * sc)}" cy="${f(cy + 45 * sc)}" r="${f(4 * sc)}" />
          </g>
        `;
      }

      const salCaptionInk = idx === 2 && !darkSlot ? '#3B1D54' : '#FBF4EC';
      const salDotInk = idx === 2 && !darkSlot ? '#6B21A8' : '#FDE6C4';
      return `
        <defs>${defs}</defs>
        <g ${blurFilterId ? `filter="url(#${blurFilterId})"` : ''}>${art}</g>
        <text x="${f(x + w / 2)}" y="${f(y + h - 15)}" text-anchor="middle" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="11.5" fill="${salCaptionInk}" fill-opacity="${idx >= 2 ? '0.84' : '0.94'}" letter-spacing="0.4">${escapeXml(label)}</text>
        <circle cx="${f(x + w / 2 - 42)}" cy="${f(y + h - 19)}" r="1.4" fill="${salDotInk}" fill-opacity="0.7" />
        <circle cx="${f(x + w / 2 + 42)}" cy="${f(y + h - 19)}" r="1.4" fill="${salDotInk}" fill-opacity="0.7" />
      `;
    }

    if (styleKey === 'alkateri') {
      const defs = `
        <linearGradient id="${slotId}Sky0" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#0EA5C7" />
          <stop offset="52%" stop-color="#67E8F9" />
          <stop offset="100%" stop-color="#E0F7FA" />
        </linearGradient>
        <linearGradient id="${slotId}Sea0" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#1491A8" />
          <stop offset="55%" stop-color="#064E63" />
          <stop offset="100%" stop-color="#022434" />
        </linearGradient>
        <linearGradient id="${slotId}Dusk" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#0B2D48" />
          <stop offset="58%" stop-color="#0F6A82" />
          <stop offset="100%" stop-color="#8BD3DD" />
        </linearGradient>
        <linearGradient id="${slotId}Night" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#031525" />
          <stop offset="52%" stop-color="#06344B" />
          <stop offset="100%" stop-color="#0A5A70" />
        </linearGradient>
        <linearGradient id="${slotId}Sand" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#E8DCCA" />
          <stop offset="100%" stop-color="#C9B79C" />
        </linearGradient>
        <filter id="${slotId}Glow" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="4.5" /></filter>
      `;

      let art = '';
      if (idx === 0) {
        // Golden sunlit turquoise ocean horizon with shimmering water column & distant birds
        const hy = cy - 4 * sc;
        art = `
          <rect x="${x}" y="${y}" width="${w}" height="${f(hy - y)}" fill="url(#${slotId}Sky0)" />
          <rect x="${x}" y="${f(hy)}" width="${w}" height="${f(y + h - hy)}" fill="url(#${slotId}Sea0)" />
          <!-- Warm low sun glow -->
          <circle cx="${f(cx)}" cy="${f(hy - 6 * sc)}" r="${f(42 * sc)}" fill="#FEF9C3" fill-opacity="0.45" filter="url(#${slotId}Glow)" />
          <circle cx="${f(cx)}" cy="${f(hy - 4 * sc)}" r="${f(22 * sc)}" fill="#FFFFFF" fill-opacity="0.92" />
          <!-- Soft high clouds -->
          <ellipse cx="${f(cx - 88 * sc)}" cy="${f(hy - 54 * sc)}" rx="${f(58 * sc)}" ry="${f(11 * sc)}" fill="#FFFFFF" fill-opacity="0.45" />
          <ellipse cx="${f(cx + 92 * sc)}" cy="${f(hy - 42 * sc)}" rx="${f(46 * sc)}" ry="${f(9 * sc)}" fill="#FFFFFF" fill-opacity="0.38" />
          <!-- Horizon line -->
          <line x1="${x}" y1="${f(hy)}" x2="${f(x + w)}" y2="${f(hy)}" stroke="#ECFEFF" stroke-opacity="0.85" stroke-width="${f(1.5 * sc)}" />
          <!-- Shimmering sun reflection path on water -->
          <g fill="#FEF9C3">
            ${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
              const rw = (36 + i * 11) * sc;
              const ry = hy + (8 + i * 12) * sc;
              const op = Math.max(0.18, 0.82 - i * 0.08).toFixed(2);
              return `<rect x="${f(cx - rw / 2)}" y="${f(ry)}" width="${f(rw)}" height="${f((2.2 + (i % 2) * 1.1) * sc)}" rx="2" fill-opacity="${op}" />`;
            }).join('')}
          </g>
          <!-- Distant minimalist sea birds -->
          <g fill="none" stroke="#0C4A6E" stroke-opacity="0.58" stroke-width="${f(1.5 * sc)}" stroke-linecap="round">
            <path d="M ${f(cx - 64 * sc)} ${f(hy - 32 * sc)} Q ${f(cx - 58 * sc)} ${f(hy - 38 * sc)} ${f(cx - 52 * sc)} ${f(hy - 32 * sc)} Q ${f(cx - 46 * sc)} ${f(hy - 38 * sc)} ${f(cx - 40 * sc)} ${f(hy - 32 * sc)}" />
            <path d="M ${f(cx + 52 * sc)} ${f(hy - 22 * sc)} Q ${f(cx + 56 * sc)} ${f(hy - 27 * sc)} ${f(cx + 60 * sc)} ${f(hy - 22 * sc)} Q ${f(cx + 64 * sc)} ${f(hy - 27 * sc)} ${f(cx + 68 * sc)} ${f(hy - 22 * sc)}" />
          </g>
        `;
      } else if (idx === 1) {
        // Aerial coastal tide — layered translucent aqua foam rolling onto warm sand
        art = `
          <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#054C61" />
          <path d="M ${x} ${y} L ${f(x + w)} ${y} L ${f(x + w)} ${f(cy + 88 * sc)} Q ${f(cx + 42 * sc)} ${f(cy + 6 * sc)} ${f(cx - 40 * sc)} ${f(cy + 34 * sc)} T ${x} ${f(cy + 18 * sc)} Z" fill="url(#${slotId}Sea0)" />
          <!-- Deep aqua surge -->
          <path d="M ${x} ${f(cy - 18 * sc)} C ${f(cx - 72 * sc)} ${f(cy - 44 * sc)}, ${f(cx + 48 * sc)} ${f(cy + 12 * sc)}, ${f(x + w)} ${f(cy - 20 * sc)} L ${f(x + w)} ${f(y + h)} L ${x} ${f(y + h)} Z" fill="#0E8BA3" />
          <!-- White lacy foam ribbon 1 -->
          <path d="M ${x} ${f(cy + 2 * sc)} C ${f(cx - 64 * sc)} ${f(cy - 22 * sc)}, ${f(cx + 56 * sc)} ${f(cy + 34 * sc)}, ${f(x + w)} ${f(cy + 2 * sc)} L ${f(x + w)} ${f(y + h)} L ${x} ${f(y + h)} Z" fill="#5EEAD4" fill-opacity="0.72" />
          <path d="M ${x} ${f(cy + 2 * sc)} C ${f(cx - 64 * sc)} ${f(cy - 22 * sc)}, ${f(cx + 56 * sc)} ${f(cy + 34 * sc)}, ${f(x + w)} ${f(cy + 2 * sc)}" fill="none" stroke="#FFFFFF" stroke-width="${f(5.5 * sc)}" stroke-opacity="0.92" />
          <!-- Translucent aqua shallow edge -->
          <path d="M ${x} ${f(cy + 28 * sc)} C ${f(cx - 56 * sc)} ${f(cy + 8 * sc)}, ${f(cx + 52 * sc)} ${f(cy + 58 * sc)}, ${f(x + w)} ${f(cy + 26 * sc)} L ${f(x + w)} ${f(y + h)} L ${x} ${f(y + h)} Z" fill="url(#${slotId}Sand)" />
          <!-- Delicate wet sand crest foam -->
          <path d="M ${x} ${f(cy + 28 * sc)} C ${f(cx - 56 * sc)} ${f(cy + 8 * sc)}, ${f(cx + 52 * sc)} ${f(cy + 58 * sc)}, ${f(x + w)} ${f(cy + 26 * sc)}" fill="none" stroke="#ECFEFF" stroke-width="${f(3.2 * sc)}" stroke-opacity="0.88" />
          <!-- Subtle foam bubbles near shoreline -->
          <g fill="#FFFFFF" fill-opacity="0.6">
            <circle cx="${f(cx - 102 * sc)}" cy="${f(cy - 12 * sc)}" r="${f(2.4 * sc)}" />
            <circle cx="${f(cx - 62 * sc)}" cy="${f(cy - 4 * sc)}" r="${f(1.8 * sc)}" />
            <circle cx="${f(cx + 22 * sc)}" cy="${f(cy + 20 * sc)}" r="${f(2.6 * sc)}" />
            <circle cx="${f(cx + 88 * sc)}" cy="${f(cy + 14 * sc)}" r="${f(1.9 * sc)}" />
            <circle cx="${f(cx + 12 * sc)}" cy="${f(cy + 6 * sc)}" r="${f(1.5 * sc)}" />
          </g>
        `;
      } else if (idx === 2) {
        // Serene twilight pier extending to the glowing horizon with lantern reflection
        const hy = cy - 10 * sc;
        art = `
          <rect x="${x}" y="${y}" width="${w}" height="${f(hy - y)}" fill="url(#${slotId}Dusk)" />
          <rect x="${x}" y="${f(hy)}" width="${w}" height="${f(y + h - hy)}" fill="url(#${slotId}Night)" />
          <!-- Calm glowing sky horizon -->
          <ellipse cx="${f(cx)}" cy="${f(hy)}" rx="${f(140 * sc)}" ry="${f(28 * sc)}" fill="#A5F3FC" fill-opacity="0.34" filter="url(#${slotId}Glow)" />
          <!-- Tiny lighthouse beacon far right -->
          <circle cx="${f(cx + 112 * sc)}" cy="${f(hy - 12 * sc)}" r="${f(10 * sc)}" fill="#FEF08A" fill-opacity="0.45" filter="url(#${slotId}Glow)" />
          <path d="M ${f(cx + 106 * sc)} ${f(hy)} L ${f(cx + 109 * sc)} ${f(hy - 12 * sc)} L ${f(cx + 115 * sc)} ${f(hy - 12 * sc)} L ${f(cx + 118 * sc)} ${f(hy)} Z" fill="#0B2236" />
          <circle cx="${f(cx + 112 * sc)}" cy="${f(hy - 13 * sc)}" r="${f(2 * sc)}" fill="#FEF9C3" />
          <!-- Perspective wooden pier deck -->
          <polygon points="${f(cx - 14 * sc)},${f(hy + 2 * sc)} ${f(cx + 14 * sc)},${f(hy + 2 * sc)} ${f(cx + 96 * sc)},${f(y + h)} ${f(cx - 96 * sc)},${f(y + h)}" fill="#072233" />
          <!-- Pier perspective planks -->
          <g stroke="#38BDF8" stroke-opacity="0.22" stroke-width="${f(1.1 * sc)}">
            ${[0, 1, 2, 3, 4, 5, 6].map((i) => {
              const t = (i + 1) / 7;
              const py = hy + 4 * sc + Math.pow(t, 1.45) * (y + h - hy - 6 * sc);
              const hw = (14 + Math.pow(t, 1.45) * 80) * sc;
              return `<line x1="${f(cx - hw)}" y1="${f(py)}" x2="${f(cx + hw)}" y2="${f(py)}" />`;
            }).join('')}
          </g>
          <!-- Pier railing posts + warm hanging lantern -->
          <g stroke="#041520" stroke-width="${f(2.6 * sc)}">
            <line x1="${f(cx - 28 * sc)}" y1="${f(hy + 24 * sc)}" x2="${f(cx - 28 * sc)}" y2="${f(hy - 2 * sc)}" />
            <line x1="${f(cx - 56 * sc)}" y1="${f(hy + 66 * sc)}" x2="${f(cx - 56 * sc)}" y2="${f(hy + 20 * sc)}" />
            <line x1="${f(cx + 28 * sc)}" y1="${f(hy + 24 * sc)}" x2="${f(cx + 28 * sc)}" y2="${f(hy - 2 * sc)}" />
            <line x1="${f(cx + 56 * sc)}" y1="${f(hy + 66 * sc)}" x2="${f(cx + 56 * sc)}" y2="${f(hy + 20 * sc)}" />
          </g>
          <!-- Warm golden lantern glow & water reflection -->
          <circle cx="${f(cx)}" cy="${f(hy - 12 * sc)}" r="${f(18 * sc)}" fill="#FDE68A" fill-opacity="0.38" filter="url(#${slotId}Glow)" />
          <circle cx="${f(cx)}" cy="${f(hy - 12 * sc)}" r="${f(3.2 * sc)}" fill="#FEF9C3" />
          <line x1="${f(cx)}" y1="${f(hy + 6 * sc)}" x2="${f(cx)}" y2="${f(hy + 32 * sc)}" stroke="#FDE68A" stroke-opacity="0.34" stroke-width="${f(3 * sc)}" stroke-dasharray="4 4" />
          <!-- Calm sky stars -->
          <g fill="#E0F7FA" fill-opacity="0.72">
            <circle cx="${f(cx - 88 * sc)}" cy="${f(hy - 56 * sc)}" r="${f(1.4 * sc)}" />
            <circle cx="${f(cx - 42 * sc)}" cy="${f(hy - 40 * sc)}" r="${f(1.1 * sc)}" />
            <circle cx="${f(cx + 46 * sc)}" cy="${f(hy - 52 * sc)}" r="${f(1.5 * sc)}" />
            <circle cx="${f(cx + 88 * sc)}" cy="${f(hy - 62 * sc)}" r="${f(1.1 * sc)}" />
          </g>
        `;
      } else {
        // Moonlit midnight tide — silver crescent moon, shimmering tide path, tranquil clouds
        const hy = cy + 6 * sc;
        art = `
          <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${slotId}Night)" />
          <!-- Soft lunar halo -->
          <circle cx="${f(cx)}" cy="${f(hy - 56 * sc)}" r="${f(42 * sc)}" fill="#CFFAFE" fill-opacity="0.22" filter="url(#${slotId}Glow)" />
          <path d="M ${f(cx + 4 * sc)} ${f(hy - 74 * sc)} A ${f(18 * sc)} ${f(18 * sc)} 0 1 0 ${f(cx + 18 * sc)} ${f(hy - 46 * sc)} A ${f(14 * sc)} ${f(14 * sc)} 0 1 1 ${f(cx + 4 * sc)} ${f(hy - 74 * sc)} Z" fill="#F0FDFA" />
          <!-- Delicate twilight stars -->
          <g fill="#ECFEFF" fill-opacity="0.82">
            <circle cx="${f(cx - 108 * sc)}" cy="${f(hy - 62 * sc)}" r="${f(1.6 * sc)}" />
            <circle cx="${f(cx - 64 * sc)}" cy="${f(hy - 34 * sc)}" r="${f(1.1 * sc)}" />
            <circle cx="${f(cx - 44 * sc)}" cy="${f(hy - 78 * sc)}" r="${f(1.3 * sc)}" />
            <circle cx="${f(cx + 56 * sc)}" cy="${f(hy - 68 * sc)}" r="${f(1.6 * sc)}" />
            <circle cx="${f(cx + 96 * sc)}" cy="${f(hy - 40 * sc)}" r="${f(1.2 * sc)}" />
            <circle cx="${f(cx + 114 * sc)}" cy="${f(hy - 72 * sc)}" r="${f(1.4 * sc)}" />
          </g>
          <!-- Deep tranquil sea surface -->
          <rect x="${x}" y="${f(hy)}" width="${w}" height="${f(y + h - hy)}" fill="#042436" />
          <line x1="${x}" y1="${f(hy)}" x2="${f(x + w)}" y2="${f(hy)}" stroke="#67E8F9" stroke-opacity="0.45" stroke-width="${f(1.2 * sc)}" />
          <!-- Shimmering silver lunar reflection path -->
          <g fill="#CFFAFE">
            ${[0, 1, 2, 3, 4, 5, 6].map((i) => {
              const rw = (22 + i * 10) * sc;
              const ry = hy + (10 + i * 11.5) * sc;
              const op = Math.max(0.14, 0.72 - i * 0.08).toFixed(2);
              return `<rect x="${f(cx - rw / 2)}" y="${f(ry)}" width="${f(rw)}" height="${f(1.9 * sc)}" rx="2" fill-opacity="${op}" />`;
            }).join('')}
          </g>
          <!-- Distant island silhouette left -->
          <path d="M ${x} ${f(hy)} Q ${f(cx - 108 * sc)} ${f(hy - 18 * sc)} ${f(cx - 56 * sc)} ${f(hy)} Z" fill="#02131F" />
        `;
      }

      return `
        <defs>${defs}</defs>
        ${art}
        <text x="${f(x + 12)}" y="${f(y + 21)}" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="9.5" font-weight="700" fill="#ECFEFF" fill-opacity="0.88" letter-spacing="0.8">0${idx + 1}</text>
        <text x="${f(x + w - 12)}" y="${f(y + h - 10)}" text-anchor="end" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="12" fill="${idx === 1 ? '#0E4D64' : '#ECFEFF'}" fill-opacity="0.92">${escapeXml(label)}</text>
      `;
    }

    if (styleKey === 'rumahsakit') {
      const defs = `
        <linearGradient id="${slotId}Bg0" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#3B0764" />
          <stop offset="55%" stop-color="#22053D" />
          <stop offset="100%" stop-color="#6B1058" />
        </linearGradient>
        <linearGradient id="${slotId}Bg1" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#831843" />
          <stop offset="55%" stop-color="#4A044E" />
          <stop offset="100%" stop-color="#1E0538" />
        </linearGradient>
        <radialGradient id="${slotId}Spot" cx="50%" cy="48%" r="58%">
          <stop offset="0%" stop-color="#F2FF3A" stop-opacity="0.28" />
          <stop offset="100%" stop-color="#000000" stop-opacity="0" />
        </radialGradient>
        <pattern id="${slotId}Dots" width="10" height="10" patternUnits="userSpaceOnUse">
          <circle cx="2.5" cy="2.5" r="1.4" fill="#F2FF3A" fill-opacity="0.14" />
        </pattern>
      `;

      let art = '';
      if (idx === 0) {
        // Iconic tilted retro cassette tape in electric lime, magenta & cream
        art = `
          <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${slotId}Bg0)" />
          <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${slotId}Dots)" />
          <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${slotId}Spot)" />
          <g transform="translate(${f(cx)}, ${f(cy - 2 * sc)}) rotate(-7)">
            <!-- Bold magenta offset drop shadow -->
            <rect x="${f(-88 * sc + 7 * sc)}" y="${f(-54 * sc + 7 * sc)}" width="${f(176 * sc)}" height="${f(108 * sc)}" rx="${f(10 * sc)}" fill="#F43FA5" />
            <!-- Cassette shell -->
            <rect x="${f(-88 * sc)}" y="${f(-54 * sc)}" width="${f(176 * sc)}" height="${f(108 * sc)}" rx="${f(10 * sc)}" fill="#F2FF3A" stroke="#1E0538" stroke-width="${f(3 * sc)}" />
            <!-- Corner screws -->
            <circle cx="${f(-76 * sc)}" cy="${f(-42 * sc)}" r="${f(3.2 * sc)}" fill="#1E0538" />
            <circle cx="${f(76 * sc)}" cy="${f(-42 * sc)}" r="${f(3.2 * sc)}" fill="#1E0538" />
            <circle cx="${f(-76 * sc)}" cy="${f(42 * sc)}" r="${f(3.2 * sc)}" fill="#1E0538" />
            <circle cx="${f(76 * sc)}" cy="${f(42 * sc)}" r="${f(3.2 * sc)}" fill="#1E0538" />
            <!-- Inner cream & magenta label -->
            <rect x="${f(-70 * sc)}" y="${f(-36 * sc)}" width="${f(140 * sc)}" height="${f(62 * sc)}" rx="${f(5 * sc)}" fill="#FFFDF5" stroke="#1E0538" stroke-width="${f(2 * sc)}" />
            <rect x="${f(-70 * sc)}" y="${f(-36 * sc)}" width="${f(140 * sc)}" height="${f(17 * sc)}" rx="${f(4 * sc)}" fill="#F43FA5" />
            <text x="${f(-60 * sc)}" y="${f(-23.5 * sc)}" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="${f(9.5 * sc)}" font-weight="700" fill="#FFFFFF">A · STEREO</text>
            <text x="${f(60 * sc)}" y="${f(-23.5 * sc)}" text-anchor="end" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="${f(9.5 * sc)}" font-weight="700" fill="#F2FF3A">C-60</text>
            <!-- Tape window & spinning reels -->
            <rect x="${f(-48 * sc)}" y="${f(-10 * sc)}" width="${f(96 * sc)}" height="${f(28 * sc)}" rx="${f(14 * sc)}" fill="#260845" />
            <circle cx="${f(-24 * sc)}" cy="${f(4 * sc)}" r="${f(11 * sc)}" fill="#FFFDF5" />
            <circle cx="${f(-24 * sc)}" cy="${f(4 * sc)}" r="${f(4.8 * sc)}" fill="#260845" />
            <circle cx="${f(24 * sc)}" cy="${f(4 * sc)}" r="${f(11 * sc)}" fill="#FFFDF5" />
            <circle cx="${f(24 * sc)}" cy="${f(4 * sc)}" r="${f(4.8 * sc)}" fill="#260845" />
            <rect x="${f(-11 * sc)}" y="${f(-2 * sc)}" width="${f(22 * sc)}" height="${f(12 * sc)}" rx="2" fill="#F43FA5" />
            <!-- Bottom trapezoid deck holes -->
            <polygon points="${f(-44 * sc)},${f(54 * sc)} ${f(-34 * sc)},${f(34 * sc)} ${f(34 * sc)},${f(34 * sc)} ${f(44 * sc)},${f(54 * sc)}" fill="#260845" />
            <circle cx="${f(-22 * sc)}" cy="${f(44 * sc)}" r="${f(3.6 * sc)}" fill="#F2FF3A" />
            <circle cx="${f(22 * sc)}" cy="${f(44 * sc)}" r="${f(3.6 * sc)}" fill="#F2FF3A" />
          </g>
          ${buildStarburstSvg(cx + 96 * sc, cy - 52 * sc, 16 * sc, 7 * sc, 8, '#F43FA5', '#FFFDF5')}
        `;
      } else if (idx === 1) {
        // Bold Y2K sunburst + sleek retro sunglasses silhouette & sparkles
        const rays = Array.from({ length: 12 }, (_, i) => {
          const a0 = (i / 12) * Math.PI * 2;
          const a1 = a0 + Math.PI / 18;
          const r = 190 * sc;
          return `<polygon points="${f(cx)},${f(cy)} ${f(cx + Math.cos(a0) * r)},${f(cy + Math.sin(a0) * r)} ${f(cx + Math.cos(a1) * r)},${f(cy + Math.sin(a1) * r)}" fill="#F2FF3A" fill-opacity="0.14" />`;
        }).join('');
        art = `
          <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${slotId}Bg1)" />
          <g>${rays}</g>
          <circle cx="${f(cx)}" cy="${f(cy)}" r="${f(58 * sc)}" fill="none" stroke="#F43FA5" stroke-opacity="0.6" stroke-width="${f(2 * sc)}" stroke-dasharray="6 5" />
          <g transform="translate(${f(cx)}, ${f(cy + 2 * sc)}) rotate(4)">
            <!-- Bold lime offset silhouette -->
            <g transform="translate(${f(6 * sc)}, ${f(6 * sc)})" fill="#F2FF3A">
              <path d="M ${f(-92 * sc)} ${f(-22 * sc)} L ${f(-12 * sc)} ${f(-22 * sc)} Q ${f(-6 * sc)} ${f(-22 * sc)} ${f(-8 * sc)} ${f(-8 * sc)} Q ${f(-16 * sc)} ${f(28 * sc)} ${f(-52 * sc)} ${f(28 * sc)} Q ${f(-88 * sc)} ${f(28 * sc)} ${f(-94 * sc)} ${f(-8 * sc)} Z" />
              <path d="M ${f(92 * sc)} ${f(-22 * sc)} L ${f(12 * sc)} ${f(-22 * sc)} Q ${f(6 * sc)} ${f(-22 * sc)} ${f(8 * sc)} ${f(-8 * sc)} Q ${f(16 * sc)} ${f(28 * sc)} ${f(52 * sc)} ${f(28 * sc)} Q ${f(88 * sc)} ${f(28 * sc)} ${f(94 * sc)} ${f(-8 * sc)} Z" />
            </g>
            <!-- Main frames -->
            <path d="M ${f(-92 * sc)} ${f(-22 * sc)} L ${f(-12 * sc)} ${f(-22 * sc)} Q ${f(-6 * sc)} ${f(-22 * sc)} ${f(-8 * sc)} ${f(-8 * sc)} Q ${f(-16 * sc)} ${f(28 * sc)} ${f(-52 * sc)} ${f(28 * sc)} Q ${f(-88 * sc)} ${f(28 * sc)} ${f(-94 * sc)} ${f(-8 * sc)} Z" fill="#1A0530" stroke="#FFFDF5" stroke-width="${f(4 * sc)}" />
            <path d="M ${f(92 * sc)} ${f(-22 * sc)} L ${f(12 * sc)} ${f(-22 * sc)} Q ${f(6 * sc)} ${f(-22 * sc)} ${f(8 * sc)} ${f(-8 * sc)} Q ${f(16 * sc)} ${f(28 * sc)} ${f(52 * sc)} ${f(28 * sc)} Q ${f(88 * sc)} ${f(28 * sc)} ${f(94 * sc)} ${f(-8 * sc)} Z" fill="#1A0530" stroke="#FFFDF5" stroke-width="${f(4 * sc)}" />
            <!-- Bridge -->
            <path d="M ${f(-12 * sc)} ${f(-16 * sc)} Q ${f(0)} ${f(-26 * sc)} ${f(12 * sc)} ${f(-16 * sc)}" fill="none" stroke="#FFFDF5" stroke-width="${f(5 * sc)}" stroke-linecap="round" />
            <!-- Glossy diagonal lens reflections -->
            <polygon points="${f(-74 * sc)},${f(-18 * sc)} ${f(-58 * sc)},${f(-18 * sc)} ${f(-40 * sc)},${f(22 * sc)} ${f(-56 * sc)},${f(22 * sc)}" fill="#F43FA5" fill-opacity="0.72" />
            <polygon points="${f(26 * sc)},${f(-18 * sc)} ${f(42 * sc)},${f(-18 * sc)} ${f(60 * sc)},${f(22 * sc)} ${f(44 * sc)},${f(22 * sc)}" fill="#F2FF3A" fill-opacity="0.76" />
          </g>
          ${buildStarburstSvg(cx - 96 * sc, cy - 46 * sc, 13 * sc, 5 * sc, 4, '#F2FF3A')}
          ${buildStarburstSvg(cx + 88 * sc, cy + 44 * sc, 12 * sc, 4.5 * sc, 4, '#FFFDF5')}
        `;
      } else if (idx === 2) {
        // Spinning indie vinyl record + colorful equalizer pulse bars
        const eqHeights = [22, 42, 62, 34, 74, 52, 28, 60, 44, 24];
        art = `
          <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${slotId}Bg0)" />
          <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${slotId}Dots)" />
          <!-- Equalizer bars behind bottom-right -->
          <g>
            ${eqHeights.map((eh, i) => {
              const bx = cx - 4 * sc + i * 13 * sc;
              const bh = eh * sc;
              const col = i % 2 === 0 ? '#F2FF3A' : '#F43FA5';
              return `<rect x="${f(bx)}" y="${f(cy + 58 * sc - bh)}" width="${f(8 * sc)}" height="${f(bh)}" rx="${f(3 * sc)}" fill="${col}" fill-opacity="0.88" />`;
            }).join('')}
          </g>
          <!-- Record sleeve square left -->
          <rect x="${f(cx - 114 * sc)}" y="${f(cy - 64 * sc)}" width="${f(114 * sc)}" height="${f(128 * sc)}" rx="${f(6 * sc)}" fill="#F43FA5" stroke="#1E0538" stroke-width="${f(3 * sc)}" />
          <rect x="${f(cx - 104 * sc)}" y="${f(cy - 52 * sc)}" width="${f(64 * sc)}" height="${f(8 * sc)}" rx="2" fill="#F2FF3A" />
          <rect x="${f(cx - 104 * sc)}" y="${f(cy - 38 * sc)}" width="${f(44 * sc)}" height="${f(5 * sc)}" rx="2" fill="#FFFDF5" fill-opacity="0.85" />
          <!-- Emerging vinyl disc -->
          <circle cx="${f(cx - 4 * sc)}" cy="${f(cy)}" r="${f(66 * sc)}" fill="#120620" stroke="#F2FF3A" stroke-width="${f(2.4 * sc)}" />
          <circle cx="${f(cx - 4 * sc)}" cy="${f(cy)}" r="${f(54 * sc)}" fill="none" stroke="#FFFFFF" stroke-opacity="0.16" stroke-width="1" />
          <circle cx="${f(cx - 4 * sc)}" cy="${f(cy)}" r="${f(42 * sc)}" fill="none" stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="1" />
          <circle cx="${f(cx - 4 * sc)}" cy="${f(cy)}" r="${f(31 * sc)}" fill="none" stroke="#F43FA5" stroke-opacity="0.35" stroke-width="1.2" />
          <!-- Glossy disc sheen -->
          <path d="M ${f(cx - 44 * sc)} ${f(cy - 44 * sc)} A ${f(62 * sc)} ${f(62 * sc)} 0 0 1 ${f(cx + 38 * sc)} ${f(cy - 44 * sc)} L ${f(cx - 4 * sc)} ${f(cy)} Z" fill="#FFFFFF" fill-opacity="0.12" />
          <!-- Center label -->
          <circle cx="${f(cx - 4 * sc)}" cy="${f(cy)}" r="${f(22 * sc)}" fill="#F2FF3A" stroke="#1E0538" stroke-width="${f(2 * sc)}" />
          <circle cx="${f(cx - 4 * sc)}" cy="${f(cy)}" r="${f(6 * sc)}" fill="#120620" />
        `;
      } else {
        // Retro live stage microphone with pulsing acoustic rings & pop starburst
        art = `
          <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${slotId}Bg1)" />
          <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${slotId}Spot)" />
          <!-- Radiating soundwave rings -->
          <circle cx="${f(cx)}" cy="${f(cy - 18 * sc)}" r="${f(44 * sc)}" fill="none" stroke="#F2FF3A" stroke-opacity="0.62" stroke-width="${f(2.2 * sc)}" />
          <circle cx="${f(cx)}" cy="${f(cy - 18 * sc)}" r="${f(68 * sc)}" fill="none" stroke="#F43FA5" stroke-opacity="0.48" stroke-width="${f(2 * sc)}" stroke-dasharray="10 7" />
          <circle cx="${f(cx)}" cy="${f(cy - 18 * sc)}" r="${f(92 * sc)}" fill="none" stroke="#FFFDF5" stroke-opacity="0.22" stroke-width="${f(1.5 * sc)}" />
          <!-- Microphone stand & pill head -->
          <rect x="${f(cx - 5 * sc)}" y="${f(cy + 22 * sc)}" width="${f(10 * sc)}" height="${f(78 * sc)}" fill="#F2FF3A" />
          <path d="M ${f(cx - 32 * sc)} ${f(cy - 16 * sc)} C ${f(cx - 32 * sc)} ${f(cy + 28 * sc)}, ${f(cx + 32 * sc)} ${f(cy + 28 * sc)}, ${f(cx + 32 * sc)} ${f(cy - 16 * sc)}" fill="none" stroke="#FFFDF5" stroke-width="${f(5 * sc)}" stroke-linecap="round" />
          <!-- Offset lime shadow behind mic head -->
          <rect x="${f(cx - 21 * sc + 5 * sc)}" y="${f(cy - 54 * sc + 5 * sc)}" width="${f(42 * sc)}" height="${f(62 * sc)}" rx="${f(21 * sc)}" fill="#F43FA5" />
          <rect x="${f(cx - 21 * sc)}" y="${f(cy - 54 * sc)}" width="${f(42 * sc)}" height="${f(62 * sc)}" rx="${f(21 * sc)}" fill="#F2FF3A" stroke="#1E0538" stroke-width="${f(3 * sc)}" />
          <!-- Classic horizontal grille slats -->
          <g stroke="#1E0538" stroke-width="${f(2.6 * sc)}" stroke-linecap="round">
            <line x1="${f(cx - 14 * sc)}" y1="${f(cy - 38 * sc)}" x2="${f(cx + 14 * sc)}" y2="${f(cy - 38 * sc)}" />
            <line x1="${f(cx - 16 * sc)}" y1="${f(cy - 28 * sc)}" x2="${f(cx + 16 * sc)}" y2="${f(cy - 28 * sc)}" />
            <line x1="${f(cx - 16 * sc)}" y1="${f(cy - 18 * sc)}" x2="${f(cx + 16 * sc)}" y2="${f(cy - 18 * sc)}" />
            <line x1="${f(cx - 14 * sc)}" y1="${f(cy - 8 * sc)}" x2="${f(cx + 14 * sc)}" y2="${f(cy - 8 * sc)}" />
          </g>
          ${buildStarburstSvg(cx - 88 * sc, cy - 38 * sc, 15 * sc, 6 * sc, 8, '#F2FF3A')}
          ${buildStarburstSvg(cx + 90 * sc, cy - 32 * sc, 12 * sc, 5 * sc, 6, '#F43FA5', '#FFFDF5')}
        `;
      }

      return `
        <defs>${defs}</defs>
        ${art}
        <rect x="${f(x + 12)}" y="${f(y + 11)}" width="${f(Math.max(54, label.length * 7.8 + 18))}" height="19" rx="3" fill="#1A0530" fill-opacity="0.88" stroke="#F2FF3A" stroke-width="1.2" />
        <text x="${f(x + 21)}" y="${f(y + 24)}" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="9.5" font-weight="700" fill="#F2FF3A" letter-spacing="0.8">${escapeXml(label)}</text>
      `;
    }

    // hindia — moody monochrome silver-halide photography with oxblood crimson micro-accents
    const defs = `
      <linearGradient id="${slotId}MonoBg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#2D3138" />
        <stop offset="52%" stop-color="#17191D" />
        <stop offset="100%" stop-color="#0B0C0F" />
      </linearGradient>
      <radialGradient id="${slotId}Beam" cx="50%" cy="22%" r="65%">
        <stop offset="0%" stop-color="#F8FAFC" stop-opacity="0.34" />
        <stop offset="60%" stop-color="#94A3B8" stop-opacity="0.08" />
        <stop offset="100%" stop-color="#000000" stop-opacity="0" />
      </radialGradient>
      <filter id="${slotId}Blur" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="4.5" /></filter>
    `;

    let art = '';
    if (idx === 0) {
      // Backlit lone silhouette by tall arched window with shafts of pale light
      art = `
        <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${slotId}MonoBg)" />
        <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${slotId}Beam)" />
        <!-- Slanted pale window light cone -->
        <polygon points="${f(cx - 54 * sc)},${f(cy - 68 * sc)} ${f(cx + 54 * sc)},${f(cy - 68 * sc)} ${f(cx + 128 * sc)},${f(y + h)} ${f(cx - 102 * sc)},${f(y + h)}" fill="#E5E7EB" fill-opacity="0.14" />
        <!-- Tall arched monochrome window frame -->
        <path d="M ${f(cx - 48 * sc)} ${f(cy + 42 * sc)} L ${f(cx - 48 * sc)} ${f(cy - 26 * sc)} A ${f(48 * sc)} ${f(48 * sc)} 0 0 1 ${f(cx + 48 * sc)} ${f(cy - 26 * sc)} L ${f(cx + 48 * sc)} ${f(cy + 42 * sc)} Z" fill="#D1D5DB" fill-opacity="0.22" stroke="#E5E7EB" stroke-opacity="0.58" stroke-width="${f(2 * sc)}" />
        <line x1="${f(cx)}" y1="${f(cy - 74 * sc)}" x2="${f(cx)}" y2="${f(cy + 42 * sc)}" stroke="#111316" stroke-width="${f(3 * sc)}" />
        <line x1="${f(cx - 48 * sc)}" y1="${f(cy - 8 * sc)}" x2="${f(cx + 48 * sc)}" y2="${f(cy - 8 * sc)}" stroke="#111316" stroke-width="${f(3 * sc)}" />
        <!-- Dark floor horizon -->
        <rect x="${x}" y="${f(cy + 42 * sc)}" width="${w}" height="${f(h)}" fill="#0D0E12" />
      <!-- Moody backlit silhouette with natural neck & coat shoulders -->
        <circle cx="${f(cx - 8 * sc)}" cy="${f(cy + 1 * sc)}" r="${f(10.5 * sc)}" fill="#090A0D" />
        <rect x="${f(cx - 12.5 * sc)}" y="${f(cy + 10 * sc)}" width="${f(9 * sc)}" height="${f(8 * sc)}" fill="#090A0D" />
        <path d="M ${f(cx - 32 * sc)} ${f(cy + 62 * sc)} L ${f(cx - 28 * sc)} ${f(cy + 24 * sc)} Q ${f(cx - 24 * sc)} ${f(cy + 15 * sc)} ${f(cx - 8 * sc)} ${f(cy + 15 * sc)} Q ${f(cx + 8 * sc)} ${f(cy + 15 * sc)} ${f(cx + 12 * sc)} ${f(cy + 24 * sc)} L ${f(cx + 16 * sc)} ${f(cy + 62 * sc)} Z" fill="#090A0D" />
        <!-- Subtle oxblood window rain accent dot -->
        <circle cx="${f(cx + 34 * sc)}" cy="${f(cy - 34 * sc)}" r="${f(2.6 * sc)}" fill="#DC2626" fill-opacity="0.88" />
      `;
    } else if (idx === 1) {
      // Minimalist silver-halide overhead vinyl turntable with crimson power dot
      art = `
        <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${slotId}MonoBg)" />
        <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${slotId}Beam)" />
        <!-- Deck chassis -->
        <rect x="${f(cx - 118 * sc)}" y="${f(cy - 76 * sc)}" width="${f(236 * sc)}" height="${f(152 * sc)}" rx="${f(8 * sc)}" fill="#20242A" stroke="#64748B" stroke-opacity="0.45" stroke-width="${f(1.5 * sc)}" />
        <!-- Platter & grooves -->
        <circle cx="${f(cx - 18 * sc)}" cy="${f(cy)}" r="${f(62 * sc)}" fill="#0C0D10" stroke="#9CA3AF" stroke-opacity="0.4" stroke-width="${f(1.8 * sc)}" />
        <circle cx="${f(cx - 18 * sc)}" cy="${f(cy)}" r="${f(51 * sc)}" fill="none" stroke="#FFFFFF" stroke-opacity="0.16" stroke-width="1" />
        <circle cx="${f(cx - 18 * sc)}" cy="${f(cy)}" r="${f(40 * sc)}" fill="none" stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="1" />
        <circle cx="${f(cx - 18 * sc)}" cy="${f(cy)}" r="${f(29 * sc)}" fill="none" stroke="#FFFFFF" stroke-opacity="0.15" stroke-width="1" />
        <!-- Light reflection wedge -->
        <path d="M ${f(cx - 56 * sc)} ${f(cy - 44 * sc)} A ${f(58 * sc)} ${f(58 * sc)} 0 0 1 ${f(cx + 22 * sc)} ${f(cy - 44 * sc)} L ${f(cx - 18 * sc)} ${f(cy)} Z" fill="#FFFFFF" fill-opacity="0.11" />
        <!-- Center crimson-accent record label -->
        <circle cx="${f(cx - 18 * sc)}" cy="${f(cy)}" r="${f(18 * sc)}" fill="#991B1B" />
        <circle cx="${f(cx - 18 * sc)}" cy="${f(cy)}" r="${f(4 * sc)}" fill="#E5E7EB" />
        <!-- Pivot & tonearm -->
        <circle cx="${f(cx + 80 * sc)}" cy="${f(cy - 40 * sc)}" r="${f(12 * sc)}" fill="#374151" stroke="#CBD5E1" stroke-opacity="0.6" stroke-width="1.5" />
        <line x1="${f(cx + 80 * sc)}" y1="${f(cy - 40 * sc)}" x2="${f(cx + 28 * sc)}" y2="${f(cy + 26 * sc)}" stroke="#E5E7EB" stroke-width="${f(3.6 * sc)}" stroke-linecap="round" />
        <rect x="${f(cx + 20 * sc)}" y="${f(cy + 22 * sc)}" width="${f(14 * sc)}" height="${f(8 * sc)}" rx="2" transform="rotate(-38, ${f(cx + 27 * sc)}, ${f(cy + 26 * sc)})" fill="#F8FAFC" />
        <!-- Glowing crimson power LED -->
        <circle cx="${f(cx + 86 * sc)}" cy="${f(cy + 52 * sc)}" r="${f(7 * sc)}" fill="#DC2626" fill-opacity="0.35" filter="url(#${slotId}Blur)" />
        <circle cx="${f(cx + 86 * sc)}" cy="${f(cy + 52 * sc)}" r="${f(3.2 * sc)}" fill="#EF4444" />
      `;
    } else if (idx === 2) {
      // Noir side-view lone vintage streetlamp with warm mist cone on wet midnight curb
      art = `
        <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${slotId}MonoBg)" />
        <!-- Misty city skyline far back -->
        <path d="M ${x} ${f(cy + 36 * sc)} L ${x} ${f(cy - 8 * sc)} L ${f(cx - 104 * sc)} ${f(cy - 8 * sc)} L ${f(cx - 104 * sc)} ${f(cy + 12 * sc)} L ${f(cx - 56 * sc)} ${f(cy + 12 * sc)} L ${f(cx - 56 * sc)} ${f(cy - 22 * sc)} L ${f(cx - 12 * sc)} ${f(cy - 22 * sc)} L ${f(cx - 12 * sc)} ${f(cy + 18 * sc)} L ${f(cx + 42 * sc)} ${f(cy + 18 * sc)} L ${f(cx + 42 * sc)} ${f(cy - 14 * sc)} L ${f(cx + 96 * sc)} ${f(cy - 14 * sc)} L ${f(cx + 96 * sc)} ${f(cy + 36 * sc)} Z" fill="#121418" />
        <!-- Dramatic diagonal streetlamp light cone cutting mist -->
        <polygon points="${f(cx - 18 * sc)},${f(cy - 52 * sc)} ${f(cx + 6 * sc)},${f(cy - 52 * sc)} ${f(cx + 88 * sc)},${f(cy + 58 * sc)} ${f(cx - 88 * sc)},${f(cy + 58 * sc)}" fill="#E5E7EB" fill-opacity="0.16" />
        <!-- Tall vintage streetlamp on left-center -->
        <line x1="${f(cx - 42 * sc)}" y1="${f(cy - 56 * sc)}" x2="${f(cx - 42 * sc)}" y2="${f(cy + 62 * sc)}" stroke="#0A0B0E" stroke-width="${f(5.5 * sc)}" />
        <path d="M ${f(cx - 42 * sc)} ${f(cy - 52 * sc)} Q ${f(cx - 24 * sc)} ${f(cy - 68 * sc)} ${f(cx - 6 * sc)} ${f(cy - 52 * sc)}" fill="none" stroke="#0A0B0E" stroke-width="${f(4 * sc)}" />
        <circle cx="${f(cx - 6 * sc)}" cy="${f(cy - 50 * sc)}" r="${f(22 * sc)}" fill="#F8FAFC" fill-opacity="0.34" filter="url(#${slotId}Blur)" />
        <circle cx="${f(cx - 6 * sc)}" cy="${f(cy - 50 * sc)}" r="${f(5 * sc)}" fill="#FFFFFF" />
        <!-- Soft drifting rain streaks inside spotlight cone -->
        <g stroke="#F8FAFC" stroke-opacity="0.3" stroke-width="1">
          <line x1="${f(cx - 28 * sc)}" y1="${f(cy - 22 * sc)}" x2="${f(cx - 34 * sc)}" y2="${f(cy + 8 * sc)}" />
          <line x1="${f(cx - 2 * sc)}" y1="${f(cy - 34 * sc)}" x2="${f(cx - 8 * sc)}" y2="${f(cy + 2 * sc)}" />
          <line x1="${f(cx + 18 * sc)}" y1="${f(cy - 18 * sc)}" x2="${f(cx + 12 * sc)}" y2="${f(cy + 16 * sc)}" />
          <line x1="${f(cx + 38 * sc)}" y1="${f(cy + 2 * sc)}" x2="${f(cx + 32 * sc)}" y2="${f(cy + 34 * sc)}" />
        </g>
        <!-- Wet midnight asphalt reflection + faint crimson tail glow -->
        <rect x="${x}" y="${f(cy + 46 * sc)}" width="${w}" height="${f(h)}" fill="#090A0D" />
        <ellipse cx="${f(cx - 6 * sc)}" cy="${f(cy + 58 * sc)}" rx="${f(48 * sc)}" ry="${f(5 * sc)}" fill="#E5E7EB" fill-opacity="0.22" filter="url(#${slotId}Blur)" />
        <ellipse cx="${f(cx + 82 * sc)}" cy="${f(cy + 48 * sc)}" rx="${f(16 * sc)}" ry="${f(4 * sc)}" fill="#DC2626" fill-opacity="0.72" filter="url(#${slotId}Blur)" />
        <circle cx="${f(cx + 82 * sc)}" cy="${f(cy + 42 * sc)}" r="${f(2.6 * sc)}" fill="#EF4444" />
      `;
    } else {
      // Dramatic stage spotlight beams cutting through smoky darkness with mic stand
      art = `
        <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#0A0B0E" />
        <!-- Overhead diagonal stage spotlights -->
        <polygon points="${f(cx - 92 * sc)},${y} ${f(cx - 56 * sc)},${y} ${f(cx + 56 * sc)},${f(y + h)} ${f(cx - 64 * sc)},${f(y + h)}" fill="#E5E7EB" fill-opacity="0.16" />
        <polygon points="${f(cx + 56 * sc)},${y} ${f(cx + 92 * sc)},${y} ${f(cx + 64 * sc)},${f(y + h)} ${f(cx - 56 * sc)},${f(y + h)}" fill="#F8FAFC" fill-opacity="0.12" />
        <!-- Subtle oxblood rim glow -->
        <ellipse cx="${f(cx)}" cy="${f(cy + 32 * sc)}" rx="${f(72 * sc)}" ry="${f(26 * sc)}" fill="#B91C1C" fill-opacity="0.28" filter="url(#${slotId}Blur)" />
        <!-- Smoked stage floor mist -->
        <ellipse cx="${f(cx - 58 * sc)}" cy="${f(cy + 68 * sc)}" rx="${f(92 * sc)}" ry="${f(22 * sc)}" fill="#E5E7EB" fill-opacity="0.14" filter="url(#${slotId}Blur)" />
        <ellipse cx="${f(cx + 62 * sc)}" cy="${f(cy + 72 * sc)}" rx="${f(86 * sc)}" ry="${f(20 * sc)}" fill="#CBD5E1" fill-opacity="0.12" filter="url(#${slotId}Blur)" />
        <!-- Minimalist stage mic stand silhouette -->
        <line x1="${f(cx)}" y1="${f(cy - 12 * sc)}" x2="${f(cx)}" y2="${f(y + h)}" stroke="#F1F5F9" stroke-opacity="0.88" stroke-width="${f(3.2 * sc)}" />
        <line x1="${f(cx - 18 * sc)}" y1="${f(cy - 22 * sc)}" x2="${f(cx + 10 * sc)}" y2="${f(cy - 8 * sc)}" stroke="#F1F5F9" stroke-width="${f(3.4 * sc)}" stroke-linecap="round" />
        <ellipse cx="${f(cx - 21 * sc)}" cy="${f(cy - 23 * sc)}" rx="${f(6.5 * sc)}" ry="${f(8.5 * sc)}" transform="rotate(-26, ${f(cx - 21 * sc)}, ${f(cy - 23 * sc)})" fill="#0A0B0E" stroke="#F8FAFC" stroke-width="${f(2 * sc)}" />
      `;
    }

    return `
      <defs>${defs}</defs>
      ${art}
      <line x1="${f(x)}" y1="${f(y + h - 24)}" x2="${f(x + w)}" y2="${f(y + h - 24)}" stroke="#FFFFFF" stroke-opacity="0.12" stroke-width="1" />
      <circle cx="${f(x + 15)}" cy="${f(y + 17)}" r="2.8" fill="#DC2626" />
      <text x="${f(x + 23)}" y="${f(y + 20.5)}" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="9" font-weight="700" fill="#E5E7EB" fill-opacity="0.85" letter-spacing="0.8">0${idx + 1}</text>
      <text x="${f(x + w - 12)}" y="${f(y + h - 8)}" text-anchor="end" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="12" fill="#E5E7EB" fill-opacity="0.9">${escapeXml(label)}</text>
    `;
  };

  return makeScene();
}

/* ============================================================================
 * PURE-JS PDF 1.4 WRAPPER
 * ============================================================================ */

async function pngBufferToPdfBuffer(pngBuffer) {
  const meta = await sharp(pngBuffer).metadata();
  const pxW = Math.max(100, meta.width || 600);
  const pxH = Math.max(100, meta.height || 1200);

  const jpegBuf = await sharp(pngBuffer)
    .flatten({ background: '#FFFFFF' })
    .jpeg({ quality: 92, progressive: false })
    .toBuffer();

  const scale = 612 / Math.max(pxW, pxH);
  const pageW = +(pxW * scale).toFixed(2);
  const pageH = +(pxH * scale).toFixed(2);

  const chunks = [];
  const offsets = [0];
  let cursor = 0;

  const push = (data) => {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'latin1');
    chunks.push(buf);
    cursor += buf.length;
  };

  push('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');
  offsets.push(cursor);
  push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  offsets.push(cursor);
  push('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
  offsets.push(cursor);
  push(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );
  offsets.push(cursor);
  push(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pxW} /Height ${pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBuf.length} >>\nstream\n`
  );
  push(jpegBuf);
  push('\nendstream\nendobj\n');

  const contentStream = `q\n${pageW} 0 0 ${pageH} 0 0 cm\n/Im0 Do\nQ\n`;
  offsets.push(cursor);
  push(`5 0 obj\n<< /Length ${Buffer.byteLength(contentStream, 'latin1')} >>\nstream\n${contentStream}endstream\nendobj\n`);

  const xrefPos = cursor;
  push(`xref\n0 ${offsets.length}\n`);
  push('0000000000 65535 f \n');
  for (let i = 1; i < offsets.length; i++) {
    push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  push(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);
  return Buffer.concat(chunks);
}

/* ============================================================================
 * MAIN PHOTOBOOTH RENDERER
 * ============================================================================ */

async function renderPhotobooth(options = {}) {
  const slots = Math.min(4, Math.max(1, Number(options.slots) || 1));
  const stripMode = options.stripMode === '2strip' ? '2strip' : 'single';
  const styleKey = resolveBoothStyle(options.style) || 'hindia';
  const format = String(options.format || 'png').toLowerCase() === 'pdf' ? 'pdf' : 'png';
  const isTwoStrip = stripMode === '2strip';

  // Intentional editorial canvas proportions per musician
  const stripW = isTwoStrip ? 392 : 472;
  const padX = styleKey === 'salpriadi' ? (isTwoStrip ? 40 : 48) : styleKey === 'rumahsakit' ? (isTwoStrip ? 38 : 46) : isTwoStrip ? 34 : 42;
  const gapBetweenStrips = isTwoStrip ? (styleKey === 'rumahsakit' ? 28 : styleKey === 'hindia' ? 28 : styleKey === 'alkateri' ? 26 : 22) : 0;
  const headerH =
    styleKey === 'rumahsakit'
      ? 88
      : styleKey === 'hindia'
        ? 92
        : styleKey === 'salpriadi'
          ? slots === 1
            ? 100
            : 88
          : 78;
  const footerH = styleKey === 'salpriadi' ? 112 : styleKey === 'rumahsakit' ? 118 : styleKey === 'hindia' ? 102 : 84;
  const slotGap = slots === 1 ? 0 : styleKey === 'salpriadi' ? 30 : styleKey === 'rumahsakit' ? 32 : 18;
  const slotW = stripW - padX * 2;
  const slotH =
    slots === 1
      ? Math.round(slotW * 1.16)
      : slots === 2
      ? Math.round(slotW * 0.78)
      : slots === 3
      ? Math.round(slotW * 0.7)
      : Math.round(slotW * 0.64);

  const stripH = headerH + slots * slotH + Math.max(0, slots - 1) * slotGap + footerH;
  const outerPadX = styleKey === 'alkateri' ? 58 : styleKey === 'rumahsakit' ? 44 : styleKey === 'hindia' ? 46 : 42;
  const outerPadY = styleKey === 'alkateri' ? 60 : styleKey === 'rumahsakit' ? 40 : 38;
  const canvasW = outerPadX * 2 + (isTwoStrip ? stripW * 2 + gapBetweenStrips : stripW);
  const canvasH = outerPadY * 2 + stripH;

  const photoUrls = await prepareSlotDataUrls(options.photoBuffers || [], slotW, slotH, styleKey, options.photoTransforms || []);

  // Per-style SVG <defs>
  const buildDefs = () => {
    if (styleKey === 'alkateri') {
      return `
        <linearGradient id="alkDeepOcean" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#19B5E2" />
          <stop offset="28%" stop-color="#35CBF0" />
          <stop offset="37.6%" stop-color="#7EE8FA" />
          <stop offset="38.2%" stop-color="#0D7E91" />
          <stop offset="66%" stop-color="#064A5E" />
          <stop offset="100%" stop-color="#021F2D" />
        </linearGradient>
        <radialGradient id="alkHorizonGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#E0F7FA" stop-opacity="0.62" />
          <stop offset="55%" stop-color="#67E8F9" stop-opacity="0.2" />
          <stop offset="100%" stop-color="#0D7E91" stop-opacity="0" />
        </radialGradient>
        <linearGradient id="alkGodRay" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#E0F7FA" stop-opacity="0.9" />
          <stop offset="60%" stop-color="#67E8F9" stop-opacity="0.22" />
          <stop offset="100%" stop-color="#064A5E" stop-opacity="0" />
        </linearGradient>
        <linearGradient id="pbAlkPaper" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#F7F5F0" />
          <stop offset="48%" stop-color="#ECEAE4" />
          <stop offset="100%" stop-color="#F3F2ED" />
        </linearGradient>
        <linearGradient id="alkCreaseV" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#C8C5BC" stop-opacity="0" />
          <stop offset="46%" stop-color="#B5B2A8" stop-opacity="0.34" />
          <stop offset="50%" stop-color="#FFFFFF" stop-opacity="0.72" />
          <stop offset="56%" stop-color="#CCC9C0" stop-opacity="0.2" />
          <stop offset="100%" stop-color="#C8C5BC" stop-opacity="0" />
        </linearGradient>
        <linearGradient id="alkCreaseH" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#C8C5BC" stop-opacity="0" />
          <stop offset="45%" stop-color="#B5B2A8" stop-opacity="0.3" />
          <stop offset="50%" stop-color="#FFFFFF" stop-opacity="0.76" />
          <stop offset="58%" stop-color="#CCC9C0" stop-opacity="0.18" />
          <stop offset="100%" stop-color="#C8C5BC" stop-opacity="0" />
        </linearGradient>
        <filter id="alkSoftGlow" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="2.2" /></filter>
        <filter id="pbShadow" x="-10%" y="-8%" width="122%" height="122%"><feDropShadow dx="0" dy="14" stdDeviation="16" flood-color="#011621" flood-opacity="0.48" /></filter>
        <filter id="pbGrain" x="0%" y="0%" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.78" numOctaves="2" seed="14" result="n" />
          <feColorMatrix type="saturate" values="0" in="n" result="g" />
          <feComponentTransfer in="g"><feFuncA type="linear" slope="0.06" /></feComponentTransfer>
        </filter>
      `;
    }

    if (styleKey === 'salpriadi') {
      return `
        <linearGradient id="pbSalOuter" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#291E24" />
          <stop offset="46%" stop-color="#1E1721" />
          <stop offset="100%" stop-color="#3B2926" />
        </linearGradient>
        <radialGradient id="pbSalCandle" cx="24%" cy="18%" r="58%">
          <stop offset="0%" stop-color="#E7A977" stop-opacity="0.28" />
          <stop offset="52%" stop-color="#9333EA" stop-opacity="0.12" />
          <stop offset="100%" stop-color="#000000" stop-opacity="0" />
        </radialGradient>
        <radialGradient id="pbSalPlum" cx="82%" cy="84%" r="52%">
          <stop offset="0%" stop-color="#A855F7" stop-opacity="0.24" />
          <stop offset="100%" stop-color="#000000" stop-opacity="0" />
        </radialGradient>
        <linearGradient id="pbSalDark" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#1A161C" />
          <stop offset="48%" stop-color="#100F13" />
          <stop offset="100%" stop-color="#1E171E" />
        </linearGradient>
        <radialGradient id="pbSalDarkGlow" cx="22%" cy="14%" r="65%">
          <stop offset="0%" stop-color="#C084FC" stop-opacity="0.16" />
          <stop offset="100%" stop-color="#000000" stop-opacity="0" />
        </radialGradient>
        <linearGradient id="pbSalCream" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#FAF5EC" />
          <stop offset="55%" stop-color="#F2ECE1" />
          <stop offset="100%" stop-color="#EAE1D3" />
        </linearGradient>
        <radialGradient id="pbSalCreamGlow" cx="84%" cy="12%" r="60%">
          <stop offset="0%" stop-color="#FDE6C4" stop-opacity="0.58" />
          <stop offset="100%" stop-color="#F2ECE1" stop-opacity="0" />
        </radialGradient>
        <filter id="pbShadow" x="-10%" y="-8%" width="122%" height="122%"><feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#090608" flood-opacity="0.58" /></filter>
        <filter id="pbGrain" x="0%" y="0%" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.92" numOctaves="2" seed="6" result="n" />
          <feColorMatrix type="saturate" values="0" in="n" result="g" />
          <feComponentTransfer in="g"><feFuncA type="linear" slope="0.052" /></feComponentTransfer>
        </filter>
      `;
    }

    if (styleKey === 'hindia') {
      return `
        <linearGradient id="pbHinOuter" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#0E1013" />
          <stop offset="52%" stop-color="#1E2228" />
          <stop offset="100%" stop-color="#101216" />
        </linearGradient>
        <radialGradient id="pbHinSpot" cx="76%" cy="14%" r="62%">
          <stop offset="0%" stop-color="#E5E7EB" stop-opacity="0.28" />
          <stop offset="58%" stop-color="#6B7280" stop-opacity="0.08" />
          <stop offset="100%" stop-color="#000000" stop-opacity="0" />
        </radialGradient>
        <linearGradient id="pbHinStripL" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#1F2227" />
          <stop offset="52%" stop-color="#353A43" />
          <stop offset="100%" stop-color="#191C21" />
        </linearGradient>
        <linearGradient id="pbHinStripR" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#C8CDD4" />
          <stop offset="46%" stop-color="#E3E6EA" />
          <stop offset="100%" stop-color="#8B929E" />
        </linearGradient>
        <linearGradient id="hinDoveGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#FFFFFF" />
          <stop offset="58%" stop-color="#6B7280" />
          <stop offset="100%" stop-color="#0F172A" />
        </linearGradient>
        <filter id="pbShadow" x="-10%" y="-8%" width="122%" height="122%"><feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#000000" flood-opacity="0.62" /></filter>
        <filter id="pbGrain" x="0%" y="0%" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.88" numOctaves="2" seed="21" result="n" />
          <feColorMatrix type="saturate" values="0" in="n" result="g" />
          <feComponentTransfer in="g"><feFuncA type="linear" slope="0.068" /></feComponentTransfer>
        </filter>
      `;
    }

    // rumahsakit — loud Y2K campaign poster
    return `
      <linearGradient id="pbRsBg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#F6FF3D" />
        <stop offset="52%" stop-color="#DCF51B" />
        <stop offset="100%" stop-color="#B9DD0A" />
      </linearGradient>
      <linearGradient id="pbRsViolet" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#29084D" />
        <stop offset="52%" stop-color="#531180" />
        <stop offset="100%" stop-color="#1A0530" />
      </linearGradient>
      <linearGradient id="pbRsChrome" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#FFFFFF" />
        <stop offset="42%" stop-color="#CBD5E1" />
        <stop offset="54%" stop-color="#475569" />
        <stop offset="100%" stop-color="#F8FAFC" />
      </linearGradient>
      <pattern id="pbRsHalftone" width="11" height="11" patternUnits="userSpaceOnUse" patternTransform="rotate(24)">
        <circle cx="3.2" cy="3.2" r="2.3" fill="#829600" fill-opacity="0.38" />
      </pattern>
      <pattern id="pbRsHalftonePink" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(24)">
        <circle cx="2.2" cy="2.2" r="1.45" fill="#F43FA5" fill-opacity="0.34" />
      </pattern>
      <pattern id="pbRsStripe" width="16" height="16" patternUnits="userSpaceOnUse" patternTransform="rotate(-32)">
        <rect x="0" y="0" width="6" height="16" fill="#F43FA5" fill-opacity="0.22" />
      </pattern>
      <filter id="pbRsFlare" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="5" /></filter>
      <filter id="pbShadow" x="-10%" y="-8%" width="122%" height="122%"><feDropShadow dx="7" dy="10" stdDeviation="0" flood-color="#F43FA5" flood-opacity="0.92" /></filter>
    `;
  };

  const clipDefs = [];
  const stripNodes = [];
  const overlayDoves = [];
  const stripCount = isTwoStrip ? 2 : 1;

  for (let sIdx = 0; sIdx < stripCount; sIdx++) {
    const sx = outerPadX + sIdx * (stripW + gapBetweenStrips);
    const sy = outerPadY;
    const isRightStrip = sIdx === 1;
    const isDarkSal = styleKey === 'salpriadi' && !isRightStrip;

    // 1. Strip base & textures
    let stripBg = '';
    if (styleKey === 'alkateri') {
      stripBg = `
        <g filter="url(#pbShadow)">
          <rect x="${sx}" y="${sy}" width="${stripW}" height="${stripH}" fill="url(#pbAlkPaper)" />
          <!-- Stepped cut collage notches & cyan micro-slits matching 063502 -->
          <rect x="${sx - 10}" y="${sy + Math.round(stripH * 0.6)}" width="16" height="${Math.round(stripH * 0.36)}" fill="#EFECE6" />
          <rect x="${sx + stripW - 6}" y="${sy + 28}" width="16" height="${Math.round(stripH * 0.56)}" fill="#F6F5F0" />
        </g>
        <!-- Iconic subtle cotton-paper fold crease -->
        <rect x="${sx + stripW / 2 - 5}" y="${sy}" width="10" height="${stripH}" fill="url(#alkCreaseV)" opacity="0.62" />
        <rect x="${sx}" y="${sy + Math.round(stripH * 0.44) - 5}" width="${stripW}" height="10" fill="url(#alkCreaseH)" opacity="0.58" />
        <!-- Sharp cyan interlocking micro-slits -->
        <line x1="${sx}" y1="${sy + Math.round(stripH * 0.6)}" x2="${sx}" y2="${sy + Math.round(stripH * 0.6) + 52}" stroke="#35CBF0" stroke-width="2.4" />
        <line x1="${sx + stripW}" y1="${sy + 28}" x2="${sx + stripW}" y2="${sy + 86}" stroke="#35CBF0" stroke-width="2.4" />
        <!-- Subtle oceanic footer wash inside paper strip -->
        <rect x="${sx}" y="${sy + stripH - 58}" width="${stripW}" height="58" fill="#0E7E91" fill-opacity="0.065" />
      `;
    } else if (styleKey === 'salpriadi') {
      stripBg = `
        <g filter="url(#pbShadow)">
          <rect x="${sx}" y="${sy}" width="${stripW}" height="${stripH}" rx="2" fill="url(#${isRightStrip ? 'pbSalCream' : 'pbSalDark'})" />
          <rect x="${sx}" y="${sy}" width="${stripW}" height="${stripH}" rx="2" fill="url(#${isRightStrip ? 'pbSalCreamGlow' : 'pbSalDarkGlow'})" />
        </g>
        <!-- Archival fine hairline frame inset -->
        <rect x="${sx + 10}" y="${sy + 10}" width="${stripW - 20}" height="${stripH - 20}" fill="none" stroke="${isDarkSal ? '#F5EBE0' : '#4C1D95'}" stroke-opacity="${isDarkSal ? 0.14 : 0.16}" stroke-width="0.9" />
      `;
    } else if (styleKey === 'hindia') {
      const sprocketMarks = [];
      for (let py = sy + 22; py < sy + stripH - 18; py += 34) {
        sprocketMarks.push(`<rect x="${sx + 9}" y="${py}" width="6" height="10" rx="1.5" fill="${isRightStrip ? '#111827' : '#F8FAFC'}" fill-opacity="0.22" />`);
        sprocketMarks.push(`<rect x="${sx + stripW - 15}" y="${py}" width="6" height="10" rx="1.5" fill="${isRightStrip ? '#111827' : '#F8FAFC'}" fill-opacity="0.22" />`);
      }
      const filmMarkers = [];
      for (let i = 0; i < slots; i++) {
        const my = sy + headerH + i * (slotH + slotGap) + Math.round(slotH / 2);
        const mx = sx + stripW - 22;
        filmMarkers.push(
          `<text x="${mx}" y="${my}" text-anchor="middle" transform="rotate(90, ${mx}, ${my})" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="8.5" font-weight="700" fill="${isRightStrip ? '#B91C1C' : '#EF4444'}" fill-opacity="0.88" letter-spacing="1.4">0${i + 1}A</text>`
        );
      }
      stripBg = `
        <g filter="url(#pbShadow)">
          <rect x="${sx}" y="${sy}" width="${stripW}" height="${stripH}" rx="3" fill="url(#${isRightStrip ? 'pbHinStripR' : 'pbHinStripL'})" />
        </g>
        <!-- Experimental torn diagonal tonal shard -->
        <polygon points="${sx},${sy + Math.round(stripH * 0.72)} ${sx + stripW},${sy + Math.round(stripH * 0.62)} ${sx + stripW},${sy + stripH} ${sx},${sy + stripH}" fill="${isRightStrip ? '#181A1F' : '#000000'}" fill-opacity="${isRightStrip ? 0.08 : 0.24}" />
        <!-- Brutalist crimson editorial bar accent -->
        <rect x="${sx}" y="${sy + 14}" width="6" height="${headerH - 28}" fill="${isRightStrip ? '#111827' : '#B91C1C'}" />
        <!-- 35mm film sprocket registration ticks & analog frame markers -->
        <g>${sprocketMarks.join('')}</g>
        <g>${filmMarkers.join('')}</g>
        <!-- Fine darkroom border -->
        <rect x="${sx}" y="${sy}" width="${stripW}" height="${stripH}" rx="3" fill="none" stroke="${isRightStrip ? '#FFFFFF' : '#94A3B8'}" stroke-opacity="0.28" stroke-width="1.2" />
      `;
    } else {
      // rumahsakit — clean iconic indie-pop campaign strip (no dummy dates, no cheesy clutter)
      stripBg = `
        <g filter="url(#pbShadow)">
          <rect x="${sx}" y="${sy}" width="${stripW}" height="${stripH}" rx="4" fill="url(#pbRsViolet)" />
        </g>
        <rect x="${sx}" y="${sy}" width="${stripW}" height="${stripH}" rx="4" fill="url(#pbRsHalftonePink)" opacity="0.65" />
        <!-- Refined architectural double inset line -->
        <rect x="${sx + 10}" y="${sy + 10}" width="${stripW - 20}" height="${stripH - 20}" rx="2" fill="none" stroke="#F2FF3A" stroke-opacity="0.5" stroke-width="1.2" />
        <!-- Subtle corner editorial accent bars -->
        <rect x="${sx + 10}" y="${sy + 10}" width="28" height="4" fill="#F2FF3A" />
        <rect x="${sx + stripW - 38}" y="${sy + stripH - 14}" width="28" height="4" fill="#F43FA5" />
      `;
    }

    // 2. Photo slot frames
    const slotNodes = [];
    for (let i = 0; i < slots; i++) {
      const fx = sx + padX;
      const fy = sy + headerH + i * (slotH + slotGap);
      const clipId = `pbClip_${sIdx}_${i}`;
      const rx = styleKey === 'hindia' ? 6 : styleKey === 'rumahsakit' ? 8 : 3;

      if (styleKey === 'salpriadi') {
        clipDefs.push(`<clipPath id="${clipId}"><ellipse cx="${fx + slotW / 2}" cy="${fy + slotH / 2}" rx="${slotW / 2}" ry="${slotH / 2}" /></clipPath>`);
      } else {
        clipDefs.push(`<clipPath id="${clipId}"><rect x="${fx}" y="${fy}" width="${slotW}" height="${slotH}" rx="${rx}" ry="${rx}" /></clipPath>`);
      }

      const photoUrl = photoUrls[i];
      const frameContent = photoUrl
        ? `<image href="${photoUrl}" xlink:href="${photoUrl}" x="${fx}" y="${fy}" width="${slotW}" height="${slotH}" preserveAspectRatio="xMidYMid slice" />`
        : buildDemoSlotPlaceholder(`pbDemo_${sIdx}_${i}`, fx, fy, slotW, slotH, styleKey, i, isDarkSal);

      let frameOverlay = '';
      if (styleKey === 'salpriadi') {
        // Soft dreamy ambient halo behind dark-strip ovals + organic fountain-pen scribbles
        const glowBehind = isDarkSal
          ? `<ellipse cx="${fx + slotW / 2}" cy="${fy + slotH / 2}" rx="${slotW / 2 + 12}" ry="${slotH / 2 + 10}" fill="#A855F7" fill-opacity="0.14" />`
          : '';
        frameOverlay = `
          ${glowBehind}
          ${buildArtisticScribbledOval(fx + slotW / 2, fy + slotH / 2, slotW / 2 + 4, slotH / 2 + 4, isDarkSal ? '#F5EBE0' : '#1E1528', i * 3 + sIdx * 7)}
        `;
      } else if (styleKey === 'hindia') {
        // Crisp editorial border + corner registration crop marks
        frameOverlay = `
          <rect x="${fx - 3}" y="${fy - 3}" width="${slotW + 6}" height="${slotH + 6}" rx="${rx + 2}" fill="none" stroke="${isRightStrip ? '#FFFFFF' : '#E5E7EB'}" stroke-width="3.6" />
          <g stroke="${isRightStrip ? '#111827' : '#B91C1C'}" stroke-width="1.8" stroke-linecap="square">
            <path d="M ${fx - 10} ${fy - 10} L ${fx - 1} ${fy - 10} M ${fx - 10} ${fy - 10} L ${fx - 10} ${fy - 1}" />
            <path d="M ${fx + slotW + 10} ${fy + slotH + 10} L ${fx + slotW + 1} ${fy + slotH + 10} M ${fx + slotW + 10} ${fy + slotH + 10} L ${fx + slotW + 10} ${fy + slotH + 1}" />
          </g>
        `;
      } else if (styleKey === 'alkateri') {
        // Clean architectural gallery mat line
        frameOverlay = `
          <rect x="${fx - 1}" y="${fy - 1}" width="${slotW + 2}" height="${slotH + 2}" rx="${rx}" fill="none" stroke="#0E7E91" stroke-opacity="0.34" stroke-width="1.4" />
        `;
      }

      if (styleKey === 'rumahsakit') {
        // Clean neo-editorial lime border + subtle magenta offset shadow (no cheesy stickers)
        slotNodes.push(`
          <rect x="${fx + 5}" y="${fy + 5}" width="${slotW}" height="${slotH}" rx="${rx}" fill="#F43FA5" fill-opacity="0.88" />
          <g clip-path="url(#${clipId})">${frameContent}</g>
          <rect x="${fx}" y="${fy}" width="${slotW}" height="${slotH}" rx="${rx}" fill="none" stroke="#F2FF3A" stroke-width="2.2" />
        `);
      } else {
        slotNodes.push(`
          <g clip-path="url(#${clipId})">${frameContent}</g>
          ${frameOverlay}
        `);
      }
    }

    // 3. Musician-specific editorial typography & storytelling details
    let deco = '';
    if (styleKey === 'alkateri') {
      deco = `
        <text x="${sx + padX}" y="${sy + 42}" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="14.5" font-weight="700" fill="#0C4A6E" letter-spacing="0.2">Neara Bot</text>
        <text x="${sx + stripW - padX}" y="${sy + 42}" text-anchor="end" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="10" font-weight="600" fill="#0284C7" letter-spacing="0.8">06°S · 106°E · 0${slots}</text>
        <line x1="${sx + padX}" y1="${sy + 54}" x2="${sx + stripW - padX}" y2="${sy + 54}" stroke="#0E7E91" stroke-opacity="0.24" stroke-width="1" />
        <line x1="${sx + padX}" y1="${sy + stripH - 58}" x2="${sx + stripW - padX}" y2="${sy + stripH - 58}" stroke="#0E7E91" stroke-opacity="0.2" stroke-width="1" />
        <text x="${sx + padX}" y="${sy + stripH - 34}" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="10.5" font-weight="500" fill="#0C4A6E" fill-opacity="0.86">${escapeXml(truncateText(options.caption || '@nearahost.id', 22))}</text>
        <text x="${sx + stripW - padX}" y="${sy + stripH - 34}" text-anchor="end" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="12.5" fill="#0E7E91">laut &amp; tenang</text>
      `;
    } else if (styleKey === 'salpriadi') {
      const ink = isDarkSal ? '#F5EBE0' : '#1E1528';
      const subInk = isDarkSal ? '#E7D8C9' : '#4C2A5E';
      const words = (() => {
        if (isTwoStrip) {
          if (slots === 1) return isDarkSal ? ['tak banyak yang kulihat'] : ['tapi banyak yang aku ingat'];
          if (slots === 2) return isDarkSal ? ['tak banyak', 'yang kulihat'] : ['tapi banyak', 'yang aku ingat'];
          if (slots === 3) return isDarkSal ? ['tak', 'banyak', 'yang kulihat'] : ['tapi', 'banyak', 'yang aku ingat'];
          return isDarkSal ? ['tak', 'banyak', 'yang', 'kulihat'] : ['tapi', 'banyak', 'yang aku', 'ingat'];
        }
        if (slots === 1) return ['tak banyak yang kulihat'];
        if (slots === 2) return ['tak banyak yang kulihat', 'tapi banyak yang aku ingat'];
        if (slots === 3) return ['tak banyak yang kulihat', 'tapi banyak', 'yang aku ingat'];
        return ['tak banyak', 'yang kulihat', 'tapi banyak', 'yang aku ingat'];
      })();
      const isApprovedFourTwoStrip = isTwoStrip && slots === 4;
      const wordMarkup =
        !isTwoStrip && slots === 1
          ? `<text x="${sx + stripW / 2}" y="${sy + headerH - 18}" text-anchor="middle" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="14" fill="${subInk}" fill-opacity="0.9">tak banyak yang kulihat</text>` +
            `<text x="${sx + stripW / 2}" y="${sy + headerH + slotH + 26}" text-anchor="middle" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="14" fill="${subInk}" fill-opacity="0.9">tapi banyak yang aku ingat</text>`
          : isTwoStrip && slots === 1
            ? `<text x="${sx + stripW / 2}" y="${sy + headerH - 18}" text-anchor="middle" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="14" fill="${subInk}" fill-opacity="0.9">${escapeXml(words[0])}</text>`
            : words
              .map((w, idx) => {
                const anchorRight = idx % 2 === 1;
                const wy =
                  isApprovedFourTwoStrip
                    ? sy + headerH + idx * (slotH + slotGap) + (idx === 0 ? 16 : -6)
                    : sy + headerH + idx * (slotH + slotGap) + (idx === 0 ? -8 : -9);
                const isSingleWordTop = w.length <= 6;
                const wx =
                  isApprovedFourTwoStrip || isSingleWordTop
                    ? anchorRight
                      ? sx + stripW - 22
                      : sx + 22
                    : anchorRight
                      ? sx + stripW - 26
                      : sx + 26;
                const fontSize = w.length > 18 ? 13 : 14;
                return `<text x="${wx}" y="${wy}" text-anchor="${anchorRight ? 'end' : 'start'}" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="${fontSize}" fill="${subInk}" fill-opacity="0.88">${escapeXml(w)}</text>`;
              })
              .join('');

      deco = `
        <text x="${sx + stripW / 2}" y="${sy + 42}" text-anchor="middle" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-weight="700" font-size="22" fill="${ink}" letter-spacing="0.4">✦ Neara Bot ✦</text>
        <text x="${sx + stripW / 2}" y="${sy + 60}" text-anchor="middle" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="8.5" fill="${subInk}" fill-opacity="0.7" letter-spacing="2.2">35MM · MEMORY NO. 0${slots}</text>
        ${wordMarkup}
        <!-- Tiny warm dust stars echoing 063938 -->
        <g fill="${isDarkSal ? '#E9D5FF' : '#6B21A8'}" opacity="0.68">
          <circle cx="${sx + 68}" cy="${sy + stripH - 58}" r="1.8" />
          <circle cx="${sx + 84}" cy="${sy + stripH - 46}" r="1.2" />
          <circle cx="${sx + stripW - 72}" cy="${sy + stripH - 56}" r="1.8" />
          <circle cx="${sx + stripW - 56}" cy="${sy + stripH - 44}" r="1.2" />
        </g>
        <text x="${sx + stripW / 2}" y="${sy + stripH - 52}" text-anchor="middle" font-family="Liberation Serif, DejaVu Serif, serif" font-weight="700" font-size="27" fill="${ink}" letter-spacing="0.3">Foto Kita Blur</text>
        <text x="${sx + stripW / 2}" y="${sy + stripH - 32}" text-anchor="middle" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="11.5" fill="${subInk}" fill-opacity="0.78">${isDarkSal ? 'simpan yang hangat' : 'yang hilang tetap tinggal'}</text>
        <text x="${sx + stripW - 22}" y="${sy + stripH - 20}" text-anchor="end" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="8.5" font-weight="700" fill="${isDarkSal ? '#F6B982' : '#B45309'}" fill-opacity="0.72" letter-spacing="0.8">&apos;26 12 30</text>
        <path d="M ${sx + stripW / 2 - 44} ${sy + stripH - 18} Q ${sx + stripW / 2 - 14} ${sy + stripH - 28} ${sx + stripW / 2 + 6} ${sy + stripH - 16} T ${sx + stripW / 2 + 44} ${sy + stripH - 21}" fill="none" stroke="${ink}" stroke-opacity="0.86" stroke-width="1.6" stroke-linecap="round" />
      `;
    } else if (styleKey === 'hindia') {
      const ink = isRightStrip ? '#111827' : '#F3F4F6';
      const subInk = isRightStrip ? '#374151' : '#9CA3AF';
      const quote = 'Menari dengan Bayangan';
      deco = `
        <!-- Mixed-font experimental editorial header -->
        <text x="${sx + padX}" y="${sy + 48}" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-weight="700" font-size="29" fill="${ink}" letter-spacing="-0.6">${isRightStrip ? 'Neara Bot' : 'Hindia'}</text>
        <text x="${sx + stripW - padX}" y="${sy + 42}" text-anchor="end" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="9.5" font-weight="700" fill="${isRightStrip ? '#B91C1C' : '#DC2626'}" letter-spacing="1.2">ARCH. 0${slots}</text>
        <text x="${sx + padX}" y="${sy + 68}" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="9" fill="${subInk}" letter-spacing="1.8">${escapeXml(quote.toUpperCase())}</text>
        <line x1="${sx + padX}" y1="${sy + 77}" x2="${sx + stripW - padX}" y2="${sy + 77}" stroke="${ink}" stroke-opacity="0.32" stroke-width="1" />

        <!-- Bottom archival typography + barcode -->
        <text x="${sx + padX}" y="${sy + stripH - 48}" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-weight="700" font-size="24" fill="${ink}" letter-spacing="-0.4">everything u are</text>
        <text x="${sx + padX}" y="${sy + stripH - 26}" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="9" fill="${subInk}" letter-spacing="1.5">ED. 2026 · MONO 400</text>
        ${buildBarcodeSvg(sx + stripW - padX - 88, sy + stripH - 58, 88, 32, ink, 0.72, sIdx * 5 + 3)}
      `;

      // Queue sculptural doves staggered cleanly so they NEVER collide across strips or cover slot 01!
      if (isRightStrip) {
        overlayDoves.push(buildEditorialDove(sx + stripW - 18, sy + 72, 0.56, 16, true));
        if (slots >= 3) {
          overlayDoves.push(buildEditorialDove(sx + 18, sy + Math.round(stripH * 0.62), 0.48, -18, false));
        }
        overlayDoves.push(buildEditorialDove(sx + stripW - 22, sy + stripH - 94, 0.62, -14, true));
      } else {
        overlayDoves.push(buildEditorialDove(sx + 18, sy + 76, 0.54, -20, false));
        if (slots >= 3) {
          overlayDoves.push(buildEditorialDove(sx + stripW - 16, sy + Math.round(stripH * 0.34), 0.48, 20, true));
        }
        overlayDoves.push(buildEditorialDove(sx + 24, sy + stripH - 94, 0.62, 16, false));
      }
    } else {
      // rumahsakit — clean poetic lyric rhythm (Sal Priadi style) with Noto Sans Display + Noto Serif Display
      const rsLyrics = (() => {
        if (isTwoStrip) {
          if (slots === 1) return isRightStrip ? ['kalau kau bisa, silahkan saja'] : ['bunuh bunuhlah aku'];
          if (slots === 2) return isRightStrip ? ['kalau kau bisa', 'silahkan saja'] : ['bunuh', 'bunuhlah aku'];
          if (slots === 3) return isRightStrip ? ['kalau', 'kau bisa', 'silahkan saja'] : ['bunuh', 'bunuhlah', 'aku'];
          return isRightStrip ? ['kau', 'bisa', 'silahkan', 'saja'] : ['bunuh', 'bunuhlah', 'aku', 'kalau'];
        }
        if (slots === 1) return ['bunuh bunuhlah aku'];
        if (slots === 2) return ['bunuh bunuhlah aku', 'kalau kau bisa, silahkan saja'];
        if (slots === 3) return ['bunuh bunuhlah aku', 'kalau kau bisa', 'silahkan saja'];
        return ['bunuh', 'bunuhlah aku', 'kalau kau bisa', 'silahkan saja'];
      })();

      const lyricMarkup = rsLyrics
        .map((line, idx) => {
          const anchorRight = idx % 2 === 1;
          const wy = sy + headerH + idx * (slotH + slotGap) - 9;
          return `<text x="${anchorRight ? sx + stripW - padX : sx + padX}" y="${wy}" text-anchor="${anchorRight ? 'end' : 'start'}" font-family="Noto Serif Display, Liberation Serif, serif" font-style="italic" font-size="14.5" fill="#F2FF3A" fill-opacity="0.95">${escapeXml(line)}</text>`;
        })
        .join('');

      const footerLyric = isTwoStrip
        ? isRightStrip
          ? 'kalau kau bisa silahkan saja'
          : 'bunuh bunuhlah aku'
        : 'bunuh bunuhlah aku, kalau kau bisa silahkan saja';

      deco = `
        <!-- Clean modern header pairing with compact analog REC / STEREO chips -->
        <g transform="translate(${sx + padX}, ${sy + 21})">
          <rect x="0" y="0" width="44" height="15" rx="3" fill="#F43FA5" fill-opacity="0.22" stroke="#F43FA5" stroke-width="1" />
          <circle cx="9" cy="7.5" r="2.8" fill="#F43FA5" />
          <text x="16" y="10.8" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="8" font-weight="700" fill="#FFFDF5" letter-spacing="0.6">REC</text>
        </g>
        <text x="${sx + stripW - padX}" y="${sy + 32}" text-anchor="end" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="8" font-weight="700" fill="#F2FF3A" fill-opacity="0.82" letter-spacing="1.1">STEREO · 0${slots}</text>
        <text x="${sx + stripW / 2}" y="${sy + 55}" text-anchor="middle" font-family="Noto Serif Display, Liberation Serif, serif" font-style="italic" font-weight="700" font-size="${isTwoStrip ? '20' : '22'}" fill="#F2FF3A" letter-spacing="0.3">✦ Neara Bot ✦</text>
        <line x1="${sx + padX}" y1="${sy + 66}" x2="${sx + stripW - padX}" y2="${sy + 66}" stroke="#F43FA5" stroke-opacity="0.62" stroke-width="1.1" />

        ${lyricMarkup}

        <!-- Crisp modern rumahsakit wordmark (Noto Sans Display bold lowercase) -->
        <text x="${sx + stripW / 2 + 2.5}" y="${sy + stripH - 54 + 2.5}" text-anchor="middle" font-family="Noto Sans Display, Liberation Sans, sans-serif" font-size="40" font-weight="700" fill="#F43FA5" letter-spacing="-1.6">rumahsakit</text>
        <text x="${sx + stripW / 2}" y="${sy + stripH - 54}" text-anchor="middle" font-family="Noto Sans Display, Liberation Sans, sans-serif" font-size="40" font-weight="700" fill="#F2FF3A" letter-spacing="-1.6">rumahsakit</text>
        <text x="${sx + stripW / 2}" y="${sy + stripH - 29}" text-anchor="middle" font-family="Noto Serif Display, Liberation Serif, serif" font-style="italic" font-size="${isTwoStrip ? '12.5' : '11.5'}" fill="#FFFFFF" fill-opacity="0.88">${escapeXml(footerLyric)}</text>
      `;
    }

    stripNodes.push(`
      ${stripBg}
      ${slotNodes.join('')}
      ${deco}
    `);
  }

  // 4. Outer atmospheric canvas backdrop
  let outerBackdrop = '';
  if (styleKey === 'alkateri') {
    // EXACTLY 1 "alkateri" & 1 "kontemplasi" across entire canvas!
    outerBackdrop = `
      ${buildDeepOceanBackdrop(canvasW, canvasH, 0.39)}
      <text x="${outerPadX - 4}" y="36" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="28" font-weight="700" fill="#FFFFFF" letter-spacing="-1.1">alkateri</text>
      <text x="${canvasW - outerPadX + 4}" y="${canvasH - 14}" text-anchor="end" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="26" font-weight="700" fill="#FFFFFF" letter-spacing="-1">kontemplasi</text>
    `;
  } else if (styleKey === 'salpriadi') {
    outerBackdrop = `
      <rect width="${canvasW}" height="${canvasH}" fill="url(#pbSalOuter)" />
      <rect width="${canvasW}" height="${canvasH}" fill="url(#pbSalCandle)" />
      <rect width="${canvasW}" height="${canvasH}" fill="url(#pbSalPlum)" />
      <!-- Subtle cinematic diagonal window-blinds light beam -->
      <polygon points="0,0 ${Math.round(canvasW * 0.45)},0 ${Math.round(canvasW * 0.16)},${canvasH} 0,${canvasH}" fill="#FDE6C4" fill-opacity="0.045" />
      <!-- Dreamy golden dust motes floating in outer margins -->
      <g fill="#FDE6C4" opacity="0.46">
        <circle cx="18" cy="${Math.round(canvasH * 0.18)}" r="2.2" />
        <circle cx="26" cy="${Math.round(canvasH * 0.42)}" r="1.4" />
        <circle cx="${canvasW - 18}" cy="${Math.round(canvasH * 0.28)}" r="2.0" />
        <circle cx="${canvasW - 24}" cy="${Math.round(canvasH * 0.64)}" r="1.6" />
        <circle cx="${canvasW - 14}" cy="${Math.round(canvasH * 0.82)}" r="2.4" />
      </g>
    `;
  } else if (styleKey === 'hindia') {
    outerBackdrop = `
      <rect width="${canvasW}" height="${canvasH}" fill="url(#pbHinOuter)" />
      <rect width="${canvasW}" height="${canvasH}" fill="url(#pbHinSpot)" />
      <!-- Vertical ghosted editorial margin typography -->
      <text x="20" y="${Math.round(canvasH * 0.52)}" text-anchor="middle" transform="rotate(-90, 20, ${Math.round(canvasH * 0.52)})" font-family="Liberation Sans Narrow, Liberation Sans, sans-serif" font-size="16" font-weight="700" fill="#FFFFFF" fill-opacity="0.22" letter-spacing="8">EVERYTHING U ARE · HINDIA</text>
      <text x="${canvasW - 18}" y="${Math.round(canvasH * 0.52)}" text-anchor="middle" transform="rotate(90, ${canvasW - 18}, ${Math.round(canvasH * 0.52)})" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="10.5" font-weight="700" fill="#EF4444" fill-opacity="0.82" letter-spacing="5">NEARA BOT · ARCHIVE 2026</text>
    `;
  } else {
    // rumahsakit — clean iconic acid-chartreuse & halftone backdrop (zero dummy dates, tasteful indie-rock minimalism)
    outerBackdrop = `
      <rect width="${canvasW}" height="${canvasH}" fill="url(#pbRsBg)" />
      <rect width="${canvasW}" height="${canvasH}" fill="url(#pbRsHalftone)" opacity="0.7" />
      <rect width="${canvasW}" height="${canvasH}" fill="url(#pbRsStripe)" opacity="0.4" />
      <!-- Subtle peeking wireframe vinyl ring top-right -->
      <g transform="translate(${canvasW - 18}, 22)" opacity="0.34">
        <circle cx="0" cy="0" r="64" fill="none" stroke="#29084D" stroke-width="2" />
        <circle cx="0" cy="0" r="44" fill="none" stroke="#29084D" stroke-width="1" stroke-dasharray="5 5" />
        <circle cx="0" cy="0" r="14" fill="none" stroke="#29084D" stroke-width="1.6" />
      </g>
      <!-- Subtle peeking wireframe sphere bottom-left -->
      <g transform="translate(20, ${canvasH - 18})" opacity="0.32" fill="none" stroke="#F43FA5" stroke-width="1.8">
        <circle cx="0" cy="0" r="56" />
        <ellipse cx="0" cy="0" rx="56" ry="20" />
        <ellipse cx="0" cy="0" rx="24" ry="56" />
      </g>
      <!-- Soft diagonal white light streak -->
      <path d="M ${outerPadX - 18} -20 L ${canvasW - 10} ${canvasH + 20}" fill="none" stroke="#FFFFFF" stroke-width="10" stroke-opacity="0.36" filter="url(#pbRsFlare)" />
      <path d="M ${outerPadX - 18} -20 L ${canvasW - 10} ${canvasH + 20}" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-opacity="0.72" />
    `;
  }

  const svg = `
<svg width="${canvasW}" height="${canvasH}" viewBox="0 0 ${canvasW} ${canvasH}" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
  <defs>
    ${buildDefs()}
    ${clipDefs.join('\n    ')}
  </defs>
  ${outerBackdrop}
  ${stripNodes.join('\n')}
  ${overlayDoves.join('\n')}
  ${styleKey !== 'rumahsakit' ? `<rect width="${canvasW}" height="${canvasH}" fill="#808080" filter="url(#pbGrain)" opacity="0.48" pointer-events="none" />` : ''}
</svg>
  `;

  const finalSvg = await injectAppleEmojisInSvg(svg);
  const pngBuffer = await sharp(Buffer.from(finalSvg)).png({ compressionLevel: 8 }).toBuffer();
  if (format === 'pdf') {
    const pdfBuffer = await pngBufferToPdfBuffer(pngBuffer);
    return {
      buffer: pdfBuffer,
      previewPngBuffer: pngBuffer,
      mimeType: 'application/pdf',
      type: 'document',
      ext: 'pdf',
      width: canvasW,
      height: canvasH,
      styleKey,
      slots,
      stripMode,
    };
  }
  return {
    buffer: pngBuffer,
    mimeType: 'image/png',
    type: 'image',
    ext: 'png',
    width: canvasW,
    height: canvasH,
    styleKey,
    slots,
    stripMode,
  };
}

/* ============================================================================
 * INSTAGRAM FOLLOW REQUIREMENT CANVAS
 * ============================================================================ */

function buildInstagramIcon(x, y, size, color = '#FFFFFF') {
  const s = size / 48;
  return `
    <g transform="translate(${x}, ${y}) scale(${s.toFixed(4)})" fill="none" stroke="${color}" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round">
      <rect x="4" y="4" width="40" height="40" rx="11" />
      <circle cx="24" cy="24" r="9.5" />
      <circle cx="35.5" cy="12.5" r="2.2" fill="${color}" stroke="none" />
    </g>
  `;
}

async function renderBoothRequirementCard(options = {}) {
  const ownerIg = options.ownerIg || BOOTH_IG_ACCOUNTS.owner;
  const botIg = options.botIg || BOOTH_IG_ACCOUNTS.bot;
  const userName = truncateText(options.userName || 'Kak', 24);
  const aura = AURA_THEMES.bot;

  const svg = `
<svg width="1024" height="600" viewBox="0 0 1024 600" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
  <defs>
    <linearGradient id="reqBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#140A1E" />
      <stop offset="50%" stop-color="#0F172A" />
      <stop offset="100%" stop-color="#1B102E" />
    </linearGradient>
    <linearGradient id="reqIgGrad1" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#9333EA" />
      <stop offset="50%" stop-color="#C026D3" />
      <stop offset="100%" stop-color="#F97316" />
    </linearGradient>
    <linearGradient id="reqIgGrad2" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FF2E63" />
      <stop offset="50%" stop-color="#D946EF" />
      <stop offset="100%" stop-color="#7C3AED" />
    </linearGradient>
    <radialGradient id="reqGlowL" cx="18%" cy="28%" r="48%">
      <stop offset="0%" stop-color="#9333EA" stop-opacity="0.34" />
      <stop offset="100%" stop-color="#9333EA" stop-opacity="0" />
    </radialGradient>
    <radialGradient id="reqGlowR" cx="84%" cy="74%" r="50%">
      <stop offset="0%" stop-color="#0EA5E9" stop-opacity="0.24" />
      <stop offset="100%" stop-color="#0EA5E9" stop-opacity="0" />
    </radialGradient>
    <radialGradient id="reqFallbackGrad" cx="35%" cy="28%" r="76%">
      <stop offset="0%" stop-color="#24103B" />
      <stop offset="100%" stop-color="#0D0C1D" />
    </radialGradient>
    <pattern id="reqGrid" width="32" height="32" patternUnits="userSpaceOnUse">
      <path d="M 32 0 L 0 0 0 32" fill="none" stroke="#FFFFFF" stroke-opacity="0.04" stroke-width="1" />
    </pattern>
    <clipPath id="reqAvatarClip">
      <circle cx="868" cy="142" r="64" />
    </clipPath>
    <filter id="reqGlow" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="12" />
    </filter>
  </defs>

  <rect width="1024" height="600" fill="url(#reqBg)" />
  <rect width="1024" height="600" fill="url(#reqGrid)" />
  <rect width="1024" height="600" fill="url(#reqGlowL)" />
  <rect width="1024" height="600" fill="url(#reqGlowR)" />

  <rect x="34" y="34" width="956" height="532" rx="28" fill="#0B1120" fill-opacity="0.78" stroke="#FFFFFF" stroke-opacity="0.14" stroke-width="1.5" />
  <rect x="34" y="96" width="6" height="408" rx="3" fill="url(#reqIgGrad2)" />

  <rect x="76" y="72" width="234" height="36" rx="18" fill="#2E1065" stroke="#D946EF" stroke-opacity="0.55" stroke-width="1.2" />
  <circle cx="97" cy="90" r="4.5" fill="#F472B6" />
  <text x="112" y="95" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="12.5" font-weight="700" fill="#FCE7F3" letter-spacing="1.4">SYARAT PHOTOBOOTH</text>

  <text x="76" y="164" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="42" font-weight="700" fill="#FFFFFF" letter-spacing="-1">Follow Instagram Dulu Yuk!</text>
  <text x="76" y="204" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="18.5" fill="#CBD5E1">Halo ${escapeXml(userName)} — sebelum pakai <tspan font-family="JetBrains Mono, DejaVu Sans Mono, monospace" fill="#38BDF8">.booth</tspan>, wajib follow 2 akun IG ini ya:</text>

  <circle cx="868" cy="142" r="78" fill="url(#reqIgGrad2)" fill-opacity="0.45" filter="url(#reqGlow)" />
  <circle cx="868" cy="142" r="69" fill="none" stroke="url(#reqIgGrad2)" stroke-width="4" />
  ${buildWavingStickmanMarkup('req', 868, 142, 64, aura)}

  <rect x="76" y="246" width="424" height="128" rx="20" fill="#18122B" stroke="#A855F7" stroke-opacity="0.65" stroke-width="1.8" />
  <rect x="98" y="274" width="72" height="72" rx="18" fill="url(#reqIgGrad1)" />
  ${buildInstagramIcon(112, 288, 44, '#FFFFFF')}
  <text x="190" y="294" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="12" font-weight="700" fill="#D8B4FE" letter-spacing="1.4">AKUN OWNER</text>
  <text x="190" y="330" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="29" font-weight="700" fill="#FFFFFF" letter-spacing="-0.5">${escapeXml(ownerIg)}</text>
  <text x="190" y="355" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="11.5" fill="#94A3B8">instagram.com/${escapeXml(ownerIg.replace(/^@/, ''))}</text>

  <rect x="524" y="246" width="424" height="128" rx="20" fill="#16142A" stroke="#FF2E63" stroke-opacity="0.65" stroke-width="1.8" />
  <rect x="546" y="274" width="72" height="72" rx="18" fill="url(#reqIgGrad2)" />
  ${buildInstagramIcon(560, 288, 44, '#FFFFFF')}
  <text x="638" y="294" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="12" font-weight="700" fill="#F9A8D4" letter-spacing="1.4">AKUN BOT</text>
  <text x="638" y="330" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="29" font-weight="700" fill="#FFFFFF" letter-spacing="-0.5">${escapeXml(botIg)}</text>
  <text x="638" y="355" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="11.5" fill="#94A3B8">instagram.com/${escapeXml(botIg.replace(/^@/, ''))}</text>

  <rect x="76" y="402" width="872" height="94" rx="18" fill="#0F172A" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="1.2" />
  <text x="102" y="434" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="12" font-weight="700" fill="#38BDF8" letter-spacing="1">01. FOLLOW</text>
  <text x="102" y="460" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="14.5" fill="#E2E8F0">Follow kedua akun Instagram</text>
  <text x="102" y="480" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="13.5" fill="#94A3B8">${escapeXml(ownerIg)} &amp; ${escapeXml(botIg)}</text>

  <line x1="366" y1="418" x2="366" y2="482" stroke="#FFFFFF" stroke-opacity="0.1" />
  <text x="392" y="434" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="12" font-weight="700" fill="#D8B4FE" letter-spacing="1">02. KONFIRMASI</text>
  <text x="392" y="460" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="14.5" fill="#E2E8F0">Balas &quot;sudah follow&quot; / &quot;ya&quot;</text>
  <text x="392" y="480" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="13.5" fill="#94A3B8">atau jawab &quot;belum&quot; jika belum</text>

  <line x1="664" y1="418" x2="664" y2="482" stroke="#FFFFFF" stroke-opacity="0.1" />
  <text x="690" y="434" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="12" font-weight="700" fill="#FDE047" letter-spacing="1">03. FOTO BOOTH</text>
  <text x="690" y="460" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="14.5" fill="#E2E8F0">Pakai 4 style: alkateri, hindia,</text>
  <text x="690" y="480" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="13.5" fill="#94A3B8">salpriadi, rumahsakit (PNG/PDF)</text>

  <text x="76" y="534" font-family="Liberation Sans, DejaVu Sans, sans-serif" font-size="15" font-weight="700" fill="#FFFFFF">Neara Bot</text>
  <text x="154" y="534" font-family="Liberation Serif, DejaVu Serif, serif" font-style="italic" font-size="15" fill="#94A3B8">· Dekat Meski Jauh</text>
  <rect x="690" y="514" width="258" height="30" rx="15" fill="#1E293B" />
  <text x="819" y="534" text-anchor="middle" font-family="JetBrains Mono, DejaVu Sans Mono, monospace" font-size="11.5" font-weight="600" fill="#FDE047">Admin &amp; Owner bebas syarat</text>
</svg>
  `;

  const finalSvg = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(finalSvg)).png({ compressionLevel: 8 }).toBuffer();
}

module.exports = {
  BOOTH_IG_ACCOUNTS,
  BOOTH_STYLES,
  resolveBoothStyle,
  renderPhotobooth,
  renderBoothRequirementCard,
  pngBufferToPdfBuffer,
};
