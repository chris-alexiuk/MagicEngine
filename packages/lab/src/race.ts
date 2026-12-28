import { weights } from './analysis.js';
import { NativeSolver, type PlayedHand, type Raced } from './native.js';
import { won, type Runs } from './run.js';
import type { RaceAsked } from './setup.js';
import { features, manaOf, onward, type Mana, type Row } from './strength.js';
import { BLANK, LIGHT, SETTINGS, type Objective, type Settings } from './study.js';
import { CREATURE, idleSlots, LAST, traded, weighed, type Swap } from './suite.js';

/**
 * Whole lists against opponents who go for it too (rivals.ts): hands dealt and mulliganed, played on to turn six, the answers in
 * them kept for the attempts of the others that nobody else stops. What comes out is how often each list wins first, table by
 * table and seat by seat — and what one card does for that, in the opening hand against a card that does nothing.
 *
 * Every list is dealt the same places of the deck and meets the same games of the others, so two lists differ only where their
 * cards do. A hand is kept if it is told to win more often than the next one would: told from what it can do by turn two and from
 * the free answers in it, fitted once, to the study's own list over all the tables, and used for every list.
 */

/** A list to be raced, by a name. */
export interface Listed { name: string; main: readonly string[] }
/** `rows`: for each game its seat, how often it was won, and lost, by then; which of the hands was kept (0: the first seven); attempts faced and stopped, with which cards (bits). */
export interface RacedList { pod: string; games: { seat: number; won: number; lost: number; early: number; step: number; faced: number; held: number; used: number; slow: number[] }[] }

/** How a hand's chances are told, and what the next hand on is worth (from the first seven on). */
export interface Rule { weights: number[]; next: number[] }

/** How likely a round is to go by, on average over the three after turn two. */
export const quiet = (scripts: readonly (readonly (readonly { slow?: number }[])[])[]): number => [2, 3, 4].reduce((x, t) => x * (scripts.filter((s) => s[t]!.every((r) => r.slow)).length / scripts.length), 1) ** (1 / 3);

const FREE = ~1;
/** Cards in a hand that could stop an attempt for nothing, or for a card. */
const answers = (runs: Runs, main: readonly string[], cards: readonly number[]): number => cards.filter((c) => { const s = runs.setup.rivals.stops.get(main[c]!); return s && s.ways & FREE; }).length;
const told = (runs: Runs, main: readonly string[], v: readonly number[], cards: readonly number[], size: number, mana: Mana): number[] => [...features(v, cards, size, main.map(() => 0), mana), answers(runs, main, cards)];

const solvers = new WeakMap<Runs, Map<string, NativeSolver>>();
function solverOf(runs: Runs, main: readonly string[], pod: string, seat: number, q: RaceAsked): NativeSolver {
  const { setup } = runs, key = JSON.stringify([main, pod, seat, q]);
  const known = solvers.get(runs) ?? solvers.set(runs, new Map()).get(runs)!;
  const still = quiet([0, 1, 2, 3].flatMap((s) => setup.race(pod, s, q).scripts));
  const asked: Objective[] = [{ id: 'race', label: '', goals: won(setup.study), lastTurn: LAST, layers: 0, table: setup.pods.findIndex((p) => p.name === pod), still }];
  return known.get(key) ?? known.set(key, new NativeSolver(setup.config(main, asked, seat, LIGHT, pod, true, q).config, 1)).get(key)!;
}
const play = (runs: Runs, main: readonly string[], pod: string, seat: number, hands: readonly PlayedHand[], q: RaceAsked): Promise<Raced[]> => solverOf(runs, main, pod, seat, q).race(hands, { objective: 0, seat, creature: CREATURE[seat]!, times: 1, last: LAST });
const sum = (x: readonly number[]): number => x.reduce((a, b) => a + b, 0);

