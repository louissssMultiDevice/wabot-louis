'use strict';

/**
 * lib/presenterAnimator.js
 * Animated 2D Anime/Editorial Presenter Rig (audio-driven lip-sync, blinking,
 * brow & head gestures, torso breathing/leaning, and professional multi-pose hand gestures).
 */

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

// ---------------------------------------------------------------------------
// 1. WAV PCM Envelope Analyzer (drives real-time lip-sync & emphasis)
// ---------------------------------------------------------------------------

function parseWavPcm(wavBuffer) {
  if (!Buffer.isBuffer(wavBuffer) || wavBuffer.length < 44) {
    return { sampleRate: 24000, samples: new Float32Array(0) };
  }

  let sampleRate = 24000;
  let channels = 1;
  let bitsPerSample = 16;
  let dataOffset = 44;
  let dataSize = wavBuffer.length - 44;

  if (wavBuffer.toString('ascii', 0, 4) === 'RIFF' && wavBuffer.toString('ascii', 8, 12) === 'WAVE') {
    let offset = 12;
    while (offset + 8 <= wavBuffer.length) {
      const chunkId = wavBuffer.toString('ascii', offset, offset + 4);
      const chunkSize = wavBuffer.readUInt32LE(offset + 4);
      const bodyStart = offset + 8;
      if (chunkId === 'fmt ' && chunkSize >= 16 && bodyStart + 16 <= wavBuffer.length) {
        channels = wavBuffer.readUInt16LE(bodyStart + 2) || 1;
        sampleRate = wavBuffer.readUInt32LE(bodyStart + 4) || 24000;
        bitsPerSample = wavBuffer.readUInt16LE(bodyStart + 14) || 16;
      } else if (chunkId === 'data') {
        dataOffset = bodyStart;
        dataSize = Math.min(chunkSize, wavBuffer.length - bodyStart);
        break;
      }
      offset = bodyStart + chunkSize + (chunkSize % 2);
    }
  } else {
    dataOffset = 0;
    dataSize = wavBuffer.length;
  }

  const bytesPerSample = Math.max(1, Math.floor(bitsPerSample / 8));
  const frameStride = bytesPerSample * channels;
  const totalSamples = Math.floor(dataSize / frameStride);
  const samples = new Float32Array(totalSamples);

  for (let i = 0; i < totalSamples; i++) {
    const pos = dataOffset + i * frameStride;
    if (bitsPerSample === 16 && pos + 1 < wavBuffer.length) {
      samples[i] = wavBuffer.readInt16LE(pos) / 32768;
    } else if (bitsPerSample === 8 && pos < wavBuffer.length) {
      samples[i] = (wavBuffer[pos] - 128) / 128;
    }
  }

  return { sampleRate, samples };
}

