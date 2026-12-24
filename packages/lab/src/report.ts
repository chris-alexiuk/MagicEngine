import { alongside, policyBy, policyFair, shapley, together, type Policy, type Sized } from './analysis.js';
import { families, type Families } from './families.js';
import { readLines } from './referee.js';
import { slotValue, type Mean, type Runs } from './run.js';
import { BLANK } from './study.js';

/** What the page shows of a study: made from the files of its runs. Chances are 0–1; differences too. */
export interface Report {
  name: string;
  source: string;
  commanders: string[];
  star: string;
  odds: { seven: number[]; error: number[]; policy: Policy; };
  /** With other plans: ids of the questions, and the same two things for them. */
  plans: { ids: string[]; seven: number[]; best: number[] ; /** Mulliganing for the star alone: how often each of these is there at the hand kept. */ along: number[] };
  cards: CardRow[];
  /** What a point is, how many to keep a hand with (by hand size), whether it also needs a land and a way or a tutor, and how far that rule gets. */
  points: { unit: number[]; keep: number[][]; able: boolean[]; value: number[] };
  tree: { any: Families; one: Families } | null;
  pairs: { a: string; b: string; value: number[]; error: number }[];
  /** How much more two cards of one kind and another are worth in the same hand than apart, for each question. */
  roles: { names: string[]; matrix: (number | null)[][][] } | null;
}
export interface CardRow {
  name: string;
  role: string;
  in: boolean;
  /** In the opening hand, against a blank: unopposed, through one answer, through two. */
  hand: number[];
  error: number[];
  /** What the list loses with a blank in its place (or wins with it in one). */
  slot: number[];
  /** Its part of the deck's chance: the parts of all cards add up to the whole. */
  share: number[] | null;
  points: number[];
  how: string;
  from: string;
  tags: string[];
  /** Protection: the share of the answers met at the tables that it beats, over the ways to the star. */
  beats?: number;
}

const ROLE: Record<string, string> = {
  land: 'land', fetch: 'land', rock: 'mana', ritual: 'mana', led: 'mana', jeska: 'mana', filth: 'mana', treasure: 'mana', mantle: 'mana', token: 'mana',
  poly: 'way', reanimate: 'way', show: 'way', cauldron: 'way', staff: 'way', beseech: 'tutor', tutor: 'tutor', claw: 'tutor', gamble: 'tutor', pact: 'tutor', outlet: 'way', draw: 'cards', wheel: 'cards', extra: 'cards', board: 'protection', engine: 'other plan', goalspell: 'other plan', creature: 'star',
};
export function roleOf(s: { kind: string; protect: number; dest: number }): string {
  if (s.kind === 'tutor' && s.dest === 2) return 'way';
  return s.kind === 'blank' || s.kind === 'song' ? (s.protect ? 'protection' : 'for later') : (ROLE[s.kind] ?? 'for later');
}

interface HandsFile { ids: string[]; size: number; count: number; cards: number[][]; kept: number[][]; values: number[][]; halves?: number[][] }

