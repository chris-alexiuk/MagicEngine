import type { GameState } from './types.js';

/**
 * Deterministic randomness, its state kept in the game state. Same seed + same actions ⇒ same game, on every client and
 * the server.
 *
 * A seed that is a number gives mulberry32: 32 bits, plenty for a game nobody has a reason to work out. A seed that is a
 * string gives sfc32 with 128 bits of state: a game played against others. With 32 bits a player could try every seed
 * against the cards they've seen and know every library; with 128 random ones they can't.
 */
export type Seed = number | string;
export type RngState = number | readonly [number, number, number, number];

/** The state a seed starts from. 32 hexadecimal digits are taken as they are; any other string is mixed into 128 bits. */
export function rngFrom(seed: Seed): RngState {
  if (typeof seed === 'number') return seed | 0;
  let words: [number, number, number, number];
  if (/^[0-9a-f]{32}$/i.test(seed)) words = [0, 8, 16, 24].map((i) => parseInt(seed.slice(i, i + 8), 16) | 0) as typeof words;
  else {
    words = [1779033703, 3144134277, 1013904242, 2773480762];
    for (let i = 0; i < seed.length; i++) {
      const k = seed.charCodeAt(i);
      words = [words[1] ^ Math.imul(words[0] ^ k, 597399067), words[2] ^ Math.imul(words[1] ^ k, 2869860233), words[3] ^ Math.imul(words[2] ^ k, 951274213), words[0] ^ Math.imul(words[3] ^ k, 2716044179)];
    }
  }
  // Run in, so that seeds that are alike don't start alike.
  let state: RngState = words;
  for (let i = 0; i < 20; i++) state = sfc32(state).state;
  return state;
}

function sfc32([a, b, c, d]: readonly [number, number, number, number]): { value: number; state: readonly [number, number, number, number] } {
  const t = (((a + b) | 0) + d) | 0;
  return { value: (t >>> 0) / 4294967296, state: [b ^ (b >>> 9), (c + (c << 3)) | 0, (((c << 21) | (c >>> 11)) + t) | 0, (d + 1) | 0] };
}

export function nextRandom(g: GameState): number {
  if (typeof g.rng !== 'number') {
    const { value, state } = sfc32(g.rng);
    g.rng = state;
    return value;
  }
  let t = (g.rng = (g.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Fisher–Yates, in place. */
export function shuffleInPlace<T>(g: GameState, items: T[]): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom(g) * (i + 1));
    [items[i], items[j]] = [items[j]!, items[i]!];
  }
}