function analyzeWavEnvelope(wavBuffer, fps = 20, durationSec = 8) {
  const { sampleRate, samples } = parseWavPcm(wavBuffer);
  const audioDur = samples.length > 0 ? samples.length / sampleRate : 0;
  const totalDur = Math.max(durationSec || 0, audioDur || 0, 2);
  const frameCount = Math.max(1, Math.ceil(totalDur * fps));

  if (samples.length === 0) {
    return Array.from({ length: frameCount }, (_, i) => ({
      time: i / fps,
      rms: 0,
      zcr: 0,
      speaking: false,
      mouthOpen: 0,
      mouthShape: 'rest',
      emphasis: 0,
    }));
  }

  const samplesPerFrame = sampleRate / fps;
  const raw = [];
  let maxRms = 0.001;

  for (let f = 0; f < frameCount; f++) {
    const start = Math.floor(f * samplesPerFrame);
    const end = Math.min(samples.length, Math.floor((f + 1) * samplesPerFrame));
    let sumSq = 0;
    let zc = 0;
    const len = Math.max(1, end - start);
    let prev = samples[start] || 0;

    for (let i = start; i < end; i++) {
      const s = samples[i];
      sumSq += s * s;
      if ((s >= 0 && prev < 0) || (s < 0 && prev >= 0)) zc++;
      prev = s;
    }
    const rms = Math.sqrt(sumSq / len);
    const zcr = zc / len;
    if (rms > maxRms) maxRms = rms;
    raw.push({ rms, zcr });
  }

  const frames = [];
  let smoothOpen = 0;
  let smoothEmphasis = 0;
  const normBase = Math.max(0.06, maxRms * 0.72);

  for (let f = 0; f < frameCount; f++) {
    const normRms = Math.min(1, raw[f].rms / normBase);
    const targetOpen = normRms < 0.09 ? 0 : Math.min(1, (normRms - 0.07) * 1.18);
    smoothOpen = smoothOpen * 0.36 + targetOpen * 0.64;
    smoothEmphasis = smoothEmphasis * 0.72 + normRms * 0.28;

    let mouthShape = 'rest';
    if (smoothOpen >= 0.64) {
      mouthShape = raw[f].zcr < 0.11 ? 'round' : 'wide';
    } else if (smoothOpen >= 0.30) {
      mouthShape = raw[f].zcr < 0.09 ? 'round' : 'mid';
    } else if (smoothOpen >= 0.10) {
      mouthShape = 'slight';
    }

    frames.push({
      time: f / fps,
      rms: normRms,
      zcr: raw[f].zcr,
      speaking: smoothOpen >= 0.10,
      mouthOpen: smoothOpen,
      mouthShape,
      emphasis: smoothEmphasis,
    });
  }

  return frames;
}

// ---------------------------------------------------------------------------
// 2. Smooth Gesture Choreography & Math Helpers
// ---------------------------------------------------------------------------

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

// 5 professional TV anchor / keynote presenter arm & hand configurations
// Coordinates in 520x540 character canvas:
// Left shoulder = (164, 338), Right shoulder = (356, 338)
const POSE_LIBRARY = {
  // 1. Poised desk clasp — hands meeting gracefully near center desk/chest
  poised_clasp: {
    le: [134, 434], lw: [222, 444], lHandMode: 'poised', lHandAngle: 52,
    re: [386, 434], rw: [298, 444], rHandMode: 'poised', rHandAngle: -52,
  },
  // 2. Open-palm framing — explaining points smoothly in front of chest
  open_explain: {
    le: [128, 424], lw: [192, 392], lHandMode: 'open_palm', lHandAngle: 24,
    re: [392, 424], rw: [328, 392], rHandMode: 'open_palm', rHandAngle: -24,
  },
  // 3. Present toward the studio monitor/photo on the right!
  present_right: {
    le: [136, 434], lw: [220, 446], lHandMode: 'poised', lHandAngle: 50,
    re: [400, 408], rw: [448, 356], rHandMode: 'present_out', rHandAngle: 34,
  },
  // 4. Right hand crisp emphasis beat, left hand poised
  emphasize_right: {
    le: [136, 436], lw: [222, 448], lHandMode: 'poised', lHandAngle: 54,
    re: [390, 418], rw: [336, 368], rHandMode: 'open_palm', rHandAngle: -16,
  },
  // 5. Left hand open gesture + right hand poised
  emphasize_left: {
    le: [130, 418], lw: [184, 368], lHandMode: 'open_palm', lHandAngle: 16,
    re: [384, 436], rw: [298, 448], rHandMode: 'poised', rHandAngle: -54,
  },
};

