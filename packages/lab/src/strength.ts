import { weights } from './analysis.js';
import { total, type Sheet } from './sheets.js';
import type { Known, Long } from './suite.js';

/**
 * How strong a hand is: how often it has won by turn six at a table, a win on a later turn counting for less, since somebody else may
 * have won by then (`still`: how likely a round is to go by without that).
 *
 * Hands were played on to find out (suite.ts: long). Any other hand is told from what it can do by turn two and from the cards in it: a
 * constant, so much for each of those chances, for what the cards bring besides (`beyond`: a tutor or a Proteus Staff says more
 * about turn five than about turn two), and for a hand without mana or with too many lands — for each turn by itself, table by table,
 * fitted to the hands that were played on.
 */
export interface Strength { /** A win up to turn two, on turn three, on turn four, …: what each FEATURE counts. */ parts: number[][] }
/**
 * What a hand is told from: a win by turn two unopposed, through one answer, through two; the slow plan with protection, and that where
 * there is no win; what its cards bring besides; how many are missing to seven; whether nothing in it makes mana by itself; whether
 * there is no land; how many lands there are over three.
 */
export const FEATURES = ['any', 'one', 'two', 'keep', 'alone', 'cards', 'fewer', 'dry', 'landless', 'flood'] as const;
/** By place of the deck: the lands, and whatever makes mana without any (a land, a Mox). */
export interface Mana { land: readonly boolean[]; source: readonly boolean[] }
export function manaOf(sheets: readonly Sheet[]): Mana {
  const land = sheets.map((s) => s.kind === 'land' || s.kind === 'fetch');
  return { land, source: sheets.map((s, i) => land[i]! || ((s.kind === 'rock' || s.kind === 'ritual') && !total(s.cost))) };
}
export const STILLS = [0.5, 0.75, 0.9] as const;

/**
 * A hand is a win if a protected one by turn two is likelier than not. It is good enough to keep if it isn't, but is stronger than
 * what the next hand would come to. Anything else goes back.
 */
export type Tier = 'win' | 'keep' | 'back';
export const LIKELY = 0.5;
export const tier = (one: number, strong: number, next: number): Tier => (one >= LIKELY ? 'win' : strong >= next ? 'keep' : 'back');

/** `cards`: the places kept, of a hand of that size; `beyond`: what each place brings besides. */
export function features(v: readonly number[], cards: readonly number[], size: number, beyond: readonly number[], mana: Mana): number[] {
  const lands = cards.filter((c) => mana.land[c]).length, keep = v[3] ?? 0;
  return [1, v[0]!, v[1]!, v[2]!, keep, keep * (1 - v[0]!), sum(cards, beyond), 7 - size, Number(!cards.some((c) => mana.source[c])), Number(!lands), Math.max(0, lands - 3)];
}
const sum = (cards: readonly number[], of: readonly number[]): number => cards.reduce((n, c) => n + of[c]!, 0);
/** The turns up to two are one part. */
export const partsOf = (by: readonly number[]): number[] => [by[0]! + by[1]!, ...by.slice(2)];
export const worth = (parts: readonly number[], still: number): number => parts.reduceRight((later, p) => p + still * later, 0);
export const told = (s: Strength, x: readonly number[], still: number): number => worth(s.parts.map((p) => Math.max(0, p.reduce((n, b, i) => n + b * x[i]!, 0))), still);

/** Hands and what came of them. `first`: the number of the first of the known hands. */
export interface Followed { known: Known; played: Long; size: number; first?: number }
export interface Row { hand: number; size: number; /** What it can do by turn two, as in FEATURES. */ v: number[]; cards: number[]; by: number[] }
export function rowsOf(h: Followed): Row[] {
  const at = ['any', 'one', 'two', 'keep'].map((id) => h.known.ids.indexOf(id));
  return h.played.ids.map((id, i) => {
    const n = id - (h.first ?? 0), all = h.known.values[n]!;
    return { hand: id, size: h.size, v: at.map((o) => (o < 0 ? 0 : all[o]!)), cards: h.known.kept[n] ?? h.known.cards[n]!, by: partsOf(h.played.by[i]!) };
  });
}
/** What each place of the deck brings to a hand that the rest of what it is told from doesn't say, on the whole of STILLS[1]. */
export function beyond(rows: readonly Row[], mana: Mana): number[] {
  const places = mana.land.length, none = new Array<number>(places).fill(0);
  const x = rows.map((r) => { const own = [...features(r.v, r.cards, r.size, none, mana), ...none], from = own.length - places; for (const c of r.cards) own[from + c] = 1; return own; });
  const plain = FEATURES.length + 1;
  return weights(x, rows.map((r) => worth(r.by, STILLS[1])), x[0]!.map((_, i) => (i < plain ? 0 : 30))).slice(plain);
}
export const fit = (rows: readonly Row[], beyond: readonly number[], mana: Mana): Strength => ({ parts: rows[0]!.by.map((_, t) => weights(rows.map((r) => features(r.v, r.cards, r.size, beyond, mana)), rows.map((r) => r.by[t]!))) });

