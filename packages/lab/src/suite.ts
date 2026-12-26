import type { Field } from './prepare.js';
import { report } from './report.js';
import { Referee, readLines, type Line } from './referee.js';
import { NativeSolver, type Hands, type PlayedAsked, type PlayedHand, type PlayedOn } from './native.js';
import type { Setup } from './setup.js';
import { difference, plain, slotValue, won, type Mean, type Runs } from './run.js';
import { TRICK } from './sheets.js';
import { race } from './race.js';
import { alike } from './scores.js';
import { BLANK, FINE, LEVEL, LONG, SETTINGS, SURE, type Model, type Objective, type Study } from './study.js';

/**
 * The runs every study has, in the order they are most use in. Each can be made by itself; `scale` makes them all smaller (a
 * first look at a new deck) or larger.
 */

/** How often some opponent has a creature by one's second turn, from each seat (pods.ts); and over all. */
export const CREATURE = [0.86, 0.93, 0.96, 0.98], ANY_SEAT = 0.93;

/**
 * Every question about an opening hand: a win, through none, one and two answers; the star alone, if other plans are as good; a win
 * a turn sooner; each other plan; the plan for a longer game with a spell to protect it (`keep`), and that or a win (`either`).
 */
export function questions(study: Study): Objective[] {
  const ask = (id: string, label: string, goals: string[], layers = 0, lastTurn = study.turns): Objective => ({ id, label, goals, lastTurn, layers });
  const backups = (study.backups ?? []).filter((b) => b.cards.some((c) => study.main.includes(c)));
  return [
    ...plain(study), ...(study.wins?.length ? [0, 1, 2].map((l) => ask(`star${l}`, study.star, ['star'], l)) : []),
    ask('t1', '', won(study), 0, study.turns - 1),
    // (Mystic Remora is there for the others' first turns.)
    ...backups.map((b) => ask(b.label, b.label, [b.label], 0, b.label === 'Mystic Remora' ? 1 : study.turns)),
    ...(study.slow && study.main.some((c) => study.backups?.find((b) => b.label === study.slow)?.cards.includes(c)) ? [ask('keep', study.slow, [study.slow], 1), ask('either', '', [...won(study), study.slow], 1)] : []),
  ];
}

/** What a card is weighed for: a win (through none, one and two answers) and, if there is one, the plan for a longer game. */
export const weighed = (study: Study): Objective[] => [...plain(study), ...questions(study).filter((q) => q.id === 'keep')];

/** Other plans none of whose cards are in the list. */
export const missing = (study: Study): NonNullable<Study['backups']> => (study.backups ?? []).filter((b) => !b.cards.some((c) => study.main.includes(c)));

/** Lines the engine played again: how many went through, how many weren't tried (and why), which didn't. */
export interface Refereed { lines: number; through: number; left: Record<string, number>; lost: string[] }

/** Hands played out: how often the best play won, against what was counted for the same hands; and how far apart chance alone would put the two. */
/** Hands counted with many times the samples: what they were counted at, what they are worth (give or take `apart`), and how far off chance could put the difference. */
export interface Sure { n: number; counted: number[]; worth: number[]; apart: number[]; error: number[] }
/** `n`: how many hands, for each question. */
export interface Dealing { n: number[]; counted: number[]; played: number[]; error: number[] }

function again(runs: Runs, lines: readonly Line[], model: Model): Refereed {
  const out: Refereed = { lines: lines.length, through: 0, left: {}, lost: [] };
  for (const l of lines) {
    const r = new Referee(runs.setup.find, model, runs.setup.prepared).replay(l, 900);
    if (r.ok) out.through++;
    else if (r.why.startsWith('not replayed')) out.left[r.why.slice(14)] = (out.left[r.why.slice(14)] ?? 0) + 1;
    else out.lost.push(`${l.hand}: ${r.why}`);
  }
  return out;
}

/** A slot whose card does nothing early: other cards are tried in it. */
export function idleSlots(runs: Runs): [number, number] {
  const { study, all } = runs.setup;
  const idle = study.main.map((c, i) => ({ i, s: all.sheets.find((x) => x.name === c)! })).filter(({ s }) => ['blank', 'outlet'].includes(s.kind) && !s.protect && !s.blue && s.name !== study.star);
  const first = study.main.indexOf('Firestorm') >= 0 ? study.main.indexOf('Firestorm') : idle[0]!.i;
  return [first, idle.find(({ i, s }) => i !== first && s.types === 2)?.i ?? idle.find(({ i }) => i !== first)!.i];
}