function getChoreographedPose(time, emphasis, hasRightVisual) {
  const sequence = hasRightVisual
    ? ['poised_clasp', 'open_explain', 'present_right', 'emphasize_right', 'open_explain', 'emphasize_left', 'present_right']
    : ['poised_clasp', 'open_explain', 'emphasize_right', 'emphasize_left', 'open_explain', 'poised_clasp'];

  const segmentSec = 2.15;
  const rawIdx = time / segmentSec;
  const idxA = Math.floor(rawIdx) % sequence.length;
  const idxB = (idxA + 1) % sequence.length;
  const localT = rawIdx - Math.floor(rawIdx);

  const blendT = localT < 0.62 ? 0 : smoothstep((localT - 0.62) / 0.38);
  const a = POSE_LIBRARY[sequence[idxA]];
  const b = POSE_LIBRARY[sequence[idxB]];

  const beatLift = Math.sin(time * 7.0) * (2.2 + emphasis * 7.2);
  const beatSpread = Math.cos(time * 4.2) * (1.2 + emphasis * 3.8);

  return {
    le: [lerp(a.le[0], b.le[0], blendT) - beatSpread * 0.4, lerp(a.le[1], b.le[1], blendT) - Math.abs(beatLift) * 0.3],
    lw: [lerp(a.lw[0], b.lw[0], blendT) - beatSpread, lerp(a.lw[1], b.lw[1], blendT) - Math.abs(beatLift)],
    re: [lerp(a.re[0], b.re[0], blendT) + beatSpread * 0.4, lerp(a.re[1], b.re[1], blendT) - Math.abs(beatLift) * 0.3],
    rw: [lerp(a.rw[0], b.rw[0], blendT) + beatSpread, lerp(a.rw[1], b.rw[1], blendT) - Math.abs(beatLift)],
    lHandMode: blendT > 0.5 ? b.lHandMode : a.lHandMode,
    rHandMode: blendT > 0.5 ? b.rHandMode : a.rHandMode,
    lHandAngle: lerp(a.lHandAngle, b.lHandAngle, blendT) - beatLift * 0.6,
    rHandAngle: lerp(a.rHandAngle, b.rHandAngle, blendT) + beatLift * 0.6,
    isPresentingRight: sequence[blendT > 0.5 ? idxB : idxA] === 'present_right',
  };
}

// ---------------------------------------------------------------------------
// 3. Vector Character Parts (matched directly to the user's photo!)
// ---------------------------------------------------------------------------