const STEPS = [7, 7, 6, 5, 4];
/**
 * Mulligans with a hand kept if it is told to be stronger than the next one: what each hand on comes to, part by part, from the first
 * seven to four cards, by what came of the hands. `strong`: what each of the rows is told to be.
 */
export function onward(rows: readonly Row[], strong: readonly number[], still: number): number[][] {
  const out: number[][] = [];
  for (let i = 4; i >= 0; i--) {
    const next = out[i + 1], least = next ? worth(next, still) : -1, by = rows[0]!.by.map(() => 0);
    let n = 0;
    rows.forEach((r, k) => { if (r.size === STEPS[i]) { n++; (next && strong[k]! < least ? next : r.by).forEach((x, t) => { by[t]! += x; }); } });
    out[i] = by.map((x) => x / n);
  }
  return out;
}
/**
 * How likely a round is to go by without a win if the three others get there as often as this (`by`: up to turn two, on turn three, …),
 * on average over the three rounds after turn two. In a round those behind have the turn one is on, those ahead the next: half each.
 */
export function pace(by: readonly number[]): number {
  let left = 1;
  const none = by.map((x) => { const h = x / left; left -= x; return 1 - h; });
  return (none[0]! * none[3]!) ** 0.5 * none[1]! * none[2]!;
}
/**
 * A hand must not be told by what it came to itself, or the lucky ones would look strong and mulligans better than they are: the
 * hands are parted, and each part is told by a fit to the others. (Hand number i is the same cards at every table and size.)
 */
export const FOLDS = 8;
const others = (rows: readonly Row[], k: number): Row[] => rows.filter((r) => r.hand % FOLDS !== k);
/** `beyond` without the hands of each part in turn. */
export const beyondApart = (rows: readonly Row[], mana: Mana): number[][] => Array.from({ length: FOLDS }, (_, k) => beyond(others(rows, k), mana));

/** A table: how its hands are told, what the next hand is worth, and what a win and a hand with the slow plan come to. */
export interface Table {
  told: Strength;
  /** For each of STILLS, from each hand on. */
  onward: number[][];
  /** By part, from the first seven on (STILLS[1]): how often a player who mulligans for strength has won by then. */
  first: number[];
  /** By part (up to turn two, three, four, …): hands that are a win; that have the slow plan and aren't. */
  win: number[]; slow: number[]; /** The same hands if nobody ever pays for the slow plan. */ free: number[] | null; hands: { win: number; slow: number };
}
/** Likelier than not to have the slow plan with protection, and that is what there is to it: no win by turn two either, not even if nobody answers. */
export const isSlow = (any: number, keep: number): boolean => keep >= LIKELY && any < LIKELY;
/** `dealt`: hands of every size as they come; `looked`: hands with the slow plan's card; `free`: the same if nobody pays for it. */
export interface AtTable { name: string; dealt: Row[]; looked: Row[]; free: Row[] }

/**
 * The tables, the first one with the most hands. The others were dealt some of the same hands and libraries, so what sets them
 * apart from the first is taken from these alone, and the rest from all the first one's hands.
 */
export function tablesOf(all: readonly AtTable[], mana: Mana, stills: readonly number[] = STILLS): { beyond: number[]; hands: number; tables: (Table & { name: string })[] } {
  const own = (rows: readonly Row[]): Row[] => rows.filter((r) => isSlow(r.v[0]!, r.v[3]!)), wins = (rows: readonly Row[]): Row[] => rows.filter((r) => r.size === 7 && r.v[1]! >= LIKELY);
  const mean = (rows: readonly Row[]): number[] => all[0]!.dealt[0]!.by.map((_, t) => rows.reduce((n, r) => n + r.by[t]!, 0) / Math.max(1, rows.length));
  const field = [...all[0]!.dealt, ...all[0]!.looked], mine = beyond(field, mana), apart = beyondApart(field, mana);
  const seen = all.map((d) => {
    const rows = [...d.dealt, ...d.looked], fits = apart.map((b, k) => fit(others(rows, k), b, mana)), tell = (r: Row, still: number): number => { const k = r.hand % FOLDS; return told(fits[k]!, features(r.v, r.cards, r.size, apart[k]!, mana), still); };
    return { ...d, told: fit(rows, mine, mana), onward: (hands: readonly Row[]): number[][][] => stills.map((x) => onward(hands, hands.map((r) => tell(r, x)), x)) };
  });
  const first = seen[0]!, whole = first.onward(first.dealt), won = mean(wins(first.dealt));
  return {
    beyond: mine, hands: field.length,
    tables: seen.map((d) => {
      const there = new Set(d.dealt.map((r) => `${r.size} ${r.hand}`)), same = d === first ? first.dealt : first.dealt.filter((r) => there.has(`${r.size} ${r.hand}`));
      const [here, base] = [d.onward(d.dealt), first.onward(same)], [a, b] = [mean(wins(d.dealt)), mean(wins(same))], slow = own(d.looked);
      const on = whole.map((v, i) => v.map((by, k) => by.map((x, t) => x + here[i]![k]![t]! - base[i]![k]![t]!)));
      return { name: d.name, told: d.told, onward: on.map((v, i) => v.map((by) => worth(by, stills[i]!))), first: on[Math.min(1, on.length - 1)]![0]!, win: won.map((x, t) => x + a[t]! - b[t]!), slow: mean(slow), free: d.free.length ? mean(own(d.free)) : null, hands: { win: wins(d.dealt).length, slow: slow.length } };
    }),
  };
}

