import { weights } from './analysis.js';
import type { Known, Long } from './suite.js';

/**
 * How strong a hand is: how often it has won by turn six at a table, a win on a later turn counting for less, since somebody else may
 * have won by then (`still`: how likely a round is to go by without that).
 *
 * Hands were played on to find out (suite.ts: long). Any other hand is told from what it can do by turn two and from the cards in it: a
 * constant, so much for each of those chances, and for what the cards bring besides (`beyond`: a tutor or a Proteus Staff says more
 * about turn five than about turn two) — for each turn by itself, table by table, fitted to the hands that were played on.
 */
export interface Strength { /** A win up to turn two, on turn three, on turn four, …: what each FEATURE counts. */ parts: number[][] }
/** What a hand is told from: a win by turn two unopposed, through one answer, through two; the slow plan with protection; what its cards bring besides; how many are missing to seven. */
export const FEATURES = ['any', 'one', 'two', 'keep', 'cards', 'fewer'] as const;
export const STILLS = [0.5, 0.75, 0.9] as const;

/**
 * A hand is a win if a protected one by turn two is likelier than not. It is good enough to keep if it isn't, but is stronger than
 * what the next hand would come to. Anything else goes back.
 */
export type Tier = 'win' | 'keep' | 'back';
export const LIKELY = 0.5;
export const tier = (one: number, strong: number, next: number): Tier => (one >= LIKELY ? 'win' : strong >= next ? 'keep' : 'back');

export const features = (v: readonly number[], cards: number, size: number): number[] => [1, v[0]!, v[1]!, v[2]!, v[3] ?? 0, cards, 7 - size];
/** The turns up to two are one part. */
const partsOf = (by: readonly number[]): number[] => [by[0]! + by[1]!, ...by.slice(2)];
export const worth = (parts: readonly number[], still: number): number => parts.reduceRight((later, p) => p + still * later, 0);
export const told = (s: Strength, x: readonly number[], still: number): number => worth(s.parts.map((p) => Math.max(0, p.reduce((n, b, i) => n + b * x[i]!, 0))), still);

/** Hands and what came of them. `first`: the number of the first of the known hands. */
export interface Followed { known: Known; played: Long; size: number; first?: number }
export interface Row { size: number; /** What it can do by turn two, as in FEATURES. */ v: number[]; cards: number[]; by: number[] }
export function rowsOf(h: Followed): Row[] {
  const at = ['any', 'one', 'two', 'keep'].map((id) => h.known.ids.indexOf(id));
  return h.played.ids.map((id, i) => {
    const n = id - (h.first ?? 0), all = h.known.values[n]!;
    return { size: h.size, v: at.map((o) => (o < 0 ? 0 : all[o]!)), cards: h.known.kept[n] ?? h.known.cards[n]!, by: partsOf(h.played.by[i]!) };
  });
}
const sum = (cards: readonly number[], beyond: readonly number[]): number => cards.reduce((n, c) => n + beyond[c]!, 0);
const xOf = (r: Row, beyond: readonly number[]): number[] => features(r.v, sum(r.cards, beyond), r.size);
/** What each place of the deck brings to a hand that what the hand can do by turn two doesn't say, on the whole of STILLS[1]. */
export function beyond(rows: readonly Row[], places: number): number[] {
  const x = rows.map((r) => { const own = [...features(r.v, 0, r.size), ...new Array<number>(places).fill(0)], from = own.length - places; for (const c of r.cards) own[from + c] = 1; return own; });
  const plain = FEATURES.length + 1;
  return weights(x, rows.map((r) => worth(r.by, STILLS[1])), x[0]!.map((_, i) => (i < plain ? 0 : 30))).slice(plain);
}
export const fit = (rows: readonly Row[], beyond: readonly number[]): Strength => ({ parts: rows[0]!.by.map((_, t) => weights(rows.map((r) => xOf(r, beyond)), rows.map((r) => r.by[t]!))) });

const STEPS = [7, 7, 6, 5, 4];
/**
 * Mulligans with a hand kept if it is told to be stronger than the next one: what each hand on is worth, from the first seven to four
 * cards, by what came of the hands.
 */
export function onward(rows: readonly Row[], s: Strength, beyond: readonly number[], still: number): number[] {
  const out = [0, 0, 0, 0, 0];
  for (let i = 4; i >= 0; i--) {
    const mine = rows.filter((r) => r.size === STEPS[i]), next = out[i + 1];
    out[i] = mine.reduce((n, r) => n + (next === undefined || told(s, xOf(r, beyond), still) >= next ? worth(r.by, still) : next), 0) / mine.length;
  }
  return out;
}