function renderHandSvg(x, y, angleDeg, side = 'right', mode = 'open_palm') {
  // side === 'right' draws thumb on viewer-left (inner side); side === 'left' mirrors it naturally
  const mirror = side === 'left' ? -1 : 1;
  const skin = '#ffd5b5';
  const skinShadow = '#efb38b';
  const ink = '#1b1d26';

  if (mode === 'poised') {
    // Graceful relaxed presenter hand resting slightly angled at chest/desk
    return `
      <g transform="translate(${x.toFixed(1)}, ${y.toFixed(1)}) rotate(${angleDeg.toFixed(1)}) scale(${mirror}, 1)">
        <!-- Crisp white shirt cuff edge -->
        <rect x="-15" y="4" width="30" height="9" rx="3" fill="#f1f5f9" stroke="${ink}" stroke-width="2.6"/>
        <!-- Hand silhouette with natural curved fingers -->
        <path d="M -12 4 C -15 -6, -16 -14, -10 -22 C -6 -26, -2 -22, -4 -14
                 L -2 -28 C 0 -34, 6 -33, 6 -27
                 L 7 -29 C 10 -34, 15 -31, 14 -24
                 L 15 -23 C 18 -26, 22 -22, 19 -14
                 C 17 -4, 13 4, 8 6 Z"
              fill="${skin}" stroke="${ink}" stroke-width="3" stroke-linejoin="round"/>
        <path d="M -2 -16 L -1 -7 M 6 -16 L 6 -6 M 12 -14 L 12 -5" fill="none" stroke="${ink}" stroke-width="1.8" stroke-linecap="round" opacity="0.55"/>
        <path d="M -7 -1 Q 2 3 10 -1" fill="none" stroke="${skinShadow}" stroke-width="2.6" stroke-linecap="round"/>
      </g>
    `;
  }

  if (mode === 'present_out') {
    // Clean extended presenting gesture (fingers gracefully aligned, thumb tucked slightly up)
    return `
      <g transform="translate(${x.toFixed(1)}, ${y.toFixed(1)}) rotate(${angleDeg.toFixed(1)}) scale(${mirror}, 1)">
        <rect x="-15" y="5" width="30" height="9" rx="3" fill="#f1f5f9" stroke="${ink}" stroke-width="2.6"/>
        <path d="M -12 5 C -14 -4, -17 -13, -21 -19 C -23 -24, -16 -27, -12 -20 L -7 -10
                 L -4 -33 C -3 -39, 3 -39, 4 -32 L 4 -15
                 L 8 -36 C 10 -41, 16 -39, 15 -32 L 13 -13
                 L 18 -30 C 20 -35, 25 -32, 23 -25 L 18 -6
                 L 21 -19 C 23 -23, 27 -20, 25 -14 L 17 5
                 C 12 10, -4 10, -12 5 Z"
              fill="${skin}" stroke="${ink}" stroke-width="3" stroke-linejoin="round"/>
        <path d="M -4 -4 Q 6 0 13 -4" fill="none" stroke="${skinShadow}" stroke-width="2.5" stroke-linecap="round"/>
      </g>
    `;
  }

  // 'open_palm' articulate explaining gesture
  return `
    <g transform="translate(${x.toFixed(1)}, ${y.toFixed(1)}) rotate(${angleDeg.toFixed(1)}) scale(${mirror}, 1)">
      <rect x="-15" y="5" width="30" height="9" rx="3" fill="#f1f5f9" stroke="${ink}" stroke-width="2.6"/>
      <path d="M -12 5 C -14 -4, -17 -12, -20 -18 C -22 -23, -15 -26, -11 -19 L -6 -10
               L -4 -31 C -3 -37, 3 -37, 4 -30 L 4 -14
               L 8 -34 C 10 -39, 15 -37, 15 -30 L 13 -12
               L 18 -27 C 20 -32, 25 -29, 23 -22 L 16 4
               C 10 10, -4 10, -12 5 Z"
            fill="${skin}" stroke="${ink}" stroke-width="3" stroke-linejoin="round"/>
      <path d="M -3 -3 Q 5 1 12 -3" fill="none" stroke="${skinShadow}" stroke-width="2.4" stroke-linecap="round"/>
    </g>
  `;
}

function renderMouthSvg(shape, openAmt) {
  const ink = '#1b1d26';
  const lipInner = '#5b1e24';
  const tongue = '#e57373';

  if (shape === 'rest') {
    // Signature calm confident slight half-smirk from the reference photo!
    return `
      <path d="M 244 234 Q 261 241 277 231" fill="none" stroke="${ink}" stroke-width="3.2" stroke-linecap="round"/>
      <path d="M 255 242 Q 261 244 266 242" fill="none" stroke="#e4a27b" stroke-width="2" stroke-linecap="round"/>
    `;
  }

  if (shape === 'slight') {
    return `
      <path d="M 247 233 Q 260 230 273 233 Q 270 241 260 241 Q 250 241 247 233 Z"
            fill="${lipInner}" stroke="${ink}" stroke-width="2.8" stroke-linejoin="round"/>
      <path d="M 250 234 Q 260 236 270 234" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/>
    `;
  }

  if (shape === 'round') {
    const ry = (7 + openAmt * 3.2).toFixed(1);
    return `
      <ellipse cx="260" cy="236" rx="9" ry="${ry}" fill="${lipInner}" stroke="${ink}" stroke-width="3"/>
      <ellipse cx="260" cy="${236 + Number(ry) * 0.42}" rx="5" ry="2.6" fill="${tongue}"/>
    `;
  }

  if (shape === 'wide') {
    return `
      <path d="M 244 231 Q 260 228 276 231 C 277 244, 269 249, 260 249 C 251 249, 243 244, 244 231 Z"
            fill="${lipInner}" stroke="${ink}" stroke-width="3" stroke-linejoin="round"/>
      <path d="M 247 232 Q 260 235 273 232 L 271 236 Q 260 238 249 236 Z" fill="#ffffff"/>
      <path d="M 250 245 Q 260 239 270 245 Q 260 248 250 245 Z" fill="${tongue}"/>
    `;
  }

  // 'mid' articulate speaking mouth
  return `
    <path d="M 245 232 Q 260 229 275 232 C 275 241, 268 245, 260 245 C 252 245, 245 241, 245 232 Z"
          fill="${lipInner}" stroke="${ink}" stroke-width="2.9" stroke-linejoin="round"/>
    <path d="M 248 233 Q 260 235 272 233 L 270 236 Q 260 237 250 236 Z" fill="#ffffff"/>
    <ellipse cx="260" cy="242" rx="6.5" ry="2.2" fill="${tongue}"/>
  `;
}

