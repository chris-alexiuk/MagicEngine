import { manaAbilities, type Action, type GameState, type PlayerId } from '@mtg/engine';
import { asYou, decide, lineFor, plainAnswers, LoopWatch, Match, narrate, STEP_NAME, type Question, type Reply } from '@mtg/host';
import type { CardDef } from '@mtg/schema';
import type { Cards } from './cards.js';
import { seatWith, type SimDeck } from './decks.js';
import { dice, type Dice } from './dice.js';

/**
 * The fastest a deck can win from a given shuffle, with nobody stopping it: a line found by search, played out by the
 * engine action by action, so a line that is found works.
 *
 * The search is nested rollout policy adaptation (Rosin, 2011). It plays the hand many times, choosing at random by
 * weights, and after each batch shifts the weights towards the choices of the best game so far. It may be told which cards
 * win together (`combos`, decks/combos.json), so that a tutor has something to look for and a game that gets its pieces
 * counts as further along; how to get there, and what else there is, it finds by itself. What it learns of a deck can be
 * carried from one hand to the next (`weights`).
 *
 * It plays the same shuffle over and over, so in effect it knows the order of the library. What comes out is a ceiling —
 * the best that was there to be found — not what a player who can't see the next card would do; and only as good as the
 * search had time for, so a win on turn 3 means "no later than turn 3".
 */

export interface LineOptions {
  cards: Cards;
  /**
   * Players who do nothing, at 40 life each, with the same deck (2 by default: with one, whoever goes first skips a draw,
   * CR 103.8a).
   */
  foes?: number;
  /** Turns of the deck's own the search looks at. */
  turns?: number;
  /** Milliseconds to search for. */
  time?: number;
  /** Sets of cards that win together. Those the deck has are looked for. */
  combos?: readonly (readonly string[])[];
  /** What was learned from other hands. */
  weights?: Map<string, number>;
}

export interface Line {
  /** The deck's own turn it won on, or null. */
  turn: number | null;
  score: number;
  /** How many games were played to find it, and how many actions in all of them. */
  games: number;
  actions: number;
  /** What was done, in words, turn by turn. */
  text: string[];
  /** The whole game, to be played again (Match.replay). */
  log: Action[];
  weights: Map<string, number>;
}

const HERO = 'you';

/** A choice made in a game: what there was, and which it was. */
interface Choice {
  codes: string[];
  at: number;
}
interface Game {
  score: number;
  turn: number | null;
  choices: Choice[];
  log: Action[];
}

/** What a choice starts out weighing, before anything is learned: the plainest ideas about playing a hand out. */
function startWeight(code: string, pieces: ReadonlySet<string>): number {
  if (/^(?:search|choose_objects|as_enters)\|/.test(code) && pieces.has(code.slice(code.indexOf('|') + 1))) return 2;
  if (code === 'act|pass, stack') return 1.5;
  if (code.startsWith('act|pass')) return -1;
  if (/^act\|.*: Play /.test(code)) return 3;
  // Mana is made as it is needed; by itself only where something is up.
  if (/^act\|.*: (?:Add|\{T\}.*Add) /.test(code)) return -2.5;
  if (/^act\|.*: Cast/.test(code)) return 1;
  if (code.endsWith('|enough')) return -1;
  if (code === 'may|Yes' || code === 'pay|Pay' || code === 'cast_free|Cast it') return 1;
  return 0;
}

/** What an option is, whichever object it is about and whatever state that is in: what weights are kept for. */
const codeOf = (q: Question, option: string, stack = false): string => (q.kind === 'act' && option.startsWith('Pass') ? (stack ? 'act|pass, stack' : 'act|pass') : `${q.kind}|${option.replace(/ ?\[[a-z]?\w*\]/g, '').replace(/ \((?:[^()]*)\)/g, '')}`);

