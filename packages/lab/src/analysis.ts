/**
 * What the runs come to: the odds with mulligans, how a deck's chance divides among its cards, points for a hand.
 */

export interface Policy {
  /** For each question: the chance from the first seven on, playing the mulligans as well as can be. */
  value: number[];
  /** What the next hand is worth, for each size: 7 (the first), 7 (the free one), 6, 5, 4. A hand worth less than what comes after it goes back. */
  steps: { size: number; free?: true; /** Average hand of this size, kept whatever it is. */ kept: number[]; error: number[]; /** From here on, mulliganing as well as can be. */ from: number[]; /** How many of these hands are kept. */ keeps: number[] }[];
}

export interface Sized { size: number; count: number; values: number[][]; /** Over the first half of the draws alone. */ halves?: number[][] }

/** Commander's first mulligan is free (CR 103.5c); after it, one card fewer each time, down to `last` — which is kept. */
export function policy(sizes: readonly Sized[], last = 4): Policy {
  const by = new Map(sizes.map((s) => [s.size, s]));
  const k = sizes[0]!.values[0]!.length;
  let next = new Array<number>(k).fill(0);
  const steps: Policy['steps'] = [];
  const order: { size: number; free?: true }[] = [{ size: 7 }, { size: 7, free: true }, { size: 6 }, { size: 5 }, { size: 4 }].filter((s) => s.size >= last) as never;
  for (const s of [...order].reverse()) {
    const v = by.get(s.size)!.values, n = v.length;
    const kept = Array.from({ length: k }, (_, o) => v.reduce((x, r) => x + r[o]!, 0) / n);
    const error = kept.map((m, o) => Math.sqrt(v.reduce((x, r) => x + (r[o]! - m) ** 2, 0) / n / n));
    const from = kept.map((_, o) => v.reduce((x, r) => x + Math.max(r[o]!, next[o]!), 0) / n);
    const keeps = kept.map((_, o) => v.filter((r) => r[o]! >= next[o]!).length / n);
    steps.unshift({ ...s, kept, error, from, keeps });
    next = from;
  }
  return { value: next, steps };
}

/** Mulliganing for one question alone (`by`), how often each of the others is there with the hand that is kept. */
export function alongside(sizes: readonly Sized[], by = 0): number[] {
  const steps = policy(sizes).steps, at = new Map(sizes.map((s) => [s.size, s.values]));
  const out = sizes[0]!.values[0]!.map(() => 0);
  let left = 1;
  steps.forEach((s, i) => {
    const hands = at.get(s.size)!, next = steps[i + 1]?.from[by] ?? -1;
    const kept = hands.filter((v) => v[by]! >= next);
    for (const v of kept) v.forEach((x, o) => (out[o]! += (left * x) / hands.length));
    left *= 1 - kept.length / hands.length;
  });
  return out;
}

/**
 * The same with each hand judged by one half of its draws and counted by the other, both ways round; for each step, from the
 * first seven on. A hand is judged on some first draws, not on all of them, so `policy` keeps a little too often what those draws
 * happen to be kind to; this one judges by half as many and is a little too low.
 */
export function policyApart(sizes: readonly Sized[], last = 4): number[][] {
  const by = new Map(sizes.map((s) => [s.size, s]));
  let next = sizes[0]!.values[0]!.map(() => 0);
  const steps: number[][] = [];
  for (const size of [4, 5, 6, 7, 7].filter((s) => s >= last)) {
    const { values: v, halves } = by.get(size)!;
    next = next.map((x, o) => v.reduce((sum, r, i) => {
      const a = halves?.[i]?.[o] ?? r[o]!, b = 2 * r[o]! - a;
      return sum + ((a >= x ? b : x) + (b >= x ? a : x)) / 2;
    }, 0) / v.length);
    steps.unshift(next);
  }
  return steps;
}

/**
 * The odds with mulligans, as near as the two come: what one is too high by comes of the noise in a judgement, what the other is
 * too low by of twice that noise, so the truth is a third of the way down.
 */