export function report(runs: Runs): Report {
  const { study, all } = runs.setup;
  const sizes = [7, 6, 5, 4].map((s) => runs.read<HandsFile>(`base${s}`));
  const other = runs.has('other4') ? [7, 6, 5, 4].map((s) => runs.read<HandsFile>(`other${s}`)) : [];
  const three = (h: HandsFile): Sized => ({ size: h.size, count: h.count, values: h.values.map((v) => v.slice(0, 3)), ...(h.halves ? { halves: h.halves } : {}) });
  const p3 = policyFair(sizes.map(three));
  const seven = sizes[0]!, n = seven.count, k = seven.ids.length;
  const means = Array.from({ length: k }, (_, o) => seven.values.reduce((x, v) => x + v[o]!, 0) / n);
  const error = means.map((m, o) => Math.sqrt(seven.values.reduce((x, v) => x + (v[o]! - m) ** 2, 0) / n / n));

  // Mulliganing for the star, what else the hand kept can do.
  const along = other.length ? alongside(other).slice(1) : [];

  // Fair shares, and how cards of one sort and another go together.
  const parts = runs.has('parts') ? runs.read<{ count: number; cards: number[]; values: number[] }>('parts') : null;
  const share = study.main.map(() => [0, 0, 0]);
  const roles = ['land', 'mana', 'way', 'tutor', 'cards', 'protection'];
  const role = study.main.map((c) => roleOf(all.sheets.find((s) => s.name === c)!));
  const meets = roles.map(() => roles.map(() => [0, 0, 0, 0])); // for each question, and how many pairs
  if (parts) for (let i = 0; i < parts.count; i++) {
    const hand = parts.cards.slice(i * 7, i * 7 + 7);
    const v = (o: number) => (m: number): number => parts.values[(i * 128 + m) * 3 + o]!;
    for (const o of [0, 1, 2]) shapley(v(o)).forEach((x, j) => (share[hand[j]!]![o]! += x / parts.count));
    for (let a = 0; a < 7; a++) for (let b = a + 1; b < 7; b++) {
      const r = roles.indexOf(role[hand[a]!]!), q = roles.indexOf(role[hand[b]!]!);
      if (r < 0 || q < 0) continue;
      const cell = meets[Math.min(r, q)]![Math.max(r, q)]!;
      for (const o of [0, 1, 2]) cell[o]! += together(v(o), a, b);
      cell[3]!++;
    }
  }

  const strengths = new Map<string, Mean>();
  for (let i = 0; runs.has(`strength/${i}`); i++) { const s = runs.read<Mean & { card: string }>(`strength/${i}`); strengths.set(s.card, s); }
  for (let i = 0; i < 400; i++) if (runs.has(`strength2/${i}`)) {
    // More hands for some of them: both runs together.
    const s = runs.read<Mean & { card: string }>(`strength2/${i}`), a = strengths.get(s.card);
    if (a) strengths.set(s.card, { n: a.n + s.n, mean: a.mean.map((m, o) => (m * a.n + s.mean[o]! * s.n) / (a.n + s.n)), error: a.error.map((e, o) => Math.hypot(e * a.n, s.error[o]! * s.n) / (a.n + s.n)) });
  }
  const library = (card: string): Mean | undefined => { const f = `library/${card.replace(/[^A-Za-z]+/g, '-')}`; return runs.has(f) ? runs.read<Mean>(f) : undefined; };
  const cards: CardRow[] = [...strengths].filter(([c]) => c !== BLANK).map(([name, hand]) => {
    const s = all.sheets.find((x) => x.name === name)!, at = study.main.indexOf(name);
    const v = slotValue(name, hand, library(name), study.main.length);
    return { name, role: name === study.star ? 'star' : roleOf(s), in: at >= 0, hand: hand.mean, error: hand.error, slot: v.slot, share: at >= 0 && parts ? share[at]! : null, points: [], how: s.how, from: s.from, tags: s.tags, ...(s.protect ? { beats: runs.setup.beats(name) } : {}) };
  });

  // Points: one for so many percentage points in hand, few enough for the best cards to stand apart. Then how well mulligans go by
  // them alone, and in hands that have a land, and a way to the star or a tutor; whichever does better.
  const unit = [0, 1, 2].map((o) => { const top = Math.max(...cards.map((c) => c.hand[o]!)); return [0.03, 0.02].find((u) => top >= 7 * u) ?? 0.01; });
  for (const c of cards) c.points = c.hand.map((x, o) => Math.round(x / unit[o]!));
  const pointOf = study.main.map((c) => cards.find((x) => x.name === c)?.points ?? [0, 0, 0]);
  const fits = (hand: readonly number[]): boolean => hand.some((c) => role[c] === 'land') && hand.some((c) => role[c] === 'way' || role[c] === 'tutor');
  const rule = (o: number, needs: boolean) => policyBy(sizes.map((h) => ({ ...three(h), points: h.cards.map((seen) => (!needs || fits(seen) ? seen.map((c) => pointOf[c]![o]!).sort((a, b) => b - a).slice(0, h.size).reduce((x, y) => x + y, 0) : -99)) })), o);
  const rules = [0, 1, 2].map((o) => { const plain = rule(o, false), fit = rule(o, true); return fit.value >= plain.value ? { ...fit, able: true } : { ...plain, able: false }; });

  const tree = runs.has('games-0') && runs.has('games-1') ? { any: families(readLines(runs.read<string>('games-0')), modelOf(runs)), one: families(readLines(runs.read<string>('games-1')), modelOf(runs)) } : null;
  const pf = runs.has('pairs') ? runs.read<{ cards: string[]; two: Record<string, { mean: number[]; error: number[] }> }>('pairs') : null;
  const pairs = pf ? Object.entries(pf.two).map(([key, v]) => { const [a, b] = key.split(' ').map(Number) as [number, number]; return { a: pf.cards[a]!, b: pf.cards[b]!, value: v.mean, error: v.error[0]! }; }).sort((a, b) => b.value[0]! - a.value[0]!) : [];

  return {
    name: study.name, source: study.source ?? '', commanders: study.commanders, star: study.star,
    odds: { seven: means.slice(0, 3), error: error.slice(0, 3), policy: p3 },
    plans: { ids: other[0]?.ids.slice(1) ?? [], seven: other[0] ? other[0].ids.slice(1).map((_, o) => other[0]!.values.reduce((x, v) => x + v[o + 1]!, 0) / other[0]!.count) : [], best: other.length ? policyFair(other).value.slice(1) : [], along },
    cards, points: { unit, keep: rules.map((x) => x.keep), able: rules.map((x) => x.able), value: rules.map((x) => x.value) },
    tree, pairs, roles: parts ? { names: roles, matrix: [0, 1, 2].map((o) => meets.map((r) => r.map((c) => (c[3]! > 30 ? c[o]! / c[3]! : null)))) } : null,
  };
}
function modelOf(runs: Runs) { return runs.setup.config(runs.setup.study.main, []).model; }
