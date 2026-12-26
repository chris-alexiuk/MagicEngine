import { weights } from './analysis.js';
import { NativeSolver, type Hands, type PlayedHand, type Raced } from './native.js';
import { won, type Runs } from './run.js';
import type { RaceAsked } from './setup.js';
import { features, manaOf, onward, type Mana, type Row } from './strength.js';
import { BLANK, LIGHT, SETTINGS, type Objective } from './study.js';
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
export interface RacedList { pod: string; games: { seat: number; won: number; lost: number; early: number; step: number; faced: number; held: number; used: number }[] }

/** How a hand's chances are told, and what the next hand on is worth (from the first seven on). */
export interface Rule { weights: number[]; next: number[] }

/** How likely a round is to go by, on average over the three after turn two. */
export const quiet = (scripts: readonly (readonly (readonly unknown[])[])[]): number => [2, 3, 4].reduce((x, t) => x * (scripts.filter((s) => !s[t]!.length).length / scripts.length), 1) ** (1 / 3);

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

/** Hands of the odds (base7 … base4) raced at each table and seat in turn, for how to tell a good one. */
export async function keepRule(runs: Runs, counts: Readonly<Record<number, number>>): Promise<Rule> {
  const { study, pods } = runs.setup, mana = manaOf(runs.setup.all.sheets.slice(0, study.main.length)), rows: Row[] = [], x: number[][] = [];
  for (const [size, count] of Object.entries(counts)) {
    const got = await runs.make(`race/hands-${size}`, async (): Promise<{ id: number; won: number }[]> => {
      const h = runs.read<{ cards: number[][]; kept: number[][] }>(`base${size}`), out: { id: number; won: number }[] = [];
      for (const [p, pod] of pods.entries()) for (const seat of [0, 1, 2, 3]) {
        const mine = Array.from({ length: Math.min(count, h.cards.length) }, (_, i) => i).filter((i) => i % 24 === p * 4 + seat).map((id) => ({ id, kept: h.kept[id] ?? h.cards[id]!, under: h.kept[id] ? h.cards[id]!.filter((c) => !h.kept[id]!.includes(c)) : [] }));
        out.push(...(await play(runs, study.main, pod.name, seat, mine, {})).map((r) => ({ id: r.id, won: sum(r.won) })));
      }
      return out;
    });
    const h = runs.read<{ ids: string[]; cards: number[][]; kept: number[][]; values: number[][] }>(`base${size}`), at = ['any', 'one', 'two', 'keep'].map((id) => h.ids.indexOf(id));
    for (const r of got) { const v = at.map((o) => h.values[r.id]![o]!), cards = h.kept[r.id] ?? h.cards[r.id]!; x.push(told(runs, study.main, v, cards, Number(size), mana)); rows.push({ hand: r.id, size: Number(size), v, cards, by: [r.won] }); }
  }
  const w = weights(x, rows.map((r) => r.by[0]!)), strong = x.map((f) => sum(f.map((a, i) => a * w[i]!)));
  return { weights: w, next: onward(rows, strong, 1).map((b) => b[0]!) };
}