export interface Tiers {
  /** For each hand in turn: the first seven, the free one, six, five, four. */
  steps: { size: number; share: Record<Tier, number>; /** Of those good enough to keep, the part that is likelier than not to have the slow plan. */ slow: number; /** A win by turn two, unopposed and through one answer, and the strength of each sort. */ does: Record<Tier, number[]> }[];
  /** Keeping wins and what is good enough: how often one ends up with each. */
  end: Record<Tier, number>;
}
/** `known`: many hands of each size (seven, six, five, four); `next`: what each hand on is worth. */
export function tiers(known: readonly (Known & { size: number })[], beyond: readonly number[], mana: Mana, s: Strength, next: readonly number[], still: number): Tiers {
  const end: Tiers['end'] = { win: 0, keep: 0, back: 0 };
  let left = 1;
  const steps = STEPS.map((size, i) => {
    const h = known.find((k) => k.size === size)!, at = ['any', 'one', 'two', 'keep'].map((id) => h.ids.indexOf(id)), last = i === 4;
    const sort: Record<Tier, number[][]> = { win: [], keep: [], back: [] };
    h.values.forEach((all, n) => {
      const v = at.map((o) => (o < 0 ? 0 : all[o]!)), strong = told(s, features(v, h.kept[n] ?? h.cards[n]!, size, beyond, mana), still);
      sort[tier(v[1]!, strong, last ? 2 : next[i + 1]!)].push([v[0]!, v[1]!, strong, Number(isSlow(v[0]!, v[3]!))]);
    });
    const n = h.values.length, share = (t: Tier): number => sort[t].length / n, mean = (t: Tier): number[] => [0, 1, 2].map((o) => sort[t].reduce((x, r) => x + r[o]!, 0) / Math.max(1, sort[t].length));
    for (const t of ['win', 'keep', ...(last ? ['back'] : [])] as Tier[]) end[t] += left * share(t);
    left *= last ? 0 : share('back');
    return { size, share: { win: share('win'), keep: share('keep'), back: share('back') }, slow: sort.keep.reduce((x, r) => x + r[3]!, 0) / Math.max(1, sort.keep.length), does: { win: mean('win'), keep: mean('keep'), back: mean('back') } };
  });
  return { steps, end };
}

/**
 * One hand of each sort to look at, from many sevens: a win, a hand that is good enough without the slow plan and one with it, each the
 * middle of its sort; and one that goes back though its cards look better than any other that does. Of hands that are clearly of
 * their sort, if there are any. `many`: so many of each.
 */
export interface Example { sort: 'win' | 'near' | 'slow' | 'back'; cards: number[]; one: number; keep: number; strong: number }
export function examples(seven: Known, opener: readonly number[], beyond: readonly number[], mana: Mana, s: Strength, next: number, still: number, many = 1): Example[] {
  const at = ['any', 'one', 'two', 'keep'].map((id) => seven.ids.indexOf(id));
  const all = seven.cards.map((cards, i) => { const v = at.map((o) => (o < 0 ? 0 : seven.values[i]![o]!)); return { cards, any: v[0]!, one: v[1]!, keep: v[3]!, strong: told(s, features(v, cards, 7, beyond, mana), still), looks: sum(cards, opener) }; });
  const of = (t: Tier): typeof all => { const mine = all.filter((h) => tier(h.one, h.strong, next) === t), clear = mine.filter((h) => t === 'win' || Math.abs(h.strong - next) >= 0.02); return clear.length ? clear : mine; };
  const best = (h: typeof all, f: (x: (typeof all)[number]) => number): typeof all => [...h].sort((a, b) => f(b) - f(a)), middle = (h: typeof all, f: (x: (typeof all)[number]) => number): typeof all => best(h, f).slice(h.length >> 1);
  const kept = of('keep');
  return ([['win', middle(of('win'), (h) => h.strong)], ['near', middle(kept.filter((h) => !isSlow(h.any, h.keep)), (h) => h.strong)], ['slow', middle(kept.filter((h) => isSlow(h.any, h.keep)), (h) => h.strong)], ['back', best(of('back'), (h) => h.looks)]] as const)
    .flatMap(([sort, h]) => h.slice(0, many).map((x) => ({ sort, cards: x.cards, one: x.one, keep: x.keep, strong: x.strong })));
}