export function policyFair(sizes: readonly Sized[], last = 4): Policy {
  const high = policy(sizes, last), low = policyApart(sizes, last);
  const steps = high.steps.map((s, i) => ({ ...s, from: s.from.map((x, o) => (2 * x + low[i]![o]!) / 3) }));
  return { value: steps[0]!.from, steps };
}

/** The Shapley value of each of the seven cards of a hand, from what each part of the hand is worth: they add up to the whole hand less an empty one. */
const FACTORIAL = [1, 1, 2, 6, 24, 120, 720, 5040];
const bits = (m: number): number => { let n = 0; for (; m; m &= m - 1) n++; return n; };
export function shapley(parts: (mask: number) => number): number[] {
  return Array.from({ length: 7 }, (_, j) => {
    let sum = 0;
    for (let m = 0; m < 128; m++) if (!(m >> j & 1)) sum += (FACTORIAL[bits(m)]! * FACTORIAL[6 - bits(m)]!) / FACTORIAL[7]! * (parts(m | 1 << j) - parts(m));
    return sum;
  });
}
/** How much more two cards of a hand are worth together than apart (the Shapley interaction index). */
export function together(parts: (mask: number) => number, a: number, b: number): number {
  let sum = 0;
  for (let m = 0; m < 128; m++) {
    if (m >> a & 1 || m >> b & 1) continue;
    sum += (FACTORIAL[bits(m)]! * FACTORIAL[5 - bits(m)]!) / FACTORIAL[6]! * (parts(m | 1 << a | 1 << b) - parts(m | 1 << a) - parts(m | 1 << b) + parts(m));
  }
  return sum;
}

/** Mulligans with each hand kept or sent back by what is expected of it, and counted by what came of it (its one value). */
export function policyGiven(sizes: readonly (Sized & { expected: number[] })[], last = 4): number {
  const by = new Map(sizes.map((s) => [s.size, s]));
  let next = 0;
  for (const size of [4, 5, 6, 7, 7].filter((s) => s >= last)) {
    const s = by.get(size)!;
    next = s.values.reduce((x, v, i) => x + (size === last || s.expected[i]! >= next ? v[0]! : next), 0) / s.values.length;
  }
  return next;
}

/** y ≈ Σ b·x with a few plain numbers for x (least squares). */
export function weights(x: readonly (readonly number[])[], y: readonly number[]): number[] {
  const k = x[0]!.length;
  const A = Array.from({ length: k }, (_, a) => [...Array.from({ length: k }, (_, b) => x.reduce((n, r) => n + r[a]! * r[b]!, a === b ? 1e-9 : 0)), x.reduce((n, r, i) => n + r[a]! * y[i]!, 0)]);
  for (let i = 0; i < k; i++) for (let r = 0; r < k; r++) if (r !== i) { const m = A[r]![i]! / A[i]![i]!; for (let c = i; c <= k; c++) A[r]![c]! -= m * A[i]![c]!; }
  return A.map((r, i) => r[k]! / r[i]!);
}

/**
 * How well mulligans go when a hand is judged by a number (points) rather than by what it is really worth: for each size the
 * best line to draw, hands under it going back.
 */
export function policyBy(sizes: readonly (Sized & { points: number[] })[], o = 0, last = 4): { value: number; keep: number[] } {
  const by = new Map(sizes.map((s) => [s.size, s]));
  let next = 0;
  const keep: number[] = [];
  for (const size of [4, 5, 6, 7, 7].filter((s) => s >= last)) {
    const s = by.get(size)!, n = s.values.length;
    const lines = [...new Set(s.points)].sort((a, b) => a - b);
    let best = -1, at = 0;
    for (const line of lines) {
      let sum = 0;
      for (let i = 0; i < n; i++) sum += s.points[i]! >= line ? s.values[i]![o]! : next;
      if (sum / n > best) best = sum / n, at = line;
    }
    keep.unshift(at);
    next = best;
  }
  return { value: next, keep };
}
