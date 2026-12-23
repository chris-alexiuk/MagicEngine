import type { Action, ChoiceAnswer, GameEvent, GameState, PlayerId, SeenAction } from '@mtg/engine';
import { dummyAnswer } from './dummy.js';
import { Match, type MatchOptions, type MatchSetup } from './match.js';
import { DEFAULT_STOPS, passUntilDone, shouldAutoPass, type PassUntil, type Stops } from './stops.js';

/**
 * A match with people at it: whose priority is passed for them follows from the stops each has set (stops.ts), a seat may
 * be left to the practice dummy, and what happened is told to each as it saw it.
 */

/** One action as one seat saw it. */
export interface SeenStep {
  action: SeenAction;
  events: GameEvent[];
}

/** An action taken, and what it did — for whoever holds the table. */
export interface TableStep {
  action: Action;
  events: GameEvent[];
}

export type TableActed = { ok: true; steps: number } | { ok: false; error: string; crash?: true };

/** Events that show nothing on the table: a step with only these can wait for the next one. */
const QUIET: ReadonlySet<GameEvent['type']> = new Set<GameEvent['type']>(['passed', 'priority', 'step']);
export const isQuiet = (events: readonly GameEvent[]): boolean => events.every((e) => QUIET.has(e.type));

export class Table {
  readonly match: Match;
  private readonly stops = new Map<PlayerId, Stops>();
  private readonly until = new Map<PlayerId, PassUntil>();
  /** Seats the dummy answers for: nobody is there. */
  readonly absent = new Set<PlayerId>();

  constructor(setup: MatchSetup, opts: MatchOptions, log?: readonly Action[] | Match) {
    this.match = log instanceof Match ? log : log ? Match.replay(setup, opts, log) : new Match(setup, opts);
  }

  /** A table taken up again from the state it was in after these actions. */
  static resume(setup: MatchSetup, opts: MatchOptions, state: GameState, log: readonly Action[]): Table {
    return new Table(setup, opts, new Match(setup, opts, { state, log: [...log], opening: [], calledOff: null, turnStart: { turn: state.turn, at: log.length } }));
  }

  setStops(seat: PlayerId, stops: Stops): void {
    this.stops.set(seat, stops);
  }

  setUntil(seat: PlayerId, until: PassUntil): void {
    this.until.set(seat, until && { ...until, player: seat });
  }

  /**
   * Takes a seat's action, and then everything that follows without anyone being asked. `each` is told of every action as
   * it is taken, while the match still stands as it left it. `holding`: they keep priority after this one.
   */
  act(seat: PlayerId, action: Action, each: (step: TableStep) => void, holding = false): TableActed {
    const r = this.match.act(seat, action);
    if (!r.ok) return r;
    each({ action, events: r.events });
    return { ok: true, steps: 1 + this.advance(each, holding ? seat : null) };
  }

  /** Passes and answers for seats that aren't to be asked, until someone is. */
  advance(each: (step: TableStep) => void, holding: PlayerId | null = null): number {
    let n = 0;
    for (; n < 2000; n++) {
      const m = this.match;
      const seat = m.decider;
      const p = m.acting;
      if (!seat || !p) break;
      const g = m.state;
      const absent = this.absent.has(seat);
      const until = this.until.get(seat) ?? null;
      let action: Action | null = null;
      if (g.pending) {
        if (absent) {
          const a = dummyAnswer(g);
          if (a) action = { type: 'choose', player: a.player, answer: a.answer };
        } else if (g.pending.kind === 'declare_attackers' && until && !passUntilDone(g, until)) {
          // "End turn" from before combat: no attack — unless something has to, and then the seat is asked after all.
          action = { type: 'choose', player: p, answer: { kind: 'declare_attackers', attacks: [] } };
        }
      } else {
        const own = this.stops.get(seat) ?? DEFAULT_STOPS;
        const stops = holding === seat && !own.hold ? { ...own, hold: true } : own;
        // (What a seat has said about passing holds for a player it controls too.)
        if (shouldAutoPass(g, p, stops, until && until.turn === g.turn ? { ...until, player: p } : null, absent)) action = { type: 'pass', player: p };
      }
      if (!action) break;
      const r = m.act(seat, action);
      if (!r.ok) break;
      each({ action, events: r.events });
    }
    return n;
  }

  /** What is done for a seat that let its time run out: a pass, or the plainest answer. */
  timeOut(seat: PlayerId, each: (step: TableStep) => void): TableActed {
    const g = this.match.state;
    if (this.match.decider !== seat) return { ok: false, error: 'It isn’t their decision.' };
    const plain: { player: PlayerId; answer: ChoiceAnswer } | null = g.pending ? dummyAnswer(g) : null;
    if (g.pending && !plain) return { ok: false, error: 'There is no plain answer to that.' };
    return this.act(seat, plain ? { type: 'choose', player: plain.player, answer: plain.answer } : { type: 'pass', player: this.match.acting! }, each);
  }
}
