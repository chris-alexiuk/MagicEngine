import type { Action, GameState, PlayerId } from '@mtg/engine';
import { asYou, lineFor, Match, narrate, plainAnswers, STEP_NAME } from '@mtg/host';
import type { CardDef } from '@mtg/schema';
import type { Cards } from './cards.js';
import { seatWith, type SimDeck } from './decks.js';
import { dice } from './dice.js';
import { HERO, PLAIN_TASTE, roundOf, solve, type Solved, type Taste } from './solve.js';

/**
 * The fastest a deck can win from a given shuffle, with nobody stopping it: a line found by search (solve.ts), played out by
 * the engine action by action, so a line that is found works.
 *
 * It plays the same shuffle over and over, so in effect it knows the order of the library. What comes out is a ceiling —
 * the best that was there to be found — not what a player who can't see the next card would do; and only as good as the
 * search had time for, so a win on turn 3 means "no later than turn 3".
 */

export interface LineOptions {
  cards: Cards;
  /**
   * Players who do nothing, at 40 life each, with the same deck: three, as at a table of four. (With one, whoever goes first
   * skips a draw, CR 103.8a.)
   */
  foes?: number;
  /** Turns of the deck's own the search looks at. */
  turns?: number;
  /** Milliseconds to search for. */
  time?: number;
  /** Sets of cards that win together. Those the deck has are looked for. */
  combos?: readonly (readonly string[])[];
  /** Stop at the first win found, not looking for a faster one. */
  any?: boolean;
  /** Cards to have in the opening hand, by name, in place of as many of those dealt. */
  hand?: readonly string[];
  /** Positions kept at each step to begin with (8); more as time goes on. */
  width?: number;
}

export interface Line {
  /** The deck's own turn it won on, or null. */
  turn: number | null;
  /** How many positions were looked at. */
  positions: number;
  /** What was done, in words, turn by turn. */
  text: string[];
  /** The whole game, to be played again (Match.replay). */
  log: Action[];
}

export function findLine(deck: SimDeck, seed: string, opts: LineOptions): Line {
  const defs: Record<string, CardDef> = { ...opts.cards.dungeons };
  const foes = opts.foes ?? 3;
  const seats = [{ ...seatWith(HERO, 'You', deck, opts.cards, defs), passes: 'between_mains' as const }, ...Array.from({ length: foes }, (_, i) => ({ ...seatWith(`foe${i + 1}`, `Foe ${i + 1}`, deck, opts.cards, defs), passes: 'always' as const }))];
  const root = new Match({ seats, seed, firstPlayer: HERO }, { cards: defs, turnLimit: 0 });
  // The seven cards dealt are kept: another hand is another seed.
  settleOthers(root, true);
  if (opts.hand?.length) dealInstead(root.state, opts.hand);
  const until = performance.now() + (opts.time ?? 30_000);
  const own = new Set([...deck.commanders, ...Object.keys(deck.main)]);
  const combos = (opts.combos ?? []).filter((c) => c.every((n) => own.has(n)));
  const turnOf = (log: readonly Action[]): number => {
    const m = root.fork();
    for (const a of log) if (!m.redo(a).ok) throw new Error('a line that was found doesn’t replay');
    return roundOf(m.state);
  };
  // Look after look, each with another taste for what is promising, and wider as time goes on; once there is a win, only for a
  // faster one.
  const rnd = dice(`line ${seed}`);
  const other = (): Taste => Object.fromEntries(Object.keys(PLAIN_TASTE).map((k) => [k, 2 ** (2.4 * rnd() - 1.2)])) as unknown as Taste;
  let taste = PLAIN_TASTE;
  let turns = opts.turns ?? 5;
  let positions = 0;
  let best: Solved | null = null;
  let turn: number | null = null;
  const first = opts.width ?? 8;
  for (let look = 0; turns >= 1 && performance.now() < until; look++) {
    const found = solve(root.state, { turns, width: Math.round(first * 2 ** (look / 4)), until, combos, taste });
    taste = other();
    positions += found.positions;
    if (found.won) {
      best = found;
      turn = turnOf(found.log);
      turns = opts.any ? 0 : turn - 1;
    } else if (!best) best = found;
  }
  return { turn, positions, text: best ? tell(root, best.log) : [], log: best?.log ?? [] };
}

/** These cards in the hero's hand, each in place of one dealt, which goes where it was in the library. */
function dealInstead(g: GameState, names: readonly string[]): void {
  const hand = g.zones.hand[HERO]!;
  const library = g.zones.library[HERO]!;
  const nameOf = (id: string): string => g.cards[g.objects[id]!.card]!.name;
  const kept = new Set<string>();
  for (const name of names) {
    const is = (id: string): boolean => !kept.has(id) && (nameOf(id) === name || nameOf(id).startsWith(`${name} //`));
    let id = hand.find(is);
    if (!id) {
      const at = library.findIndex(is);
      if (at < 0) throw new Error(`no ${name} in this library`);
      const out = hand.findIndex((x) => !kept.has(x));
      if (out < 0) throw new Error('That is more cards than there are in a hand.');
      id = library[at]!;
      library[at] = hand[out]!;
      hand[out] = id;
      g.objects[library[at]!]!.zone = 'library';
      g.objects[id]!.zone = 'hand';
    }
    kept.add(id);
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
      const more = (m.state.players[HERO]!.turnsBegun ?? 0) - roundOf(m.state);
      const now = `Turn ${roundOf(m.state)}, ${more > 0 && m.state.active === HERO ? `extra turn ${more}, ` : ''}${STEP_NAME[m.state.step]}`;
      if (now !== at && before.active === HERO) {
        at = now;
        same = { text: '', times: 0 };
        out.push(`— ${now}`);
      }
      say(`  ${asYou(l.text)}`);
    }
  }
  return folded(out);
}

/** What is done over and over is told once. */
function folded(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; ) {
    let best = { k: 0, times: 1 };
    for (let k = 1; k <= 30 && i + 2 * k <= lines.length; k++) {
      let times = 1;
      while (i + (times + 1) * k <= lines.length && lines.slice(i, i + k).every((l, j) => l === lines[i + times * k + j])) times++;
      if (times > 2 && times * k > best.k * best.times) best = { k, times };
    }
    if (!best.k) {
      out.push(lines[i++]!);
      continue;
    }
    out.push(`  (These ${best.k > 1 ? `${best.k} steps ` : ''}${best.times} times:)`, ...lines.slice(i, i + best.k).map((l) => `  ${l}`));
    i += best.k * best.times;
  }
  return out;
}