/** A table: how its hands are told, what the next hand is worth, and what a win and a hand with the slow plan come to. */
export interface Table {
  told: Strength;
  /** For each of STILLS, from each hand on. */
  onward: number[][];
  /** By part (up to turn two, three, four, …): hands that are a win; that have the slow plan and aren't. */
  win: number[]; slow: number[]; /** The same hands if nobody ever pays for the slow plan. */ free: number[] | null; hands: { win: number; slow: number };
}
export const isSlow = (one: number, keep: number): boolean => keep >= LIKELY && one < LIKELY;
export function table(dealt: readonly Row[], looked: readonly Row[], beyond: readonly number[], stills: readonly number[] = STILLS, free: readonly Row[] = []): Table {
  const own = (rows: readonly Row[]): Row[] => rows.filter((r) => isSlow(r.v[1]!, r.v[3]!)), s = fit([...dealt, ...looked], beyond), slow = own(looked), win = dealt.filter((r) => r.size === 7 && r.v[1]! >= LIKELY);
  const mean = (rows: readonly Row[]): number[] => dealt[0]!.by.map((_, t) => rows.reduce((n, r) => n + r.by[t]!, 0) / Math.max(1, rows.length));
  return { told: s, onward: stills.map((x) => onward(dealt, s, beyond, x)), win: mean(win), slow: mean(slow), free: free.length ? mean(own(free)) : null, hands: { win: win.length, slow: slow.length } };
}

export interface Tiers {
  /** For each hand in turn: the first seven, the free one, six, five, four. */
  steps: { size: number; share: Record<Tier, number>; /** Of those good enough to keep, the part that is likelier than not to have the slow plan. */ slow: number; /** A win by turn two, unopposed and through one answer, and the strength of each sort. */ does: Record<Tier, number[]> }[];
  /** Keeping wins and what is good enough: how often one ends up with each. */
  end: Record<Tier, number>;
}
/** `known`: many hands of each size (seven, six, five, four); `next`: what each hand on is worth. */
export function tiers(known: readonly (Known & { size: number })[], beyond: readonly number[], s: Strength, next: readonly number[], still: number): Tiers {
  const end: Tiers['end'] = { win: 0, keep: 0, back: 0 };
  let left = 1;
  const steps = STEPS.map((size, i) => {
    const h = known.find((k) => k.size === size)!, at = ['any', 'one', 'two', 'keep'].map((id) => h.ids.indexOf(id)), last = i === 4;
    const sort: Record<Tier, number[][]> = { win: [], keep: [], back: [] };
    h.values.forEach((all, n) => {
      const v = at.map((o) => (o < 0 ? 0 : all[o]!)), strong = told(s, features(v, sum(h.kept[n] ?? h.cards[n]!, beyond), size), still);
      sort[tier(v[1]!, strong, last ? 2 : next[i + 1]!)].push([v[0]!, v[1]!, strong, Number(isSlow(v[1]!, v[3]!))]);
    });
    const n = h.values.length, share = (t: Tier): number => sort[t].length / n, mean = (t: Tier): number[] => [0, 1, 2].map((o) => sort[t].reduce((x, r) => x + r[o]!, 0) / Math.max(1, sort[t].length));
    for (const t of ['win', 'keep', ...(last ? ['back'] : [])] as Tier[]) end[t] += left * share(t);
    left *= last ? 0 : share('back');
    return { size, share: { win: share('win'), keep: share('keep'), back: share('back') }, slow: sort.keep.reduce((x, r) => x + r[3]!, 0) / Math.max(1, sort.keep.length), does: { win: mean('win'), keep: mean('keep'), back: mean('back') } };
  });
  return { steps, end };
}

/**
 * One hand of each sort to look at, from many sevens: a win and a hand that is good enough without the slow plan, each the middle of
 * its sort; the strongest one with it that isn't a win; and one that goes back though its cards look better than any other that does.
 */
export interface Example { sort: 'win' | 'near' | 'slow' | 'back'; cards: number[]; one: number; keep: number; strong: number }
export function examples(seven: Known, opener: readonly number[], beyond: readonly number[], s: Strength, next: number, still: number): Example[] {
  const at = ['any', 'one', 'two', 'keep'].map((id) => seven.ids.indexOf(id));
  const all = seven.cards.map((cards, i) => { const v = at.map((o) => (o < 0 ? 0 : seven.values[i]![o]!)); return { cards, one: v[1]!, keep: v[3]!, strong: told(s, features(v, sum(cards, beyond), 7), still), looks: sum(cards, opener) }; });
  const of = (t: Tier): typeof all => all.filter((h) => tier(h.one, h.strong, next) === t);
  const best = (h: typeof all, f: (x: (typeof all)[number]) => number): typeof all => [...h].sort((a, b) => f(b) - f(a)), middle = (h: typeof all, f: (x: (typeof all)[number]) => number): typeof all => best(h, f).slice(h.length >> 1);
  const kept = of('keep');
  return ([['win', middle(of('win'), (h) => h.one)], ['near', middle(kept.filter((h) => !isSlow(h.one, h.keep)), (h) => h.strong)], ['slow', best(kept.filter((h) => isSlow(h.one, h.keep)), (h) => h.strong)], ['back', best(of('back'), (h) => h.looks)]] as const)
    .flatMap(([sort, h]) => h.slice(0, 1).map((x) => ({ sort, cards: x.cards, one: x.one, keep: x.keep, strong: x.strong })));
}
