import { policyBy, weights } from './analysis.js';
import { FLAG, type Sheet } from './sheets.js';
import type { Known, Long } from './suite.js';

/**
 * Three numbers for a card, 0 to 10, made from what the runs measured.
 *
 * A card has four jobs to do (WORK). At each it is measured in percentage points: how much likelier that is with the card than with
 * one that does nothing in its place. The best card of the list at a job is a 10 there, and the others are measured against it.
 * Power is the job it does best; flexibility is the average over all four; opener is what it adds to the strength of an opening hand
 * (strength.ts), so that the numbers of a hand can be added up.
 */
export const WORK = ['fast', 'protected', 'long', 'keep'] as const;
export type Work = (typeof WORK)[number];

/** How much a card adds, job by job (chances, 0–1); a win through one answer and through two are one job; and to an opening hand. Null: not measured. */
export interface Adds { fast: number; one: number; two: number; long: number | null; keep: number | null; opener: number }
export interface Score { power: number; flex: number; opener: number; work: Record<Work, number | null> }

/** `list`: the cards the scale is made from; `all`: those to be scored. `own`: the slow plan's own cards, which are a 10 at that job without setting its scale. */
export function scores(all: ReadonlyMap<string, Adds>, list: readonly string[], own: readonly string[] = []): Map<string, Score> {
  const top = (f: (a: Adds) => number | null, but: readonly string[] = []): number => Math.max(1e-9, ...list.filter((c) => !but.includes(c)).map((c) => (all.has(c) ? f(all.get(c)!) ?? 0 : 0)));
  const best = { opener: top((a) => a.opener), fast: top((a) => a.fast), one: top((a) => a.one), two: top((a) => a.two), long: top((a) => a.long), keep: top((a) => a.keep, own) };
  const of = (x: number | null, most: number): number | null => (x === null ? null : Math.min(10, Math.max(0, (10 * x) / most)));
  return new Map([...all].map(([card, a]) => {
    const work = { fast: of(a.fast, best.fast), protected: (of(a.one, best.one)! + of(a.two, best.two)!) / 2, long: of(a.long, best.long), keep: of(a.keep, best.keep) };
    const known = Object.values(work).filter((x): x is number => x !== null);
    return [card, { power: Math.max(...known), flex: known.reduce((x, y) => x + y, 0) / known.length, opener: (10 * a.opener) / best.opener, work }];
  }));
}

/** Cards that play the same are one kind: what is measured of one holds for the others, so their numbers are put together. */
export const alike = (s: Sheet): string => { const { name: _n, how: _h, from: _f, tags: _t, blue: _b, ...plays } = s; return JSON.stringify([plays, s.protect ? s.name : '']); };

/**
 * What seeing each card early is worth in the longer game: hands played on to turn six, each a sum of what its cards are worth —
 * the seven it began with and the three on top of the library. Against a card that does nothing.
 */
export function longWorth(hands: Known, played: Long, first: number, sheets: readonly Sheet[]): number[] {
  const n = sheets.length;
  const x = played.ids.map((id, i) => { const row = new Array<number>(n).fill(0); for (const c of [...hands.cards[id - first]!, ...played.drawn[i]!]) row[c] = 1; return row; });
  const w = weights(x, played.by.map((b) => b.reduce((s, v) => s + v, 0)));
  const idle = sheets.flatMap((s, i) => (s.kind === 'blank' && !s.protect && !s.trick && !s.blue && !(s.flags & FLAG.necro) ? [i] : []));
  const zero = idle.length ? idle.reduce((s, i) => s + w[i]!, 0) / idle.length : 0;
  const kinds = new Map<string, number[]>();
  sheets.forEach((s, i) => (kinds.get(alike(s)) ?? kinds.set(alike(s), []).get(alike(s))!).push(i));
  const out = new Array<number>(n).fill(0);
  for (const same of kinds.values()) { const m = same.reduce((s, i) => s + w[i]!, 0) / same.length; for (const i of same) out[i] = m - zero; }
  return out;
}

/**
 * The hands that are kept by adding up a number for each card: from how many on, by size, and how far that gets. `worth`: what each hand
 * is worth, for each of the sizes (seven cards down to four).
 */
export function rule(sizes: readonly (Known & { size: number })[], opener: readonly number[], worth: readonly (readonly number[])[]): { keep: number[]; value: number } {
  return policyBy(sizes.map((h, i) => ({ size: h.size, count: h.values.length, values: worth[i]!.map((x) => [x]), points: h.cards.map((seen) => seen.map((c) => opener[c]!).sort((a, b) => b - a).slice(0, h.size).reduce((x, y) => x + y, 0)) })));
}