export type Job = 'base' | 'long' | 'longer' | 'strength' | 'parts' | 'plans' | 'pods' | 'games' | 'referee' | 'odd' | 'pairs' | 'podsizes' | 'podcards' | 'threats' | 'swaps' | 'newtables' | 'checks' | 'slots' | 'dealt' | 'sure' | 'examples' | 'race';
export const JOBS: readonly Job[] = ['base', 'plans', 'strength', 'pods', 'long', 'parts', 'games', 'referee', 'odd', 'podcards', 'threats', 'swaps', 'newtables', 'longer', 'pairs', 'podsizes', 'checks', 'slots', 'dealt', 'sure', 'examples', 'race'];

export async function make(runs: Runs, job: Job, scale = 1, say: (text: string) => void = () => undefined): Promise<void> {
  const { study, pods } = runs.setup;
  const n = (x: number): number => Math.max(20, Math.round(x * scale));
  const [slot, second] = idleSlots(runs);
  const tables = pods.map((p, i): Objective => ({ id: p.name, label: '', goals: won(study), lastTurn: study.turns, layers: 0, table: i }));
  const others = study.main.filter((c) => c !== study.star && c !== study.main[slot]);
  const every = [...others, study.star, study.main[slot]!, ...(study.candidates ?? [])];
  switch (job) {
    case 'base': await sizes(runs, 'base', questions(study), study.main, n(4000)); return;
    case 'plans':
      // Other plans the list doesn't have, but could: with the card in the idle slot.
      for (const b of missing(study)) await sizes(runs, `plans/${b.label.replace(/[^A-Za-z]+/g, '-')}-`, [plain(study)[0]!, { id: b.label, label: b.label, goals: [b.label], lastTurn: study.turns, layers: 0 }], runs.at(slot, b.cards[0]!), n(1000));
      return;
    case 'strength': await runs.strength('strength', every, weighed(study), { count: n(500), slot }); return;
    case 'parts':
      await runs.make('parts', async () => { const r = await runs.solver(study.main, plain(study)).parts({ count: n(2000), draws: 1, creature: ANY_SEAT }); return { count: r.count, cards: [...r.cards], values: [...r.values].map((v) => Math.round(v * 1e4) / 1e4) }; });
      return;
    case 'games': for (const o of [0, 1]) await runs.make(`games-${o}`, async () => runs.solver(study.main, plain(study)).games({ count: n(4000), objective: o, creature: ANY_SEAT, first: 30000 })); if (study.slow) await runs.make('games-slow', async () => runs.solver(study.main, weighed(study)).games({ count: n(2000), objective: 3, creature: ANY_SEAT, first: 30000 })); return;
    case 'referee': {
      // The lines that got there, played again by the engine, each protection against an answer it is meant to beat.
      const { model } = runs.setup.config(study.main, plain(study));
      for (const o of [0, 1, ...(study.slow ? ['slow'] : [])]) await runs.make(`referee-${o}`, async () => again(runs, readLines(runs.read<string>(`games-${o}`)).filter((l) => l.value > 0).slice(0, n(1200)), model));
      // And longer games at every table, up to the first attempt: hands as they come, and hands with the slow plan.
      for (const [table, pod] of pods.entries()) await runs.make(`referee-long/${pod.name}`, async () => {
        const all: Refereed[] = [];
        for (const [from, only] of [['base7', () => true], ...(study.slow ? [['slow7', (v: number[]) => v[questions(study).findIndex((q) => q.id === 'keep')]! >= 0.5] as const] : [])] as const) {
          const k = runs.read<Known>(from), few = { ...k, cards: k.cards.slice(0, n(120)), values: k.values.slice(0, n(120)) };
          for (const { solver, model, mine, how } of sat(runs, table, few, { only })) all.push(again(runs, readLines(await solver.told(mine, how)), model()));
        }
        return { lines: all.reduce((x, r) => x + r.lines, 0), through: all.reduce((x, r) => x + r.through, 0), left: Object.assign({}, ...all.map((r) => r.left)) as Refereed['left'], lost: all.flatMap((r) => r.lost) };
      });
      return;
    }
    case 'odd': await make(runs, 'checks', scale, say); await runs.make('odd', () => oddLines(runs)); return;
    case 'long': await long(runs, n); return;
    case 'longer': {
      // The better lists in the longer game, on hands the list as it is was dealt too.
      for (const id of ['one', 'two']) {
        const { main } = runs.read<Swap>(`swaps/${id}`);
        await runs.hands(`long/${id}7`, weighed(study), { count: n(2000), size: 7, draws: 4, salt: 1, main });
        await playOn(runs, id, 0, runs.read<Known>(`long/${id}7`), { main });
        // (And lines of theirs, with the cards they bring in, played again by the engine.)
        await runs.make(`referee-list/${id}`, async () => again(runs, readLines(await runs.solver(main, plain(study)).games({ count: n(2500), objective: id === 'one' ? 1 : 2, creature: ANY_SEAT, first: 600000 })).filter((l) => l.value > 0).slice(0, n(400)), runs.setup.config(main, plain(study)).model));
      }
      return;
    }
    case 'pods': for (const seat of [0, 1, 2, 3]) await runs.hands(`pods7-${seat}`, tables, { count: n(2500), size: 7, seat, creature: CREATURE[seat]!, settings: LEVEL }); return;
    case 'podsizes': for (const seat of [0, 1, 2, 3]) for (const size of [6, 5, 4]) await runs.hands(`pods${size}-${seat}`, tables, { count: n(500), size, draws: 2, seat, creature: CREATURE[seat]!, settings: { ...LEVEL, picks: 6, onePart: true } }); return;
    case 'podcards': await runs.strength('podcards', runs.setup.all.protections, tables, { count: n(700), slot, seat: 1 }); return;
    case 'threats': await threats(runs, n(2000)); return;
    case 'slots': {
      // What a card is worth to the hands that don't hold it, as one to be drawn or looked for: the same hands with nothing in its place.
      const ask = { count: n(800), draws: 1, creature: ANY_SEAT, first: 400000 };
      let whole: Promise<Hands> | undefined;
      const seen = new Map<string, number>();
      for (const [i, card] of study.main.entries()) {
        if (card === study.star) continue;
        // (Cards that play the same are run once.)
        const as = seen.get(alike(runs.setup.all.sheets.find((s) => s.name === card)!));
        if (as !== undefined) { await runs.make(`slots/${i}`, () => Promise.resolve({ ...runs.read<Mean>(`slots/${as}`), card })); continue; }
        await runs.make(`slots/${i}`, async () => {
          const a = await (whole ??= runs.solver(study.main, weighed(study)).hands(ask)), b = await runs.solver(study.main.map((c, k) => (k === i ? BLANK : c)), weighed(study)).hands(ask);
          return { card, ...difference(a, b, (k) => !a.cards.subarray(k * 7, k * 7 + 7).includes(i)) };
        });
        seen.set(alike(runs.setup.all.sheets.find((s) => s.name === card)!), i);
      }
      return;
    }
    case 'pairs': {
      const s = await runs.strength('strength', every, weighed(study), { count: n(500), slot });
      const best = [...others].sort((a, b) => s[b]!.mean[1]! - s[a]!.mean[1]!);
      // One of each sort of card that plays the same (a fetch land stands for all of them).
      const model = runs.setup.all, seen = new Set<string>();
      const apart = best.filter((c) => { const x = model.sheets.find((y) => y.name === c)!; const key = x.kind === 'fetch' ? 'fetch' : x.kind === 'land' && !x.alt && x.n === 1 ? 'land' : c; return !seen.has(key) && Boolean(seen.add(key)); });
      await runs.pairs('pairs', apart.slice(0, 24), plain(study), { count: n(250), slots: [slot, second] });
      return;
    }
    case 'swaps': await swaps(runs, n(2500), say); return;
    case 'race': await race(runs, n, say); return;
    case 'newtables': for (const id of ['one', 'two']) await runs.hands(`swaps/${id}-tables`, tables, { count: n(2500), size: 7, seat: 1, creature: CREATURE[1]!, main: runs.read<Swap>(`swaps/${id}`).main, settings: LEVEL }); return;
    case 'dealt':
      // Hands dealt and played out, one card after the other, against what the same hands are counted at.
      await runs.make('dealt', async (): Promise<Dealing> => {
        // (Most of them for the question that hands are kept by.)
        const many = plain(study).map((_, o) => n(o === 1 ? 11000 : 3000)), ask = { creature: ANY_SEAT, first: 800000 }, counted = await runs.solver(study.main, plain(study), -1, LEVEL).hands({ ...ask, count: Math.max(...many), draws: 2 });
        const fine = runs.solver(study.main, plain(study), -1, FINE), k = counted.objectives, out: Dealing = { n: many, counted: [], played: [], error: [] };
        for (const [objective, count] of many.entries()) {
          const won = await fine.dealt({ ...ask, count, objective }), mean = (f: (i: number) => number): number => won.reduce((x, _, i) => x + f(i), 0) / count;
          const thought = (i: number): number => counted.values[i * k + objective]!, off = (i: number): number => won[i]! - thought(i);
          out.counted.push(mean(thought)); out.played.push(mean((i) => won[i]!)); out.error.push(Math.sqrt((mean((i) => off(i) ** 2) - mean(off) ** 2) / count));
        }
        return out;
      });
      return;
    case 'examples':
      // The hands an example of each sort is chosen from, over every first draw: what is said of one is what comes of it.
      await runs.make('examples', async (): Promise<Known> => {
        const asked = weighed(study), solver = runs.solver(study.main, asked, -1, LEVEL), cards = report(runs, 14).examples.map((e) => e.cards), values: number[][] = [];
        for (let i = 0; i < cards.length; i += 2) values.push(...(await Promise.all(cards.slice(i, i + 2).map((hand) => solver.value(hand)))));
        return { ids: asked.map((q) => q.id), cards, kept: [], values };
      });
      return;
    case 'sure':
      await runs.make('sure', async (): Promise<Sure> => {
        const ask = { count: n(1000), draws: 2, creature: ANY_SEAT, first: 810000 }, [quick, slow] = [await runs.solver(study.main, plain(study), -1, LEVEL).hands(ask), await runs.solver(study.main, plain(study), -1, SURE).hands(ask)];
        const k = quick.objectives, mean = (o: number, f: (i: number) => number): number => { let x = 0; for (let i = 0; i < ask.count; i++) x += f(i * k + o); return x / ask.count; }, each = <T>(f: (o: number) => T): T[] => Array.from({ length: k }, (_, o) => f(o));
        const off = (i: number): number => quick.values[i]! - slow.values[i]!;
        return { n: ask.count, counted: each((o) => mean(o, (i) => quick.values[i]!)), worth: each((o) => mean(o, (i) => slow.values[i]!)), apart: each((o) => mean(o, (i) => slow.apart[i]!)), error: each((o) => Math.sqrt((mean(o, (i) => off(i) ** 2) - mean(o, off) ** 2) / ask.count)) };
      });
      return;
    case 'checks':
      // (The same hands and the same draws as in the odds, so that only what is asked about differs.)
      await runs.hands('notricks7', plain(study), { count: n(3000), size: 7, draws: 8, salt: 1, settings: { ...LEVEL, tricks: false } });
      await runs.hands('jeska4', plain(study), { count: n(1500), size: 7, draws: 8, salt: 1, settings: { ...LEVEL, jeska: 4 } });
      await runs.hands('nocreature', plain(study), { count: n(1500), size: 7, draws: 8, salt: 1, creature: 0, settings: LEVEL });
      return;
  }
}