function renderEyesAndBrowsSvg({ blinkFactor = 0, browLift = 0, gazeX = 0, gazeY = 0 }) {
  const ink = '#1b1d26';
  const iris = '#23242d';
  const skin = '#ffd5b5';

  // Confident thick eyebrows matching the photo (straighter, slanted subtly inward)
  const bLift = (-browLift * 4.2).toFixed(1);
  const brows = `
    <g transform="translate(0, ${bLift})">
      <path d="M 213 176 Q 232 172 249 178" fill="none" stroke="${ink}" stroke-width="6.2" stroke-linecap="round"/>
      <path d="M 271 178 Q 288 172 307 176" fill="none" stroke="${ink}" stroke-width="6.2" stroke-linecap="round"/>
    </g>
  `;

  if (blinkFactor >= 0.78) {
    return `
      ${brows}
      <path d="M 216 196 Q 232 202 248 196" fill="none" stroke="${ink}" stroke-width="3.8" stroke-linecap="round"/>
      <path d="M 272 196 Q 288 202 304 196" fill="none" stroke="${ink}" stroke-width="3.8" stroke-linecap="round"/>
    `;
  }

  const eyeScaleY = (1 - blinkFactor * 0.72).toFixed(2);
  const gx = clamp(gazeX, -3.2, 3.2).toFixed(1);
  const gy = clamp(gazeY, -1.5, 1.5).toFixed(1);

  // Almond-cool anime eyes matching the exact relaxed confident gaze of the photo!
  return `
    ${brows}
    <!-- Left Eye -->
    <g transform="translate(232, 196) scale(1, ${eyeScaleY})">
      <path d="M -15 -3 Q 0 -11 15 -2 C 15 8, 9 11, 0 11 C -9 11, -15 7, -15 -3 Z" fill="#fffaf5"/>
      <g transform="translate(${gx}, ${gy})">
        <ellipse cx="0.5" cy="1" rx="10.2" ry="9.4" fill="${iris}"/>
        <circle cx="-3.4" cy="-3.2" r="3.4" fill="#ffffff"/>
      </g>
      <path d="M -16 -3 Q 0 -12 16 -2" fill="none" stroke="${ink}" stroke-width="4.4" stroke-linecap="round"/>
      <path d="M -10 10 Q 0 12 10 10" fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round" opacity="0.65"/>
    </g>

    <!-- Right Eye -->
    <g transform="translate(288, 196) scale(1, ${eyeScaleY})">
      <path d="M -15 -2 Q 0 -11 15 -3 C 15 7, 9 11, 0 11 C -9 11, -15 8, -15 -2 Z" fill="#fffaf5"/>
      <g transform="translate(${gx}, ${gy})">
        <ellipse cx="-0.5" cy="1" rx="10.2" ry="9.4" fill="${iris}"/>
        <circle cx="-3.4" cy="-3.2" r="3.4" fill="#ffffff"/>
      </g>
      <path d="M -16 -2 Q 0 -12 16 -3" fill="none" stroke="${ink}" stroke-width="4.4" stroke-linecap="round"/>
      <path d="M -10 10 Q 0 12 10 10" fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round" opacity="0.65"/>
    </g>

    ${blinkFactor > 0.15 ? `
      <rect x="214" y="183" width="36" height="${(blinkFactor * 14).toFixed(1)}" rx="6" fill="${skin}"/>
      <rect x="270" y="183" width="36" height="${(blinkFactor * 14).toFixed(1)}" rx="6" fill="${skin}"/>
    ` : ''}
  `;
}