/** A lighter search to choose hands by, for a first look at a list: four times as fast. It wins some 0.4 games of a hundred less, whatever the list. */
const GLANCED: Settings = { ...LIGHT, picks: 5, onePart: true };
/** Hands of a size with their values (any, one, two, keep), a win that waits counted for what it comes to. */
interface Valued { v: number[]; kept: number[]; under: number[] }
async function valued(runs: Runs, main: readonly string[], size: number, first: number, ids: readonly number[], q: RaceAsked, light = false): Promise<Valued[]> {
  const asked = weighed(runs.setup.study), k = asked.length, at = ['any', 'one', 'two', 'keep'].map((id) => asked.findIndex((o) => o.id === id));
  const solver = new NativeSolver(runs.setup.config(main, asked, -1, light ? GLANCED : size < 7 ? { ...SETTINGS, picks: 5, onePart: true } : SETTINGS, 'field', true, undefined, q).config, k), got = new Map<number, Valued>();
  // Runs of neighbours are dealt together, with a few nobody asked for in between.
  const parts: number[][] = [];
  for (const g of ids) { const l = parts[parts.length - 1]; if (l && g - l[l.length - 1]! <= (size < 7 ? 1 : 4) && l.length < 60) { for (let j = l[l.length - 1]! + 1; j <= g; j++) l.push(j); } else parts.push([g]); }
  let next = 0;
  await Promise.all([0, 1].map(async () => {
    while (next < parts.length) {
      const p = parts[next++]!, h = await solver.hands({ first: first + p[0]!, count: p.length, size, draws: 1, creature: 0.93 });
      p.forEach((g, i) => { const seen = [...h.cards.subarray(i * 7, i * 7 + 7)], kept = size < 7 ? [...h.kept.subarray(i * 7, i * 7 + size)] : seen; got.set(g, { v: at.map((o) => (o < 0 ? 0 : h.values[i * k + o]!)), kept, under: seen.filter((c) => !kept.includes(c)) }); });
    }
  }));
  return ids.map((g) => got.get(g)!);
}

/** What the wins that wait came to: by card (seven kept, or five) and whether mana was over: how often such a card resolved, won at once, won the turn after, was lost in between. */
export type Waited = [number, number, number, number][];
export const waited = (games: readonly { slow: readonly number[] }[]): Waited => [0, 1, 2, 3].map((k) => [0, 1, 2, 3].map((j) => games.reduce((x, g) => x + g.slow[4 * k + j]!, 0)) as [number, number, number, number]);
/** What such a card is worth on average as it resolves, for the choices: from random sevens at every table, with each of those cards in the list. */
export async function waits(runs: Runs, count: number, light = false): Promise<[number, number, number, number]> {
  const { study, pods } = runs.setup, five = Object.keys(study.after?.waits ?? {}).filter((c) => !study.main.includes(c)), main = traded(study.main, idleSlots(runs).slice(0, five.length).map((s) => study.main[s]!), five);
  const games = await runs.make(light && !runs.has('race/waits') ? 'sift/waits' : 'race/waits', async () => {
    const hands = await valued(runs, main, 7, 980000, Array.from({ length: count }, (_, i) => i), {}, light), out: Raced[] = [];
    for (const [p, pod] of pods.entries()) for (const seat of [0, 1, 2, 3]) out.push(...(await play(runs, main, pod.name, seat, hands.flatMap((h, id) => (id % 24 === p * 4 + seat ? [{ id, kept: h.kept, under: [] }] : [])), {})));
    return out;
  });
  return waited(games).map(([n, now, next]) => (n > 0 ? (now + next) / n : 0.5)) as [number, number, number, number];
}

/** Hands raced at each table and seat in turn, for how to tell a good one. */
export async function keepRule(runs: Runs, counts: Readonly<Record<number, number>>, q: RaceAsked, light = false): Promise<Rule> {
  const { study, pods } = runs.setup, mana = manaOf(runs.setup.all.sheets.slice(0, study.main.length)), rows: Row[] = [], x: number[][] = [];
  for (const [size, count] of Object.entries(counts)) {
    const got = await runs.make(`${light ? 'sift' : 'race'}/hands-${size}`, async (): Promise<(Valued & { won: number })[]> => {
      const hands = await valued(runs, study.main, Number(size), 500000 + 10000 * Number(size), Array.from({ length: count }, (_, i) => i), q, light), out: (Valued & { won: number })[] = [];
      for (const [p, pod] of pods.entries()) for (const seat of [0, 1, 2, 3]) for (const r of await play(runs, study.main, pod.name, seat, hands.flatMap((h, id) => (id % 24 === p * 4 + seat ? [{ id, kept: h.kept, under: h.under }] : [])), q)) out.push({ ...hands[r.id]!, won: sum(r.won) });
      return out;
    });
    got.forEach((r, hand) => { x.push(told(runs, study.main, r.v, r.kept, Number(size), mana)); rows.push({ hand, size: Number(size), v: r.v, cards: r.kept, by: [r.won] }); });
  }
  const w = weights(x, rows.map((r) => r.by[0]!)), strong = x.map((f) => sum(f.map((a, i) => a * w[i]!)));
  return { weights: w, next: onward(rows, strong, 1).map((b) => b[0]!) };
}