export function findLine(deck: SimDeck, seed: string, opts: LineOptions): Line {
  const defs: Record<string, CardDef> = { ...opts.cards.dungeons };
  const foes = opts.foes ?? 2;
  const turns = opts.turns ?? 5;
  const seats = [{ ...seatWith(HERO, 'You', deck, opts.cards, defs), passes: 'between_mains' as const }, ...Array.from({ length: foes }, (_, i) => ({ ...seatWith(`foe${i + 1}`, `Foe ${i + 1}`, deck, opts.cards, defs), passes: 'always' as const }))];
  const root = new Match({ seats, seed, firstPlayer: HERO }, { cards: defs, fast: true, turnLimit: 2500 });
  // The seven cards dealt are kept: another hand is another seed.
  settleOthers(root, true);
  const own = new Set([...deck.commanders, ...Object.keys(deck.main)]);
  const aims = (opts.combos ?? []).filter((c) => c.every((n) => own.has(n)));
  const pieces = new Set(aims.flat());
  const rnd = dice(`line ${seed}`);
  const time = opts.time ?? 30_000;
  const weights = new Map(opts.weights ?? []);
  let games = 0;
  let actions = 0;
  let best: Game | null = null;
  let bestAt = 0;
  // First whether it can win on its first turn, then by its second … : a short game is played in no time, and what is learned
  // of the first turns is where the next look starts from.
  let horizon = 1;
  let until = 0;
  const enough = (): boolean => performance.now() > until || (best !== null && best.turn !== null);

  const level = (n: number, start: Map<string, number>): Game => {
    if (n === 0) {
      games++;
      const g = playOut(root, start, rnd, horizon, foes, aims, pieces);
      actions += g.log.length;
      if (!best || g.turn !== null || horizon > bestAt) {
        best = g;
        bestAt = horizon;
      } else if (g.score > best.score) best = g;
      return g;
    }
    const w = new Map(start);
    let top: Game | null = null;
    for (let i = 0; i < 24; i++) {
      const g = level(n - 1, w);
      if (!top || g.score >= top.score) top = g;
      adapt(w, top, pieces);
      if (enough()) break;
    }
    if (n === 2) for (const [k, v] of w) weights.set(k, v);
    return top!;
  };
  const share = Array.from({ length: turns }, (_, i) => i + 1).reduce((a, b) => a + b, 0);
  for (; horizon <= turns; horizon++) {
    until = performance.now() + (time * horizon) / share;
    while (!enough()) level(2, new Map([...(opts.weights ?? []), ...weights]));
    if ((best as Game | null)?.turn) break;
  }
  const found = best as Game | null;
  return { turn: found?.turn ?? null, score: found?.score ?? 0, games, actions, text: found ? tell(root, found.log) : [], log: found?.log ?? [], weights };
}

/** The weights moved towards what this game chose, away from what else there was. */
function adapt(w: Map<string, number>, g: Game, pieces: ReadonlySet<string>): void {
  const from = new Map<string, number>();
  const old = (c: string): number => from.get(c)!;
  for (const { codes } of g.choices) for (const c of codes) if (!from.has(c)) from.set(c, w.get(c) ?? startWeight(c, pieces));
  for (const { codes, at } of g.choices) {
    const total = codes.reduce((n, c) => n + Math.exp(old(c)), 0);
    w.set(codes[at]!, (w.get(codes[at]!) ?? old(codes[at]!)) + 1);
    for (const c of codes) w.set(c, (w.get(c) ?? old(c)) - Math.exp(old(c)) / total);
  }
}

/** Everyone but the hero does nothing until the hero has something to decide. False: the game is over. */
function settleOthers(m: Match, keep = false): boolean {
  while (!m.over) {
    const seat = m.decider;
    const p = m.acting;
    if (!seat || !p) return false;
    const pending = m.state.pending;
    if (p === HERO && !(keep && pending?.kind === 'mulligan')) return true;
    if (!pending ? !m.act(seat, { type: 'pass', player: p }).ok : !plainAnswers(m.state, pending).some((answer) => m.act(seat, { type: 'choose', player: pending.player, answer }).ok)) return false;
  }
  return false;
}

function playOut(root: Match, w: ReadonlyMap<string, number>, rnd: Dice, turns: number, foes: number, aims: readonly (readonly string[])[], pieces: ReadonlySet<string>): Game {
  const m = root.fork();
  const choices: Choice[] = [];
  const loops = new LoopWatch(24);
  const choose = (codes: string[]): number => {
    const e = codes.map((c) => Math.exp(w.get(c) ?? startWeight(c, pieces)));
    let r = rnd() * e.reduce((a, b) => a + b, 0);
    let at = 0;
    while (at < e.length - 1 && (r -= e[at]!) > 0) at++;
    if (codes.length > 1) choices.push({ codes, at });
    return at;
  };
  const answer = (q: Question): Reply => {
    // As much as can be paid for: a smaller X is another game's business.
    if (q.number) return [q.kind === 'x' ? (rnd() < 0.7 ? q.max : q.min + Math.floor(rnd() * (q.max - q.min + 1))) : q.min];
    if (q.min === 1 && q.max === 1) return [choose(q.options.map((o) => codeOf(q, o, m.state.stack.length > 0)))];
    const left = q.options.map((_, i) => i);
    const picks: number[] = [];
    while (left.length && picks.length < q.max) {
      const codes = left.map((i) => codeOf(q, q.options[i]!));
      const stop = picks.length >= q.min;
      const at = choose(stop ? [...codes, `${q.kind}|enough`] : codes);
      if (at === codes.length) break;
      picks.push(left[at]!);
      if (!q.repeat) left.splice(at, 1);
    }
    return picks;
  };
  let refused = 0;
  while (settleOthers(m) && refused < 25) {
    const g = m.state;
    if (g.turn > 1 + (turns - 1) * (foes + 1) + foes) break;
    let action: Action;
    // On others' turns, and between its main phases with nothing going on, it waits.
    if (!g.pending && (g.active !== HERO || (!g.stack.length && g.step !== 'main1' && g.step !== 'main2'))) action = { type: 'pass', player: HERO };
    else {
      const asking = decide(g, HERO, g.pending ? [] : m.legal(HERO), true);
      let next = asking.next();
      let again = 0;
      while (!next.done) {
        const q = next.value;
        const k = q.kind === 'act' ? loops.repeats(HERO) : 0;
        const reply = answer(k ? { ...q, options: [...q.options, 'that again, many times'] } : q);
        if (k && reply[0] === q.options.length) {
          again = k;
          break;
        }
        next = asking.next(reply);
      }
      if (again) {
        loops.run(m, HERO, 60);
        loops.note(m.state, { type: 'pass', player: HERO });
        continue;
      }
      action = next.value as Action;
    }
    loops.note(g, action);
    if (!m.act(HERO, action).ok) refused++;
  }
  const won = m.result?.winner === HERO;
  const turn = Math.ceil(m.state.turn / (foes + 1));
  return { score: won ? 10_000 - 100 * turn - m.log.length / 100 : progress(m.state, aims), turn: won ? turn : null, choices, log: m.log.slice(root.log.length) };
}