/**
 * The longer game: hands played on to turn six at tables of each pod (playOn in solver.c). What each comes to, turn by turn, if
 * nobody else has won by then; a hand that is likelier to have the slow plan than a win begins with that.
 */
export interface Long { /** Hand numbers as in the run they are of (base7 … base4, slow7). */ ids: number[]; by: number[][]; fed: number[]; drawn: number[][] }
/** How often a round goes by without anyone else winning, as far as the player reckons with it: some hurry, but not all. */
export const STILL = 0.75;
export const LAST = 6;
export interface Known { ids: string[]; cards: number[][]; kept: number[][]; values: number[][] }
async function long(runs: Runs, n: (x: number) => number): Promise<void> {
  const { study, pods } = runs.setup;
  const place = study.main.findIndex((c) => study.backups?.find((b) => b.label === study.slow)?.cards.includes(c));
  const some = (k: Known, from: number, to: number): Known => ({ ...k, cards: k.cards.slice(from, to), kept: k.kept.slice(from, to), values: k.values.slice(from, to) });
  const slow = questions(study).findIndex((q) => q.id === 'keep');
  // Hands with the slow plan's card, for enough that have it by turn two.
  if (slow >= 0) await runs.hands('slow7', questions(study), { count: n(1200), size: 7, draws: 4, salt: 1, force: place, settings: LEVEL });
  // Hands of the odds, more of them in the field; the same ones at the other tables, so that these are compared on them.
  for (const [table, pod] of pods.entries()) {
    for (const [size, count, less] of FOLLOWED) await playOn(runs, `${pod.name}-${size}`, table, some(runs.read<Known>(`base${size}`), 0, n(table ? less : count)));
    if (slow >= 0) await playOn(runs, `${pod.name}-slow`, table, runs.read<Known>('slow7'), { only: (v) => v[slow]! >= 0.5, times: 2 });
    // (And if nobody ever pays for it.)
    if (slow >= 0) await playOn(runs, `${pod.name}-free`, table, runs.read<Known>('slow7'), { only: (v) => v[slow]! >= 0.5, pay: false });
  }
  // The rest of them in the field: what one card brings takes many hands to see.
  for (const [size, count] of FOLLOWED) await playOn(runs, `field-more-${size}`, 0, some(runs.read<Known>(`base${size}`), n(count), Infinity), { first: n(count) });
}
/** Hands of each size that are played on: in the field, and at each other table. */
const FOLLOWED = [[7, 2500, 400], [6, 1000, 250], [5, 800, 200], [4, 600, 150]] as const;

