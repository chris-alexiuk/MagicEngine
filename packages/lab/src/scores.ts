import { policyBy } from './analysis.js';
import type { Sheet } from './sheets.js';
import type { Known } from './suite.js';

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
 * The hands that are kept by adding up a number for each card, if one of them makes mana by itself (`source`, by place of the deck):
 * from how many on, by size, and how far that gets. `worth`: what each hand is worth, for each of the sizes (seven cards down to four).
 */
export function rule(sizes: readonly (Known & { size: number })[], opener: readonly number[], source: readonly boolean[], worth: readonly (readonly number[])[]): { keep: number[]; value: number } {
  const points = (seen: readonly number[], size: number): number => { const mine = [...seen].sort((a, b) => opener[b]! - opener[a]!).slice(0, size); return mine.some((c) => source[c]) ? mine.reduce((n, c) => n + opener[c]!, 0) : -1; };
  return policyBy(sizes.map((h, i) => ({ size: h.size, count: h.values.length, values: worth[i]!.map((x) => [x]), points: h.cards.map((seen) => points(seen, h.size)) })));
}