interface Kept { id: number; kept: number[]; under: number[]; step: number }
/** The hands a list keeps: for each game the same places are dealt, seven, seven, six, five, four. */
async function mulliganed(runs: Runs, list: Listed, r: Rule, count: number): Promise<Kept[]> {
  return runs.make(`race/${list.name}/hands`, async () => {
    const asked = weighed(runs.setup.study), model = runs.setup.config(list.main, asked).model, mana = manaOf(model.sheets), sevens = runs.solver(list.main, asked), fewer = runs.solver(list.main, asked, -1, { ...SETTINGS, picks: 5, onePart: true });
    const k = asked.length, at = ['any', 'one', 'two', 'keep'].map((id) => asked.findIndex((q) => q.id === id)), out: Kept[] = new Array(count);
    let open = Array.from({ length: count }, (_, i) => i);
    for (const [step, size] of [7, 7, 6, 5, 4].entries()) {
      const first = 900000 + step * 20000, got = new Map<number, { h: Hands; i: number }>();
      // (Runs of games that are still open, dealt together.)
      const parts: number[][] = [];
      for (const g of open) { const l = parts[parts.length - 1]; if (l && g - l[l.length - 1]! <= (size < 7 ? 1 : 4) && l.length < 60) { for (let j = l[l.length - 1]! + 1; j <= g; j++) l.push(j); } else parts.push([g]); }
      let next = 0;
      await Promise.all([0, 1].map(async () => { while (next < parts.length) { const p = parts[next++]!; const h = await (size < 7 ? fewer : sevens).hands({ first: first + p[0]!, count: p.length, size, draws: size < 7 ? 1 : 2, creature: 0.93 }); p.forEach((g, i) => got.set(g, { h, i })); } }));
      open = open.filter((g) => {
        const { h, i } = got.get(g)!, seen = [...h.cards.subarray(i * 7, i * 7 + 7)], kept = size < 7 ? [...h.kept.subarray(i * 7, i * 7 + size)] : seen;
        const strong = sum(told(runs, list.main, at.map((o) => (o < 0 ? 0 : h.values[i * k + o]!)), kept, size, mana).map((a, j) => a * r.weights[j]!));
        if (step < 4 && strong < r.next[step + 1]!) return true;
        out[g] = { id: g, kept, under: seen.filter((c) => !kept.includes(c)), step };
        return false;
      });
    }
    return out;
  });
}

/** A list at one kind of table: `count` games, the seats in turn. */
export async function raced(runs: Runs, list: Listed, r: Rule, pod: string, count: number, q: RaceAsked = {}, as = ''): Promise<RacedList> {
  const hands = await mulliganed(runs, list, r, count);
  return runs.make(`race/${list.name}/${pod}${as}`, async () => {
    const games: RacedList['games'] = [];
    for (const seat of [0, 1, 2, 3]) for (const g of await play(runs, list.main, pod, seat, hands.filter((h) => h.id % 4 === seat), q)) games[g.id] = { seat, won: sum(g.won), lost: sum(g.lost), early: g.won[0]! + g.won[1]!, step: hands[g.id]!.step, faced: g.faced, held: g.held, used: g.used };
    return { pod, games };
  });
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
/** Which other ways the others might be: Mindbreak Trap always for nothing; those with an answer use it three times in five. */
export const WAYS: readonly { as: string; pods: readonly string[]; q: RaceAsked }[] = [{ as: '-trap', pods: ['turbo', 'field'], q: { trap: true } }, { as: '-0.6', pods: ['field'], q: { will: 0.6 } }];
export const RACED = ['turbo', 'midrange', 'disruption', 'mirror'] as const;

/** All of it: the lists at every kind of table, each card by itself, and the lists again with the others some other way. */
export async function race(runs: Runs, n: (x: number) => number, say: (text: string) => void): Promise<void> {
  const { study, pods } = runs.setup, r = await keepRule(runs, { 7: n(2400), 6: n(720), 5: n(480), 4: n(240) }), lists = listed(runs);
  const mean = (x: readonly number[]): string => (100 * sum(x) / x.length).toFixed(1);
  for (const pod of pods) for (const l of lists) { const got = await raced(runs, l, r, pod.name, n(1200)); say(`${pod.name}, ${l.label}: won ${mean(got.games.map((g) => g.won))}, lost ${mean(got.games.map((g) => g.lost))}`); }
  const out = study.race?.lists.find((l) => l.out?.length)?.out, slot = out ? study.main.indexOf(out[0]!) : idleSlots(runs)[0];
  for (const pod of RACED) for (const card of [BLANK, ...(study.race?.cards ?? [])]) await cardRaced(runs, card, slot, pod, n(960));
  for (const { as, pods: at, q } of WAYS) for (const pod of at) for (const l of lists.filter((x) => x.ways)) await raced(runs, l, r, pod, n(1200), q, as);
}