interface Asked { only?: (v: number[]) => boolean; first?: number; main?: readonly string[]; times?: number; pay?: boolean }
/** Hands to be played on at tables of that pod, one library each (or `times`), the seats in turn: for each seat and way to begin, who plays them and how. `first`: the number of the first of them. */
function* sat(runs: Runs, table: number, hands: Known, q: Asked = {}): Generator<{ solver: NativeSolver; model: () => Model; mine: PlayedHand[]; how: PlayedAsked }> {
  const { study, pods } = runs.setup, { only = () => true, first = 0, main = study.main, times = 1, pay = true } = q;
  const slow = questions(study).filter((x) => x.id === 'keep'), [one, keep] = [hands.ids.indexOf('one'), hands.ids.indexOf('keep')];
  // (What is played for; and what a hand may begin with instead.)
  const objectives: Objective[] = [{ id: 'long', label: '', goals: won(study), lastTurn: LAST, layers: 0, table, still: STILL }, ...slow];
  for (const seat of [0, 1, 2, 3]) {
    const solver = runs.solver(main, objectives, seat, LONG, pods[table]!.name, pay);
    for (const begin of [0, 1]) {
      const mine = hands.cards.flatMap((seen, i) => {
        const v = hands.values[i]!;
        if (i % 4 !== seat || !only(v) || Number(keep >= 0 && v[keep]! > v[one]!) !== begin) return [];
        const kept = hands.kept[i] ?? seen;
        return [{ id: first + i, kept, under: seen.filter((c) => !kept.includes(c)) }];
      });
      if (mine.length) yield { solver, model: () => runs.setup.config(main, objectives, seat).model, mine, how: { objective: 0, begin, seat, creature: CREATURE[seat]!, times, last: LAST } };
    }
  }
}
function playOn(runs: Runs, name: string, table: number, hands: Known, q: Asked = {}): Promise<Long> {
  return runs.make(`long/${name}`, async () => {
    const out: PlayedOn[] = [];
    for (const { solver, mine, how } of sat(runs, table, hands, q)) out.push(...(await solver.on(mine, how)));
    // (By turn: how likely it comes off then if nobody else has won.)
    return { ids: out.map((h) => h.id), by: out.map((h) => h.by), fed: out.map((h) => h.fed), drawn: out.map((h) => h.drawn) };
  });
}

