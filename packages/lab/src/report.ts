import { alongside, policy, policyFair, together, type Policy, type Sized } from './analysis.js';
import { families, type Families } from './families.js';
import { readLines } from './referee.js';
import type { Mean, Runs } from './run.js';
import { alike, rule, scores, type Adds, type Work } from './scores.js';
import { STILLS, beyond, examples, features, manaOf, rowsOf, tablesOf, tiers, told, worth, type AtTable, type Example, type Mana, type Row, type Table, type Tiers } from './strength.js';
import { BLANK } from './study.js';
import type { Known, Long } from './suite.js';

/** What the page shows of a study: made from the files of its runs. Chances are 0–1; differences too; scores 0–10. */
export interface Report {
  name: string;
  source: string;
  commanders: string[];
  star: string;
  /** A win by turn two: with nobody answering, through one answer, through two. */
  odds: { seven: number[]; error: number[]; policy: Policy };
  /** The star alone, if other plans are as good: from a random seven, and mulliganing for him. */
  alone: { seven: number[]; best: number[] } | null;
  /** How strong hands are at each table (strength.ts), and what that makes of them. */
  strength: Strong | null;
  tiers: Tiers | null;
  examples: Example[];
  /** Each plan by itself: from a random seven; mulliganing for it; at the hand that is kept for a protected win. */
  plans: { ids: string[]; seven: number[]; best: number[]; along: number[] };
  cards: CardRow[];
  /** Adding up the openers of a hand: how many to keep it with (by size), and how strong the hand is that one ends up with; if each hand is told as well as can be (`best`); and an average seven. */
  rule: { keep: number[]; value: number; best: number; average: number } | null;
  tree: { any: Families; one: Families; slow: Families | null } | null;
  pairs: { a: string; b: string; value: number[]; error: number[] }[];
  /** How much more two cards of one kind and another are worth in the same hand than apart, for each question. */
  roles: { names: string[]; matrix: (number | null)[][][] } | null;
}
/** `beyond`: for each place of the deck; `mana`: which places are lands, and which make mana by themselves; `tables`: the pods, the field first. */
export interface Strong { beyond: number[]; mana: Mana; tables: (Table & { name: string })[]; /** How many hands were played on in the field. */ hands: number }
export interface CardRow {
  name: string;
  role: string;
  in: boolean;
  /** Kept because it wins the game once a win is there; that isn't counted here. */
  closes: boolean;
  power: number;
  flex: number;
  opener: number;
  /** The four jobs, against the best card at each. */
  work: Record<Work, number | null>;
  /** In the opening hand, against a blank: a win unopposed, through one answer, through two; the slow plan with protection. */
  hand: number[];
  error: number[];
  /** What it adds to the strength of an opening hand besides what the hand can do by turn two (strength.ts): a win on a later turn; null for cards nobody was dealt. */
  long: number | null;
  how: string;
  from: string;
  tags: string[];
  /** What a random seven loses if the card is cut for a blank: a win unopposed, through one answer, through two; the slow plan. */
  gone: number[] | null;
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

type HandsFile = Known & Sized;

/** `many`: so many examples of each sort of hand (suite.ts counts those more closely, and one of them is shown). */
export function report(runs: Runs, many = 1): Report {
  const { study, all } = runs.setup;
  const sizes = [7, 6, 5, 4].map((s) => runs.read<HandsFile>(`base${s}`)), seven = sizes[0]!, ids = seven.ids, n = seven.values.length;
  const pick = (o: readonly number[]): Sized[] => sizes.map((h) => ({ size: h.size, count: h.count, values: h.values.map((v) => o.map((i) => v[i]!)), ...(h.halves ? { halves: h.halves.map((v) => o.map((i) => v[i]!)) } : {}) }));
  const mean = (o: number): number => seven.values.reduce((x, v) => x + v[o]!, 0) / n, first = [0, 1, 2];
  const [stars, slow] = [['star0', 'star1', 'star2'].map((id) => ids.indexOf(id)), ids.indexOf('keep')];

  // Each plan by itself, and what the hand kept for a protected win can do besides.
  const others = ids.map((_, i) => i).filter((i) => i > 2 && !['star1', 'star2'].includes(ids[i]!)), best = policyFair(sizes).value, along = alongside(sizes, 1);

  // How cards of one sort and another go together.
  const parts = runs.has('parts') ? runs.read<{ count: number; cards: number[]; values: number[] }>('parts') : null;
  const roles = ['land', 'mana', 'way', 'tutor', 'cards', 'protection'];
  const role = study.main.map((c) => roleOf(all.sheets.find((s) => s.name === c)!));
  const meets = roles.map(() => roles.map(() => [0, 0, 0, 0])); // for each question, and how many pairs
  if (parts) for (let i = 0; i < parts.count; i++) {
    const hand = parts.cards.slice(i * 7, i * 7 + 7);
    const v = (o: number) => (m: number): number => parts.values[(i * 128 + m) * 3 + o]!;
    for (let a = 0; a < 7; a++) for (let b = a + 1; b < 7; b++) {
      const r = roles.indexOf(role[hand[a]!]!), q = roles.indexOf(role[hand[b]!]!);
      if (r < 0 || q < 0) continue;
      const cell = meets[Math.min(r, q)]![Math.max(r, q)]!;
      for (const o of first) cell[o]! += together(v(o), a, b);
      cell[3]!++;
    }
  }

  // What each card adds, job by job, and the three numbers made from it.
  const strengths = new Map<string, Mean>();
  for (let i = 0; runs.has(`strength/${i}`); i++) { const s = runs.read<Mean & { card: string }>(`strength/${i}`); if (s.card !== BLANK) strengths.set(s.card, s); }
  const backups = (study.backups ?? []).flatMap((b) => b.cards), own = study.backups?.find((b) => b.label === study.slow)?.cards ?? [];
  // (What it adds to the strength of an opening hand: by what it adds to the hand's chances by turn two; and to later turns, by what it
  // brings besides, and as a land or a Mox among six other cards that may have none, or plenty.)
  const hands = strong(runs), field = hands?.tables[0], still = STILLS[1], mana = manaOf(study.main.map((c) => all.sheets.find((s) => s.name === c)!));
  const six = seven.cards.map((c) => c.slice(0, 6)), often = (f: (c: readonly number[]) => boolean): number => six.filter(f).length / n;
  const dry = often((c) => !c.some((x) => mana.source[x])), landless = often((c) => !c.some((x) => mana.land[x])), flooded = often((c) => c.filter((x) => mana.land[x]).length >= 3);
  const [any, keep] = [mean(0), slow < 0 ? 0 : mean(slow)];
  const adding = (x: readonly number[]): number => worth(field!.told.parts.map((p) => x.reduce((n, d, i) => n + d * p[i + 1]!, 0)), still);
  const later = (c: string): number => { const m = manaOf([all.sheets.find((s) => s.name === c)!]), [land, source] = [Number(m.land[0]), Number(m.source[0])]; return adding([0, 0, 0, 0, 0, hands!.besides.get(c) ?? 0, 0, -dry * source, -landless * land, flooded * land]); };
  const opening = (c: string, m: readonly number[]): number => (field ? adding([m[0]!, m[1]!, m[2]!, m[3] ?? 0, (m[3] ?? 0) * (1 - any) - keep * m[0]!]) + later(c) : m[1]!);
  const long = (c: string): number | null => (hands?.besides.has(c) ? later(c) : null);
  const adds = new Map([...strengths].map(([c, s]): [string, Adds] => [c, { fast: s.mean[0]!, one: s.mean[1]!, two: s.mean[2]!, long: long(c), keep: s.mean[3] ?? null, opener: opening(c, s.mean) }]));
  const scored = scores(adds, study.main.filter((c) => c !== study.star), own);
  // (Cutting a card: what it does in the opening hand, as often as it is there, and what it does as a card to be drawn or looked for.)
  const size = study.main.length, slots = new Map<string, Mean>();
  study.main.forEach((c, i) => { if (runs.has(`slots/${i}`)) slots.set(c, runs.read<Mean>(`slots/${i}`)); });
  const cards: CardRow[] = [...strengths].map(([name, s]) => {
    const sheet = all.sheets.find((x) => x.name === name)!, x = scored.get(name)!;
    return {
      name, role: name === study.star ? 'star' : roleOf(sheet), in: study.main.includes(name), closes: Boolean(study.keep?.includes(name)) && name !== study.star && !backups.includes(name),
      power: x.power, flex: x.flex, opener: x.opener, work: x.work, hand: s.mean, error: s.error, long: long(name), gone: slots.has(name) ? s.mean.map((x, o) => (7 / size) * x + (1 - 7 / size) * slots.get(name)!.mean[o]!) : null, how: sheet.how, from: sheet.from, tags: sheet.tags, ...(sheet.protect ? { beats: runs.setup.beats(name) } : {}),
    };
  });
  const opener = study.main.map((c) => Math.round(scored.get(c)?.opener ?? 0)), next = field?.onward[1]!;
  const at = ['any', 'one', 'two', 'keep'].map((id) => ids.indexOf(id));
  const told_ = field && sizes.map((h) => h.values.map((v, i) => told(field.told, features(at.map((o) => (o < 0 ? 0 : v[o]!)), h.kept[i] ?? h.cards[i]!, h.size, hands.beyond, mana), still)));

  const read = (id: string): Families => families(readLines(runs.read<string>(id)), modelOf(runs));
  const tree = runs.has('games-0') && runs.has('games-1') ? { any: read('games-0'), one: read('games-1'), slow: runs.has('games-slow') ? read('games-slow') : null } : null;
  const pf = runs.has('pairs') ? runs.read<{ cards: string[]; two: Record<string, { mean: number[]; error: number[] }> }>('pairs') : null;
  const pairs = pf ? Object.entries(pf.two).map(([key, v]) => { const [a, b] = key.split(' ').map(Number) as [number, number]; return { a: pf.cards[a]!, b: pf.cards[b]!, value: v.mean, error: v.error }; }).sort((a, b) => b.value[0]! - a.value[0]!) : [];

  return {
    name: study.name, source: study.source ?? '', commanders: study.commanders, star: study.star,
    odds: { seven: first.map(mean), error: first.map((o) => Math.sqrt(seven.values.reduce((x, v) => x + (v[o]! - mean(o)) ** 2, 0) / n / n)), policy: policyFair(pick(first)) },
    alone: stars[0]! < 0 ? null : { seven: stars.map(mean), best: stars.map((o) => best[o]!) },
    strength: hands && { beyond: hands.beyond, mana, tables: hands.tables, hands: hands.hands }, tiers: field ? tiers(sizes, hands.beyond, mana, field.told, next, still) : null, examples: field ? examples(many === 1 && runs.has('examples') ? runs.read<Known>('examples') : { ...seven, kept: [] }, opener, hands.beyond, mana, field.told, next[1]!, still, many) : [],
    plans: { ids: others.map((i) => ids[i]!), seven: others.map(mean), best: others.map((i) => best[i]!), along: others.map((i) => along[i]!) },
    cards, rule: told_ ? { ...rule(sizes, opener, mana.source, told_), best: policy(sizes.map((h, i) => ({ size: h.size, count: h.count, values: told_[i]!.map((x) => [x]) }))).value[0]!, average: told_[0]!.reduce((x, y) => x + y, 0) / n } : null,
    tree, pairs, roles: parts ? { names: roles, matrix: first.map((o) => meets.map((r) => r.map((c) => (c[3]! > 30 ? c[o]! / c[3]! : null)))) } : null,
  };
}

/** How strong hands are at every table, from those that were played on; and what a card brings besides, those of the better lists too. */
function strong(runs: Runs): (Omit<Strong, 'mana'> & { besides: Map<string, number> }) | null {
  const { study, all, pods } = runs.setup, there = pods.filter((p) => runs.has(`long/${p.name}-4`));
  if (!there.length) return null;
  const slow = (name: string): Row[] => (runs.has(`long/${name}`) ? rowsOf({ size: 7, known: runs.read<Known>('slow7'), played: runs.read<Long>(`long/${name}`) }) : []);
  const of = (pod: string): AtTable => ({
    name: pod, dealt: [pod, `${pod}-more`].flatMap((name) => [7, 6, 5, 4].flatMap((size) => (runs.has(`long/${name}-${size}`) ? rowsOf({ size, known: runs.read<Known>(`base${size}`), played: runs.read<Long>(`long/${name}-${size}`) }) : []))),
    looked: slow(`${pod}-slow`), free: slow(`${pod}-free`),
  });
  const mana = (main: readonly string[]): Mana => manaOf(main.map((c) => all.sheets.find((s) => s.name === c)!));
  const out = tablesOf(there.map((p) => of(p.name)), mana(study.main)), besides = new Map<string, number>();
  // (Cards that play the same are one kind: their numbers are put together. And less what a card that does nothing seems to bring.)
  const add = (main: readonly string[], w: readonly number[]): void => {
    const of = main.map((c) => all.sheets.find((x) => x.name === c)!), kinds = new Map<string, number[]>(), mean = (at: readonly number[]): number => at.reduce((n, i) => n + w[i]!, 0) / Math.max(1, at.length);
    of.forEach((x, i) => (kinds.get(alike(x)) ?? kinds.set(alike(x), []).get(alike(x))!).push(i));
    const zero = mean(of.flatMap((x, i) => (x.kind === 'blank' && !x.protect && !x.trick && !x.blue ? [i] : [])));
    main.forEach((c, i) => { if (!besides.has(c)) besides.set(c, mean(kinds.get(alike(of[i]!))!) - zero); });
  };
  add(study.main, out.beyond);
  for (const id of ['one', 'two']) if (runs.has(`long/${id}`)) {
    const { main } = runs.read<{ main: string[] }>(`swaps/${id}`);
    add(main, beyond(rowsOf({ size: 7, known: runs.read<Known>(`long/${id}7`), played: runs.read<Long>(`long/${id}`) }), mana(main)));
  }
  return { ...out, besides };
}

function modelOf(runs: Runs) { return runs.setup.config(runs.setup.study.main, []).model; }
