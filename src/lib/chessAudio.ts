// Synthesized wooden chess sound effects via Web Audio API (no external audio assets)

let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return null;
    try {
      audioCtx = new AudioCtor();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playWoodTap(freq = 210, duration = 0.065, gainPeak = 0.22, delay = 0) {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime + delay;

  // Body resonance
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freq, now);
  osc.frequency.exponentialRampToValueAtTime(Math.max(55, freq * 0.42), now + duration);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(gainPeak, now + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.01);

  // Subtle click transient (filtered noise burst)
  const sampleCount = Math.floor(ctx.sampleRate * 0.018);
  const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < sampleCount; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (sampleCount * 0.22));
  }
  const noise = ctx.createBufferSource();
  noise.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(1400, now);
  filter.Q.setValueAtTime(1.8, now);

  const nGain = ctx.createGain();
  nGain.gain.setValueAtTime(gainPeak * 0.5, now);
  nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.02);

  noise.connect(filter);
  filter.connect(nGain);
  nGain.connect(ctx.destination);
  noise.start(now);
}

function playTone(freq: number, duration: number, gainPeak = 0.09, delay = 0, type: OscillatorType = 'sine') {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(gainPeak, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export const chessAudio = {
  move(muted = false) {
    if (muted) return;
    playWoodTap(225, 0.068, 0.2);
  },
  capture(muted = false) {
    if (muted) return;
    playWoodTap(165, 0.085, 0.28);
    playWoodTap(320, 0.04, 0.12, 0.015);
  },
  castle(muted = false) {
    if (muted) return;
    playWoodTap(220, 0.06, 0.19, 0);
    playWoodTap(250, 0.06, 0.19, 0.095);
  },
  check(muted = false) {
    if (muted) return;
    playWoodTap(200, 0.06, 0.18, 0);
    playTone(587.33, 0.22, 0.08, 0.02, 'triangle');
    playTone(880, 0.28, 0.06, 0.09, 'sine');
  },
  gameOver(muted = false) {
    if (muted) return;
    playTone(392.0, 0.35, 0.09, 0, 'triangle');
    playTone(493.88, 0.35, 0.08, 0.09, 'triangle');
    playTone(587.33, 0.45, 0.09, 0.18, 'triangle');
    playTone(783.99, 0.6, 0.08, 0.28, 'sine');
  },
  dice(muted = false) {
    if (muted) return;
    for (let i = 0; i < 4; i++) {
      playWoodTap(190 + Math.random() * 140, 0.04, 0.14, i * 0.055);
    }
  },
  select(muted = false) {
    if (muted) return;
    playTone(420, 0.045, 0.04, 0, 'sine');
  },
};