interface Kept { id: number; kept: number[]; under: number[]; step: number }
/** The hands a list keeps: for each game the same places are dealt, seven, seven, six, five, four. */
async function mulliganed(runs: Runs, list: Listed, r: Rule, count: number, q: RaceAsked, light = false): Promise<Kept[]> {
  return runs.make(`${light ? 'sift' : 'race'}/${list.name}/hands`, async () => {
    const mana = manaOf(runs.setup.config(list.main, []).model.sheets), out: Kept[] = new Array(count);
    let open = Array.from({ length: count }, (_, i) => i);
    for (const [step, size] of [7, 7, 6, 5, 4].entries()) {
      const hands = await valued(runs, list.main, size, 900000 + step * 20000, open, q, light);
      open = open.filter((g, i) => {
        const h = hands[i]!, strong = sum(told(runs, list.main, h.v, h.kept, size, mana).map((a, j) => a * r.weights[j]!));
        if (step < 4 && strong < r.next[step + 1]!) return true;
        out[g] = { id: g, kept: h.kept, under: h.under, step };
        return false;
      });
    }
    return out;
  });
}

/** A list at one kind of table: `count` games, the seats in turn. */
export async function raced(runs: Runs, list: Listed, r: Rule, pod: string, count: number, q: RaceAsked = {}, as = ''): Promise<RacedList> {
  const hands = await mulliganed(runs, list, r, count, q);
  return runs.make(`race/${list.name}/${pod}${as}`, async () => {
    const games: RacedList['games'] = [];
    for (const seat of [0, 1, 2, 3]) for (const g of await play(runs, list.main, pod, seat, hands.filter((h) => h.id % 4 === seat), q)) games[g.id] = { seat, won: sum(g.won), lost: sum(g.lost), early: g.won[0]! + g.won[1]!, step: hands[g.id]!.step, faced: g.faced, held: g.held, used: g.used, slow: g.slow };
    return { pod, games };
  });
}

/**
 * A first look at a list: how often it wins each of `count` games. Each hand plays at one of the tables instead of at all six (most of
 * what is uncertain lies in the hands, so that makes the error a quarter larger, for a sixth of the games), and is chosen by a lighter
 * search. For what is worth a closer look, `raced`.
 */
export async function sifted(runs: Runs, list: Listed, r: Rule, count: number, q: RaceAsked = {}): Promise<number[]> {
  const { pods } = runs.setup, hands = await mulliganed(runs, list, r, count, q, true);
  return runs.make(`sift/${list.name}/games`, async () => {
    const out: number[] = new Array(count).fill(0);
    for (const [p, pod] of pods.entries()) for (const seat of [0, 1, 2, 3]) for (const g of await play(runs, list.main, pod.name, seat, hands.filter((h) => h.id % 4 === seat && (h.id >> 2) % pods.length === p), q)) out[g.id] = sum(g.won);
    return out;
  });
}
/** Swaps as they are written, "Firestorm > Ad Nauseam; …": the list after them, by a name of its own. */
export function exchanged(runs: Runs, text: string): Listed {
  const { study } = runs.setup, pairs = text.split(';').map((x) => x.split('>').map((c) => c.trim())).filter((x) => x.some(Boolean));
  const known = new Set(runs.setup.all.sheets.map((s) => s.name));
  for (const [out, into, ...more] of pairs) {
    if (!out || !into || more.length) throw new Error('one card for one other: "Firestorm > Ad Nauseam; …"');
    if (!study.main.includes(out)) throw new Error(`not in the list: ${out}`);
    if (!known.has(into) || study.main.includes(into)) throw new Error(study.main.includes(into) ? `in the list already: ${into}` : `not among the study's candidates: ${into}`);
  }
  const into = pairs.map((p) => p[1]!);
  return { name: into.map((c) => c.replace(/[^A-Za-z]+/g, '')).join('-') + '-for-' + pairs.map((p) => p[0]!.replace(/[^A-Za-z]+/g, '')).join('-'), main: traded(study.main, pairs.map((p) => p[0]!), into) };
}
/** A first look at some swaps, against the list as it is. */
export async function sift(runs: Runs, text: string, n: (x: number) => number): Promise<{ now: number; then: number; gain: number; error: number; games: number }> {
  const list = exchanged(runs, text), count = n(1200), q: RaceAsked = runs.setup.study.after ? { waits: await waits(runs, n(480), true) } : {}, r = await keepRule(runs, { 7: n(1200), 6: n(480), 5: n(240), 4: n(240) }, q, true);
  const now = await sifted(runs, { name: 'now', main: runs.setup.study.main }, r, count, q), then = await sifted(runs, list, r, count, q), d = then.map((x, i) => x - now[i]!), gain = sum(d) / count;
  return { now: sum(now) / count, then: sum(then) / count, gain, error: Math.sqrt(sum(d.map((x) => (x - gain) ** 2)) / count / count), games: count };
}