/** What stops the star most: for the answers met most often in the field, how often one is there, and what it would be worth if nobody had it. */
export interface Threat { card: string; met: number; cost: number; error: number }
async function threats(runs: Runs, count: number): Promise<void> {
  const { setup } = runs, { study } = setup, seat = 1, question: Objective[] = [{ id: 'field', label: '', goals: won(study), lastTurn: study.turns, layers: 0, table: 0 }];
  const ask = { count, draws: 2, seat, creature: CREATURE[seat]! };
  const played = (s: Setup): Promise<Hands> => new NativeSolver(s.config(study.main, question, seat).config, 1).hands(ask);
  const often = Object.entries(setup.seat(seat).facts.find((f) => f.pod === 'field')!.met).slice(0, 12);
  let there: Promise<Hands> | undefined;
  for (const [card, met] of often) await runs.make(`threats/${card.replace(/[^A-Za-z]+/g, '-')}`, async (): Promise<Threat> => {
    const d = difference(await played(setup.but({ without: card })), await (there ??= played(setup)));
    return { card, met, cost: d.mean[0]!, error: d.error[0]! };
  });
  // How much hangs on how often they leave mana open for an answer: never, and always.
  for (const hold of [0, 1]) await runs.make(`threats/hold-${hold}`, async () => difference(await played(setup.but({ hold })), await (there ??= played(setup))));
  await runs.make('threats', () => Promise.resolve(often.map(([card]) => runs.read<Threat>(`threats/${card.replace(/[^A-Za-z]+/g, '-')}`)).sort((a, b) => b.cost - a.cost)));
}