function renderPresenterFrameSvg({
  width = 520,
  height = 540,
  frameState,
  accentColor = '#dc2626',
  outfitVariant = 'anchor',
  hasRightVisual = true,
}) {
  const t = Number(frameState?.time || 0);
  const mouthOpen = Number(frameState?.mouthOpen || 0);
  const mouthShape = frameState?.mouthShape || 'rest';
  const emphasis = Number(frameState?.emphasis || 0);

  // Natural blink cycle (~3.4s period)
  const blinkPhase = (t + 0.8) % 3.4;
  let blinkFactor = 0;
  if (blinkPhase > 3.20) {
    const p = (blinkPhase - 3.20) / 0.20;
    blinkFactor = p < 0.5 ? p * 2 : (1 - p) * 2;
  }

  const breathY = Math.sin(t * 2.2) * 2.6;
  const leanX = Math.sin(t * 1.15) * 2.4;
  const torsoRot = Math.sin(t * 1.1) * 1.0 + emphasis * 1.2;

  const pose = getChoreographedPose(t, emphasis, hasRightVisual);

  const headNodY = Math.sin(t * 4.5) * emphasis * 3.2 + breathY * 0.85;
  const headRot = (pose.isPresentingRight ? 4.0 : 0) + Math.sin(t * 1.7) * 1.9 + Math.cos(t * 3.2) * emphasis * 1.6;
  const gazeX = pose.isPresentingRight ? 2.2 : Math.sin(t * 0.9) * 0.8;
  const gazeY = emphasis > 0.5 ? -0.4 : 0;

  const ink = '#1b1d26';
  const skin = '#ffd5b5';
  const skinShadow = '#efb38b';
  const hairMain = '#1d1f28';
  const hairHi = '#323646';
  const teeColor = '#161820';
  const suitMain = outfitVariant === 'stage' ? '#1e293b' : '#252a38';
  const suitSleeve = outfitVariant === 'stage' ? '#263449' : '#2c3244';
  const suitDark = outfitVariant === 'stage' ? '#0f172a' : '#181c26';
  const lapelAccent = accentColor || '#dc2626';

  const lsX = 166 + leanX * 0.6;
  const lsY = 340 + breathY;
  const rsX = 354 + leanX * 0.6;
  const rsY = 340 + breathY;

  return `
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 520 540">
  <g transform="translate(${leanX.toFixed(1)}, ${breathY.toFixed(1)}) rotate(${torsoRot.toFixed(2)}, 260, 480)">
    <!-- Broad, well-proportioned tailored presenter torso -->
    <path d="M 148 542
             L 152 364
             C 154 326, 178 310, 224 306
             L 296 306
             C 342 310, 366 326, 368 364
             L 372 542 Z"
          fill="${suitMain}" stroke="${ink}" stroke-width="3.6" stroke-linejoin="round"/>

    <!-- Subtle blazer waist shaping -->
    <path d="M 176 420 Q 186 480 184 540 M 344 420 Q 334 480 336 540" fill="none" stroke="${suitDark}" stroke-width="3" opacity="0.6"/>

    <!-- Signature black crewneck inner tee (faithful to user's reference photo) -->
    <path d="M 224 305 Q 260 326 296 305 L 288 476 L 232 476 Z"
          fill="${teeColor}" stroke="${ink}" stroke-width="3" stroke-linejoin="round"/>
    <path d="M 226 309 Q 260 336 294 309" fill="none" stroke="#2d3242" stroke-width="3.2" stroke-linecap="round"/>

    <!-- Structured blazer lapels -->
    <path d="M 224 306 L 198 360 L 216 373 L 204 388 L 244 476 L 257 476 L 236 356 Z"
          fill="${suitDark}" stroke="${ink}" stroke-width="3" stroke-linejoin="round"/>
    <path d="M 296 306 L 322 360 L 304 373 L 316 388 L 276 476 L 263 476 L 284 356 Z"
          fill="${suitDark}" stroke="${ink}" stroke-width="3" stroke-linejoin="round"/>

    <!-- Pocket square + Broadcast Lapel Mic -->
    <polygon points="298,402 325,396 322,411 298,411" fill="${lapelAccent}" stroke="${ink}" stroke-width="2.2"/>
    <rect x="280" y="368" width="9" height="16" rx="4" fill="#94a3b8" stroke="${ink}" stroke-width="2"/>
    <circle cx="284.5" cy="372" r="2.2" fill="#22c55e"/>

    <!-- Seamless neck tucked cleanly behind chin (no top stroke line!) -->
    <path d="M 239 258 L 239 306 Q 260 322 281 306 L 281 258"
          fill="${skin}" stroke="${ink}" stroke-width="3.4" stroke-linejoin="round"/>
    <path d="M 241 262 Q 260 294 279 262 L 279 282 Q 260 302 241 282 Z" fill="${skinShadow}"/>
  </g>

  <!-- LEFT ARM & HAND -->
  <g>
    <path d="M ${lsX.toFixed(1)} ${lsY.toFixed(1)} Q ${pose.le[0].toFixed(1)} ${pose.le[1].toFixed(1)} ${pose.lw[0].toFixed(1)} ${pose.lw[1].toFixed(1)}"
          fill="none" stroke="${ink}" stroke-width="44" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M ${lsX.toFixed(1)} ${lsY.toFixed(1)} Q ${pose.le[0].toFixed(1)} ${pose.le[1].toFixed(1)} ${pose.lw[0].toFixed(1)} ${pose.lw[1].toFixed(1)}"
          fill="none" stroke="${suitSleeve}" stroke-width="36" stroke-linecap="round" stroke-linejoin="round"/>
    ${renderHandSvg(pose.lw[0], pose.lw[1], pose.lHandAngle, 'left', pose.lHandMode)}
  </g>

  <!-- RIGHT ARM & HAND -->
  <g>
    <path d="M ${rsX.toFixed(1)} ${rsY.toFixed(1)} Q ${pose.re[0].toFixed(1)} ${pose.re[1].toFixed(1)} ${pose.rw[0].toFixed(1)} ${pose.rw[1].toFixed(1)}"
          fill="none" stroke="${ink}" stroke-width="44" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M ${rsX.toFixed(1)} ${rsY.toFixed(1)} Q ${pose.re[0].toFixed(1)} ${pose.re[1].toFixed(1)} ${pose.rw[0].toFixed(1)} ${pose.rw[1].toFixed(1)}"
          fill="none" stroke="${suitSleeve}" stroke-width="36" stroke-linecap="round" stroke-linejoin="round"/>
    ${renderHandSvg(pose.rw[0], pose.rw[1], pose.rHandAngle, 'right', pose.rHandMode)}
  </g>

  <!-- HEAD & FACE (overlapping smoothly over neck) -->
  <g transform="translate(${(leanX * 0.7).toFixed(1)}, ${headNodY.toFixed(1)}) rotate(${headRot.toFixed(2)}, 260, 260)">
    <!-- Ears -->
    <ellipse cx="192" cy="204" rx="13" ry="18" fill="${skin}" stroke="${ink}" stroke-width="3.4"/>
    <path d="M 189 198 Q 195 204 190 212" fill="none" stroke="${skinShadow}" stroke-width="2.6" stroke-linecap="round"/>
    <ellipse cx="328" cy="204" rx="13" ry="18" fill="${skin}" stroke="${ink}" stroke-width="3.4"/>
    <path d="M 331 198 Q 325 204 330 212" fill="none" stroke="${skinShadow}" stroke-width="2.6" stroke-linecap="round"/>

    <!-- Youthful rounded anime face & chin -->
    <path d="M 196 172 C 194 224, 215 264, 260 268 C 305 264, 326 224, 324 172 C 324 128, 297 110, 260 110 C 223 110, 196 128, 196 172 Z"
          fill="${skin}" stroke="${ink}" stroke-width="3.6" stroke-linejoin="round"/>

    <!-- Signature subtle diagonal cheek blush marks -->
    <g stroke="#f08c7e" stroke-width="2.4" stroke-linecap="round" opacity="0.65">
      <line x1="208" y1="214" x2="213" y2="220"/>
      <line x1="215" y1="214" x2="220" y2="220"/>
      <line x1="300" y1="214" x2="305" y2="220"/>
      <line x1="307" y1="214" x2="312" y2="220"/>
    </g>

    <!-- Eyes & Brows -->
    ${renderEyesAndBrowsSvg({
      blinkFactor,
      browLift: emphasis,
      gazeX,
      gazeY,
    })}

    <!-- Clean anime nose -->
    <path d="M 259 211 L 263 218 L 258 220" fill="none" stroke="${ink}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>

    <!-- Audio-driven animated mouth -->
    ${renderMouthSvg(mouthShape, mouthOpen)}

    <!-- Organic tousled layered black hair (asymmetric flowing anime strands matching the photo!) -->
    <path d="M 191 186
             C 181 154, 187 116, 215 99
             Q 206 89 205 84
             Q 220 88 229 91
             C 242 75, 259 73, 272 84
             Q 282 74 289 75
             Q 292 86 294 92
             C 320 96, 338 119, 336 154
             Q 343 163 339 170
             L 328 186
             C 324 166, 319 152, 312 145
             Q 310 158 302 164
             Q 298 148 291 139
             Q 285 154 275 162
             Q 270 144 261 136
             Q 252 153 243 163
             Q 238 145 230 138
             Q 220 155 213 162
             Q 209 148 205 144
             C 199 156, 195 170, 191 186 Z"
          fill="${hairMain}" stroke="${ink}" stroke-width="3.6" stroke-linejoin="round"/>

    <!-- Natural soft hair highlights -->
    <path d="M 222 117 Q 246 104 275 111" fill="none" stroke="${hairHi}" stroke-width="4.5" stroke-linecap="round" opacity="0.72"/>
    <path d="M 285 115 Q 305 118 317 132" fill="none" stroke="${hairHi}" stroke-width="3.6" stroke-linecap="round" opacity="0.65"/>
  </g>
</svg>`;
}