/** What a card in the opening hand is worth in the race, the same six others with a card that does nothing instead: `count` sevens at each kind of table, kept as they come. */
export async function cardRaced(runs: Runs, card: string, slot: number, pod: string, count: number, q: RaceAsked = {}, as = ''): Promise<{ card: string; won: number[]; used: number }> {
  const { main } = runs.setup.study;
  return runs.make(`race/cards/${(card === BLANK ? 'none' : card).replace(/[^A-Za-z]+/g, '-')}/${pod}${as}`, async () => {
    const list = runs.at(slot, card), hands = await new NativeSolver(runs.setup.config(list, [{ id: 'deal', label: '', goals: won(runs.setup.study), lastTurn: 1, layers: 0 }]).config, 1).hands({ first: 950000, count, size: 7, draws: 1, force: slot }), id = runs.setup.rivals.stops.get(card)?.id ?? -1;
    const out: number[] = new Array(count).fill(-1);
    let used = 0;
    for (const seat of [0, 1, 2, 3]) {
      // (Hands that hold the card's own old place are left out: it isn't there any more.)
      const old = main.indexOf(card), mine = Array.from({ length: count }, (_, i) => i).filter((i) => i % 4 === seat).map((i) => ({ id: i, kept: [...hands.cards.subarray(i * 7, i * 7 + 7)], under: [] })).filter((h) => old < 0 || old === slot || !h.kept.includes(old));
      for (const g of await play(runs, list, pod, seat, mine, q)) { out[g.id] = sum(g.won); if (id >= 0 && g.used >>> id & 1) used++; }
    }
    return { card, won: out, used: used / count };
  });
}

/** The lists of a study that are raced: as it is, and what it says (study.race). */
export function listed(runs: Runs): (Listed & { label: string; out: string[]; into: string[]; ways: boolean })[] {
  const { study } = runs.setup, now = { name: 'now', label: 'As it is', main: study.main, out: [], into: [], ways: true };
  return [now, ...(study.race?.lists ?? []).map((l) => {
    const from = l.from ? runs.read<Swap>(`swaps/${l.from}`).main : study.main, main = traded(from, l.out ?? [], l.into ?? []);
    return { name: l.id, label: l.label, ways: Boolean(l.ways), main, out: study.main.filter((c) => !main.includes(c)), into: main.filter((c) => !study.main.includes(c)) };
  })];
}
/** What else might be: Mindbreak Trap always for nothing; those with an answer use it three times in five; a Necrodominance that no card has to be kept for to get rid of. */
export const WAYS: readonly { as: string; pods: readonly string[]; q: RaceAsked }[] = [{ as: '-trap', pods: ['turbo', 'field'], q: { trap: true } }, { as: '-0.6', pods: ['field'], q: { will: 0.6 } }, { as: '-off0', pods: ['turbo', 'field'], q: { off: 0 } }];
export const RACED = ['turbo', 'midrange', 'disruption', 'mirror'] as const;

/** All of it: the lists at every kind of table, each card by itself, and the lists again with the others some other way. */
export async function race(runs: Runs, n: (x: number) => number, say: (text: string) => void): Promise<void> {
  const { study, pods } = runs.setup, all: RaceAsked = study.after ? { waits: await waits(runs, n(1200)) } : {}, r = await keepRule(runs, { 7: n(2400), 6: n(720), 5: n(480), 4: n(240) }, all), lists = listed(runs);
  const mean = (x: readonly number[]): string => (100 * sum(x) / x.length).toFixed(1);
  for (const pod of pods) for (const l of lists) { const got = await raced(runs, l, r, pod.name, n(1200), all); say(`${pod.name}, ${l.label}: won ${mean(got.games.map((g) => g.won))}, lost ${mean(got.games.map((g) => g.lost))}`); }
  const out = study.race?.lists.find((l) => l.out?.length)?.out, slot = out ? study.main.indexOf(out[0]!) : idleSlots(runs)[0];
  for (const pod of RACED) for (const card of [BLANK, ...(study.race?.cards ?? [])]) await cardRaced(runs, card, slot, pod, n(960), all);
  for (const { as, pods: at, q } of WAYS) for (const pod of at) for (const l of lists.filter((x) => x.ways)) await raced(runs, l, r, pod, n(1200), { ...all, ...q }, as);
}