/**
 * Hands of every size, for the odds with mulligans. What is kept is decided by what a hand is worth, so each is worked out over
 * more draws than an average alone would need: judged on two, a hand is kept for the luck of those two. The draws are others
 * than in the runs against the tables (`salt`), which go by the same hands.
 */
async function sizes(runs: Runs, name: string, objectives: Objective[], main: readonly string[], count: number): Promise<void> {
  for (const [size, share, draws] of [[7, 1, 8], [6, 0.3, 8], [5, 0.25, 8], [4, 0.3, 4]] as const) await runs.hands(`${name}${size}`, objectives, { count: Math.max(20, Math.round(count * share)), size, draws, main, salt: 1, settings: LEVEL });
}

/**
 * Lines that turn on answering or bouncing one's own cards. For each card that does it: how many of the lines do (`share`), what
 * being allowed to is worth to a hand that has the card (`worth`: unopposed, through one answer), and a hand it is worth much to,
 * `with` it and `without`, over every draw, for the question `layers`; with a line.
 */
export interface Odd { kind: string; share: number; worth: number[]; hand: string[]; first: string; layers: number; with: number; without: number; moves: Line['moves'] }
async function oddLines(runs: Runs): Promise<Odd[]> {
  const { study } = runs.setup, { model } = runs.setup.config(study.main, plain(study));
  const diamond = (c: number): boolean => model.sheets[c]!.kind === 'led';
  const uses = (l: Line, c: number): boolean => l.moves.some((x) => (diamond(c) ? (x.op === 'cast' || x.op === 'claw') && x.c > 0 && x.c < 4 : (x.op === 'daze' || x.op === 'trick' || x.op === 'chain') && x.a === c));
  const lines = [0, 1].flatMap((o) => readLines(runs.read<string>(`games-${o}`))).filter((l) => l.value > 0);
  // The hands of the odds, counted with the tricks and without.
  const [there, gone] = ['base7', 'notricks7'].map((f) => runs.read<{ cards: number[][]; values: number[][] }>(f)) as [{ cards: number[][]; values: number[][] }, { cards: number[][]; values: number[][] }];
  const tricks = model.sheets.flatMap((s, c) => (s.trick || diamond(c) ? [c] : []));
  const out: Odd[] = [];
  for (const c of tricks) {
    const s = model.sheets[c]!, by = (i: number): number[] => [0, 1].map((o) => there.values[i]![o]! - gone.values[i]![o]!);
    const held = gone.cards.flatMap((h, i) => (h.includes(c) && !h.some((x) => x !== c && tricks.includes(x)) ? [i] : []));
    const worth = [0, 1].map((o) => held.reduce((n, i) => n + by(i)[o]!, 0) / held.length);
    // Where the two are furthest apart, till one has a line that shows it.
    let found: Odd | null = null;
    for (const i of [...held].sort((a, b) => Math.max(...by(b)) - Math.max(...by(a))).slice(0, 12)) for (const o of by(i)[0]! >= by(i)[1]! ? [0, 1] : [1, 0]) {
      if (found) break;
      const ask = { first: i, count: 1, draws: 0, creature: ANY_SEAT };
      const [a, b] = [await runs.solver(study.main, plain(study)).hands(ask), await runs.solver(study.main, plain(study), -1, { ...SETTINGS, tricks: false }).hands(ask)];
      if (a.values[o]! - b.values[o]! < 0.02) continue;
      const l = readLines(await runs.solver(study.main, plain(study)).games({ first: i, count: 80, objective: o, creature: ANY_SEAT, salt: 1 })).filter((x) => x.value > 0.99 && uses(x, c)).sort((x, y) => x.moves.length - y.moves.length)[0];
      if (l) found = { kind: diamond(c) ? `${s.name}, cracked while a tutor looks` : s.trick === TRICK.chain ? `${s.name} on your own rocks` : `${s.name} on your own spell`, share: lines.filter((x) => uses(x, c)).length / lines.length, worth, hand: l.order.slice(0, 7).map((x) => study.main[x]!), first: study.main[l.order[7]!]!, layers: o, with: a.values[o]!, without: b.values[o]!, moves: l.moves };
    }
    if (found) out.push(found);
  }
  return out.sort((a, b) => b.share - a.share);
}

