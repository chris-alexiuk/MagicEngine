import { searchLine, type Action, type GameState } from '@mtg/engine';
import { asYou, lineFor, Match, narrate, STEP_NAME } from '@mtg/host';
import type { CardDef } from '@mtg/schema';
import type { Cards } from './cards.js';
import { seatWith, type SimDeck } from './decks.js';

/**
 * The fastest a deck can win from a given shuffle, with nobody stopping it: a line found by search (crates/engine/src/solve.rs),
 * played out by the engine action by action, so a line that is found works.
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
  /** The most positions to look at. */
  limit?: number;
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
  /** The actions, from the first turn on. */
  log: Action[];
}

/** Whose line is looked for. */
const HERO = 'you';

export function findLine(deck: SimDeck, seed: string, opts: LineOptions): Line {
  const defs: Record<string, CardDef> = { ...opts.cards.dungeons };
  const foes = opts.foes ?? 3;
  const seats = [{ ...seatWith(HERO, 'You', deck, opts.cards, defs), passes: 'between_mains' as const }, ...Array.from({ length: foes }, (_, i) => ({ ...seatWith(`foe${i + 1}`, `Foe ${i + 1}`, deck, opts.cards, defs), passes: 'always' as const }))];
  const { state, turn, positions, log } = searchLine(
    { players: seats, cards: defs, format: 'commander', seed, firstPlayer: HERO },
    { turns: opts.turns ?? 5, time: opts.time ?? 30_000, combos: opts.combos ?? [], width: opts.width ?? 8, ...(opts.limit ? { limit: opts.limit } : {}), ...(opts.any ? { any: true } : {}), ...(opts.hand?.length ? { hand: opts.hand } : {}) },
  );
  const root = new Match({ seats, seed, firstPlayer: HERO }, { cards: defs, turnLimit: 0 }, { state, log: [], opening: [], calledOff: null, turnStart: { turn: state.turn, at: 0 } });
  return { turn, positions, text: tell(root, log), log };
}

/** Which of the hero's turns it is, or the last there was: a turn more, right after another, is part of the same one. */
function roundOf(g: GameState): number {
  const others = Math.max(0, ...g.order.map((p) => (p === HERO ? 0 : (g.players[p]!.turnsBegun ?? 0))));
  return g.active === HERO ? others + 1 : others;
}

/** A game in words, turn by turn: what the hero did and what came of it. */
function tell(root: Match, log: readonly Action[]): string[] {
  const m = root.fork();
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
      if (!lineFor(l, HERO) || l.kind === 'turn') continue;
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