/**
 * Renders transparent PNG frame sequence (frame_0000.png ...) for ffmpeg overlay.
 */
async function renderPresenterSequence({
  outputDir,
  wavBuffer = null,
  durationSec = 8,
  fps = 20,
  width = 520,
  height = 540,
  accentColor = '#dc2626',
  outfitVariant = 'anchor',
  hasRightVisual = true,
}) {
  await fs.promises.mkdir(outputDir, { recursive: true });
  const frames = analyzeWavEnvelope(wavBuffer, fps, durationSec);

  const BATCH_SIZE = 24;
  for (let i = 0; i < frames.length; i += BATCH_SIZE) {
    const slice = frames.slice(i, i + BATCH_SIZE);
    await Promise.all(
      slice.map(async (frameState, offset) => {
        const idx = i + offset;
        const svg = renderPresenterFrameSvg({
          width,
          height,
          frameState,
          accentColor,
          outfitVariant,
          hasRightVisual,
        });
        const outFile = path.join(outputDir, `frame_${String(idx).padStart(4, '0')}.png`);
        await sharp(Buffer.from(svg)).png({ compressionLevel: 1 }).toFile(outFile);
      })
    );
  }

  return {
    frameCount: frames.length,
    fps,
    durationSec: frames.length / fps,
    pattern: path.join(outputDir, 'frame_%04d.png'),
  };
}

module.exports = {
  parseWavPcm,
  analyzeWavEnvelope,
  renderPresenterFrameSvg,
  renderPresenterSequence,
};