/** A list found for one question, and how it does against the list as it is on the same hands. */
export interface Swap extends Mean { main: string[]; out: string[]; in: string[] }

/** The list with these cards for those. */
export function traded(main: readonly string[], out: readonly string[], into: readonly string[]): string[] {
  const at = new Map(out.map((c, i) => [c, into[i]!]));
  return main.map((c) => at.get(c) ?? c);
}

/**
 * Cards that play the same for these questions are a tie, and chance alone would settle it. A list keeps its own of them rather
 * than trade one for its like, and first what beats more of the answers met at the tables. What the list does stays the same.
 */
export function settled({ setup }: Runs, s: Swap): Swap {
  const { study, all } = setup, fixed = new Set([study.star, ...(study.keep ?? [])]);
  const like = (card: string): string => {
    const { name: _n, how: _h, from: _f, tags: _t, ...plays } = all.sheets.find((x) => x.name === card)!;
    return JSON.stringify([plays, plays.protect ? all.goals.map((g) => Boolean(g) && setup.covers(g!, card)) : []]);
  };
  const kinds = new Map<string, string[]>();
  for (const c of [...study.main, ...s.in]) if (!fixed.has(c)) (kinds.get(like(c)) ?? kinds.set(like(c), []).get(like(c))!).push(c);
  const into = new Map<string, string>();
  for (const cards of kinds.values()) {
    const kept = cards.filter((c) => s.main.includes(c)), own = (c: string): number => Number(study.main.includes(c));
    const first = [...cards].sort((a, b) => own(b) - own(a) || setup.beats(b) - setup.beats(a)).slice(0, kept.length);
    const back = first.filter((c) => !kept.includes(c));
    kept.filter((c) => !first.includes(c)).forEach((c, i) => into.set(c, back[i]!));
  }
  const main = s.main.map((c) => into.get(c) ?? c);
  return { ...s, main, out: study.main.filter((c) => !main.includes(c)), in: main.filter((c) => !study.main.includes(c)) };
}

/**
 * The best package for one layer and for two: the slots that do least for it given to the cards that would do most, more and
 * more of them, each package counted whole. Then a second look: cards are weighed again in the list that came out best, and
 * what no longer pulls its weight goes back.
 */
