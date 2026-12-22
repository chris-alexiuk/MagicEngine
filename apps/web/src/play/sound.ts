/**
 * Small sounds for the table, made on the spot (nothing is downloaded): struck glass for magic, a low knock for a card
 * put down, noise for a blow. Off until the player turns them on.
 */

let ctx: AudioContext | null = null;
let out: GainNode | null = null;
let on = false;
let noise: AudioBuffer | null = null;

export function setSound(enabled: boolean) {
  on = enabled;
  if (!enabled || ctx) return;
  try {
    ctx = new AudioContext();
    out = ctx.createGain();
    out.gain.value = 0.32;
    const squash = ctx.createDynamicsCompressor();
    out.connect(squash).connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  } catch {
    ctx = null;
  }
}

function ready(): AudioContext | null {
  if (!on || !ctx || !out) return null;
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  return ctx;
}

/** Struck glass: a note and the uneven overtones that make it glass and not a bell. */
function glass(freq: number, at = 0, loud = 0.2, seconds = 0.9) {
  const c = ready();
  if (!c) return;
  const t = c.currentTime + at;
  [1, 2.76, 5.4].forEach((k, i) => {
    const o = c.createOscillator();
    const g = c.createGain();
    o.frequency.value = freq * k;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(loud / (1 + i * 2.4), t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0004, t + seconds / (1 + i * 0.9));
    o.connect(g).connect(out!);
    o.start(t);
    o.stop(t + seconds);
  });
}

function hiss(freq: number, seconds: number, loud: number, at = 0, to = freq) {
  const c = ready();
  if (!c || !noise) return;
  const t = c.currentTime + at;
  const s = c.createBufferSource();
  s.buffer = noise;
  s.playbackRate.value = 0.8 + Math.random() * 0.4;
  const f = c.createBiquadFilter();
  f.type = 'bandpass';
  f.Q.value = 0.9;
  f.frequency.setValueAtTime(freq, t);
  f.frequency.exponentialRampToValueAtTime(to, t + seconds);
  const g = c.createGain();
  g.gain.setValueAtTime(loud, t);
  g.gain.exponentialRampToValueAtTime(0.0004, t + seconds);
  s.connect(f).connect(g).connect(out!);
  s.start(t, Math.random() * 0.5, seconds + 0.05);
}

function knock(freq: number, seconds: number, loud: number, at = 0) {
  const c = ready();
  if (!c) return;
  const t = c.currentTime + at;
  const o = c.createOscillator();
  const g = c.createGain();
  o.frequency.setValueAtTime(freq, t);
  o.frequency.exponentialRampToValueAtTime(freq * 0.45, t + seconds);
  g.gain.setValueAtTime(loud, t);
  g.gain.exponentialRampToValueAtTime(0.0004, t + seconds);
  o.connect(g).connect(out!);
  o.start(t);
  o.stop(t + seconds);
}

// A pentatonic scale, so whatever happens together sounds together.
const NOTE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.7, 1318.5];
const note = (i: number) => NOTE[((i % NOTE.length) + NOTE.length) % NOTE.length]!;

export const sounds = {
  draw: (i: number) => hiss(2600 + i * 180, 0.12, 0.16, i * 0.06, 5200),
  cast: () => {
    hiss(700, 0.32, 0.16, 0, 3200);
    glass(note(2), 0.3, 0.13);
    glass(note(4), 0.37, 0.1);
  },
  land: (weight: number) => {
    knock(150 - Math.min(weight, 9) * 9, 0.2, 0.42 + Math.min(weight, 9) * 0.035);
    hiss(900, 0.08, 0.1);
  },
  trigger: () => glass(note(6), 0, 0.09, 0.6),
  gain: () => [0, 2, 4].forEach((n, i) => glass(note(n), i * 0.07, 0.1)),
  attack: () => {
    hiss(320, 0.35, 0.24, 0, 1300);
    knock(110, 0.3, 0.3);
  },
  hit: (n: number) => {
    knock(120, 0.26, Math.min(0.8, 0.3 + n * 0.05));
    hiss(500, 0.18, Math.min(0.5, 0.14 + n * 0.03), 0, 160);
  },
  shatter: (i: number) => {
    hiss(5200, 0.28, 0.17, i * 0.05, 8000);
    for (let k = 0; k < 4; k++) glass(1500 + Math.random() * 2600, i * 0.05 + k * 0.035, 0.05, 0.35);
  },
  turn: (mine: boolean) => (mine ? [0, 3, 5] : [3, 0]).forEach((n, i) => glass(note(n) / 2, i * 0.13, 0.16, 1.5)),
  win: () => [0, 2, 3, 5, 7].forEach((n, i) => glass(note(n) / 2, i * 0.14, 0.18, 2.2)),
};