/** How far along a game without a win got: damage done, mana and cards in reach. Always less than any win. */
function progress(g: GameState, aims: readonly (readonly string[])[]): number {
  if (g.players[HERO]!.lost) return -50;
  const foes = g.order.filter((p) => p !== HERO);
  const hurt = foes.reduce((n, p) => n + (g.players[p]!.lost ? 60 : 40 - Math.min(40, g.players[p]!.life)), 0);
  // What it could make mana with next, and the cards it got to see: what a combo is put together from.
  const mana = g.zones.battlefield.filter((id) => g.objects[id]!.controller === HERO && manaAbilities(g, g.objects[id]!).length).length;
  const board = g.zones.battlefield.filter((id) => g.objects[id]!.controller === HERO).length;
  const seen = 100 - g.zones.library[HERO]!.length - g.zones.command.length;
  // The combo it is nearest to: its pieces in hand, in play or in the graveyard.
  const reach = new Set([...g.zones.hand[HERO]!, ...g.zones.battlefield, ...g.zones.graveyard[HERO]!, ...g.zones.command].filter((id) => g.objects[id]!.owner === HERO).map((id) => g.cards[g.objects[id]!.card]!.name));
  const near = Math.max(0, ...aims.map((c) => c.filter((n) => reach.has(n)).length / c.length));
  return near * 60 + hurt * 5 + mana * 3 + board + g.zones.hand[HERO]!.length + seen;
}

/** A game in words, turn by turn: what the hero did and what came of it. */
function tell(root: Match, log: readonly Action[]): string[] {
  const m = root.fork({ fast: false });
  const out: string[] = [];
  let at = '';
  let n = 0;
  const hand = m.state.zones.hand[HERO]!.map((id) => m.state.cards[m.state.objects[id]!.card]!.name);
  out.push(`Opening hand: ${hand.join(', ')}.`);
  let same = { text: '', times: 0 };
  // Forty cards exiled one by one are one thing that happened.
  let row = { what: '', names: [] as string[] };
  const say = (text: string): void => {
    const m = /^(  )(.+?) (is (?:exiled|put into its owner’s (?:graveyard|hand)) from .+)\.$/.exec(text);
    if (m && row.what === m[3]) {
      row.names.push(m[2]!);
      const k = row.names.length;
      out[out.length - 1] = `  ${k} cards: ${row.names.slice(0, 8).join(', ')}${k > 8 ? '…' : ''} (each ${m[3]}).`;
      return;
    }
    row = m ? { what: m[3]!, names: [m[2]!] } : { what: '', names: [] };
    if (text === same.text) {
      same.times++;
      out[out.length - 1] = `${text} (×${same.times})`;
      return;
    }
    same = { text, times: 1 };
    out.push(text);
  };
  for (const a of log) {
    const before = m.state;
    const r = m.redo(a);
    if (!r.ok) throw new Error(`the line doesn’t replay: ${r.error}`);
    if (before.active !== HERO && a.player !== HERO) continue;
    for (const l of narrate(before, m.state, r.events, () => n++)) {
      if (!lineFor(l, HERO as PlayerId) || l.kind === 'turn') continue;
      const now = `Turn ${Math.ceil(m.state.turn / m.state.order.length)}, ${STEP_NAME[m.state.step]}`;
      if (now !== at && before.active === HERO) {
        at = now;
        same = { text: '', times: 0 };
        out.push(`— ${now}`);
      }
      say(`  ${asYou(l.text)}`);
    }
  }
  return out;
}