export async function swaps(runs: Runs, hands: number, say: (text: string) => void): Promise<void> {
  const { study } = runs.setup, size = study.main.length;
  const [slot, second] = idleSlots(runs);
  const strength = await runs.strength('strength', [...study.main.filter((c) => c !== study.star && c !== study.main[slot]), study.star, study.main[slot]!, ...(study.candidates ?? [])], weighed(study), { count: 500, slot });
  const fixed = new Set([study.star, ...(study.keep ?? [])]), never = new Set(study.not ?? []);
  let asItIs: Promise<Hands> | undefined;
  const count = (name: string, main: string[]): Promise<Swap> => runs.make(`swaps/${name}`, async () => {
    const ask = { count: hands, draws: 2, creature: ANY_SEAT, first: 100000 };
    const [a, b] = [await (asItIs ??= runs.solver(study.main, plain(study), -1, LEVEL).hands(ask)), await runs.solver(main, plain(study), -1, LEVEL).hands(ask)];
    return { main, out: study.main.filter((c) => !main.includes(c)), in: main.filter((c) => !study.main.includes(c)), ...difference(b, a) };
  });
  const known: Swap[] = [];
  for (const [o, id] of [[1, 'one'], [2, 'two']] as const) {
    const value = (c: string): number => slotValue(strength[c]!, size)[o]!;
    const cuts = study.main.filter((c) => !fixed.has(c)).sort((a, b) => value(a) - value(b));
    const adds = (study.candidates ?? []).filter((c) => !never.has(c)).sort((a, b) => value(b) - value(a));
    // (What did well for the question before may do better here than what looks good for this one card by card.)
    let best = known.reduce<Swap | null>((x, y) => (!x || y.mean[o]! > x.mean[o]! ? y : x), null);
    for (const k of [4, 8, 12, 16, 20]) {
      if (!adds[k - 1] || value(adds[k - 1]!) <= value(cuts[k - 1]!)) break;
      const r = await count(`${id}-${k}`, traded(study.main, cuts.slice(0, k), adds.slice(0, k)));
      known.push(r);
      say(`${id}, ${k} swaps: ${r.mean.map((m) => (100 * m).toFixed(1)).join(' / ')} (±${(100 * r.error[o]!).toFixed(1)})`);
      if (!best || r.mean[o]! > best.mean[o]!) best = r;
      else if (r.mean[o]! < best.mean[o]! - 2 * r.error[o]!) break;
    }
    if (!best) continue;
    // A second look, in the list that came out best: what came in, what is next in line on either side, weighed again there.
    for (let look = 0; look < 2; look++) {
      const now: Swap = best;
      const next = adds.filter((c) => !now.main.includes(c)).slice(0, 10), gone = now.out.filter((c) => !next.includes(c)).slice(-6), weak = cuts.filter((c) => now.main.includes(c)).slice(0, 10);
      const again = await runs.strength(`swaps/${id}-weigh-${look}`, [...now.in, ...weak, ...gone, ...next], plain(study), { count: Math.round(hands / 6), slot: second, main: now.main, first: 200000 });
      const worth = (c: string): number => slotValue(again[c]!, size)[o]!;
      const inside = [...now.in, ...weak].sort((a, b) => worth(a) - worth(b)), outside = [...gone, ...next].sort((a, b) => worth(b) - worth(a));
      let k = 0;
      while (k < 4 && worth(outside[k]!) > worth(inside[k]!) + 0.0005) k++;
      if (!k) break;
      const r = await count(`${id}-look-${look}`, traded(now.main, inside.slice(0, k), outside.slice(0, k)));
      known.push(r);
      say(`${id}, look ${look + 1}: ${outside.slice(0, k).join(', ')} for ${inside.slice(0, k).join(', ')}: ${r.mean.map((m) => (100 * m).toFixed(1)).join(' / ')}`);
      if (r.mean[o]! <= now.mean[o]!) break;
      best = r;
    }
    const found = settled(runs, best);
    await runs.make(`swaps/${id}`, () => Promise.resolve(found));
    await sizes(runs, `swaps/${id}-size`, plain(study), found.main, Math.round(hands * 0.75));
  }
}

/** For a look at the pods from outside: which lists each is made of. */
export const listsOf = (from: Field[][]): string[] => [...new Set(from.flat().map((d) => d.name))];
