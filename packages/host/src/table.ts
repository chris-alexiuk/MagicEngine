import type { Action, ChoiceAnswer, GameEvent, GameState, PlayerId, SeenAction } from '@mtg/engine';
import { dummyAnswer } from './dummy.js';
import { LoopRun, LoopWatch, MOST_ROUNDS, type Loop, type LoopDone, type ShownLoop } from './loops.js';
import { Match, type Acted, type MatchOptions, type MatchSetup } from './match.js';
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

/** An action taken, and what it did — for whoever holds the table. A loop gone round is one of these, with all it took. */
export interface TableStep {
  action: Action;
  events: GameEvent[];
  loop?: { done: LoopDone; actions: readonly Action[] };
}

/**
 * What whoever decides now has gone round and could go round again; or, with `times`, what they propose to do (CR 732.2a):
 * those who are `waiting` have to let it happen, or stop it where they do something else (CR 732.2b).
 */
export interface TableLoop extends ShownLoop {
  times?: number;
  waiting?: PlayerId[];
}
/** How long going round a loop may keep everyone else in the same process waiting. */
const RUN_MS = 2500;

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
  private readonly loops = new LoopWatch(120);
  /** What was found the last time somebody looked, and where the game stood. */
  private found: { at: GameState; loop: Loop | null } | null = null;
  /** Where somebody stopped a loop to do something: they are asked there, whatever their stops say. */
  private stoppedAt: GameState | null = null;
  private proposal: { loop: Loop; times: number; waiting: PlayerId[] } | null = null;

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
    const r = this.take(seat, action);
    if (!r.ok) return r;
    each({ action, events: r.events });
    return { ok: true, steps: 1 + this.advance(each, holding ? seat : null) };
  }
  private take(seat: PlayerId, action: Action): Acted {
    const before = this.match.state;
    const r = this.match.act(seat, action);
    if (r.ok) {
      this.loops.note(before, action);
      // (Whoever proposed to go round something, and does another thing after all.)
      this.proposal = null;
    }
    return r;
  }

  // --- loops (CR 732.2) ----------------------------------------------------------------------------------------------------

  /** The loop there is to show: one proposed, or one that whoever decides now could go on with. */
  get loop(): TableLoop | null {
    const l = this.proposal?.loop ?? this.find(true);
    if (!l) return null;
    const { steps: _steps, ...shown } = l;
    return { ...shown, ...(this.proposal ? { times: this.proposal.times, waiting: [...this.proposal.waiting] } : {}) };
  }
  private find(sure: boolean): Loop | null {
    const g = this.match.state;
    const seat = this.match.decider;
    if (!seat || seat !== this.match.acting) return null;
    if (this.found?.at !== g || (!sure && !this.found.loop)) this.found = { at: g, loop: this.absent.has(seat) ? null : this.loops.find(g, seat, sure) };
    return this.found.loop;
  }

  /** Looks for what they have gone round, also what can't go on for good. */
  lookForLoop(seat: PlayerId): TableActed {
    if (this.match.decider !== seat) return { ok: false, error: 'It isn’t your decision.' };
    return this.find(false) ? { ok: true, steps: 0 } : { ok: false, error: 'Nothing you’ve just done goes round again and gets you anywhere.' };
  }

  /** They propose to go round it so many times. It is done once nobody who is at the table objects. */
  propose(seat: PlayerId, times: number, each: (step: TableStep) => void): TableActed {
    const looked = this.lookForLoop(seat);
    if (!looked.ok) return looked;
    if (!Number.isInteger(times) || times < 1 || times > MOST_ROUNDS) return { ok: false, error: `Say how many times: 1 to ${MOST_ROUNDS}.` };
    const g = this.match.state;
    this.proposal = { loop: this.found!.loop!, times, waiting: g.order.filter((p) => p !== seat && !g.players[p]!.lost && !this.absent.has(p)) };
    return this.agreed(each);
  }
  /** They think better of it. */
  takeBack(seat: PlayerId): TableActed {
    if (this.proposal?.loop.player !== seat) return { ok: false, error: 'You haven’t proposed anything.' };
    this.proposal = null;
    return { ok: true, steps: 0 };
  }
  /** Another player lets it happen; or doesn't: then the game goes on to where they first have priority in it, and it is theirs to act. */
  answerLoop(seat: PlayerId, lets: boolean, each: (step: TableStep) => void): TableActed {
    const p = this.proposal;
    if (!p?.waiting.includes(seat)) return { ok: false, error: 'Nobody is waiting for your answer.' };
    if (!lets) return this.goRound(each, seat);
    p.waiting = p.waiting.filter((x) => x !== seat);
    return this.agreed(each);
  }
  /** Goes on with it if nobody has to be waited for any more. */
  private agreed(each: (step: TableStep) => void): TableActed {
    if (!this.proposal) return { ok: true, steps: 0 };
    this.proposal.waiting = this.proposal.waiting.filter((p) => !this.absent.has(p));
    return this.proposal.waiting.length ? { ok: true, steps: 0 } : this.goRound(each);
  }
  private goRound(each: (step: TableStep) => void, breaks?: PlayerId): TableActed {
    const { loop, times } = this.proposal!;
    const from = this.match.state;
    const run = new LoopRun(from, loop, times, (seat) => seat === breaks).go(RUN_MS);
    if (!run.done) run.enough();
    this.proposal = null;
    if (!run.actions.length) return { ok: false, error: `That can’t be gone round: ${run.stopped}.` };
    this.match.went(run.state, run.actions);
    const { done, events } = run.told(from);
    each({ action: run.actions.at(-1)!, events, loop: { done, actions: run.actions } });
    if (breaks && this.match.decider === breaks) this.stoppedAt = run.state;
    return { ok: true, steps: run.actions.length + this.advance(each) };
  }

  /** Passes and answers for seats that aren't to be asked, until someone is. */
  advance(each: (step: TableStep) => void, holding: PlayerId | null = null): number {
    // (Somebody is asked about a loop: the game waits for them.)
    if (this.proposal && this.absent.has(this.proposal.loop.player)) this.proposal = null;
    if (this.proposal) {
      const r = this.agreed(each);
      return r.ok ? r.steps : 0;
    }
    let n = 0;
    for (; n < 2000; n++) {
      const m = this.match;
      const seat = m.decider;
      const p = m.acting;
      if (!seat || !p || (m.state === this.stoppedAt && !this.absent.has(seat))) break;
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
      const r = this.take(seat, action);
      if (!r.ok) break;
      each({ action, events: r.events });
    }
    return n;
  }

  /** What is done for a seat that let its time run out: a pass, or the plainest answer. */
  timeOut(seat: PlayerId, each: (step: TableStep) => void): TableActed {
    const g = this.match.state;
    if (this.match.decider !== seat) return { ok: false, error: 'It isn’t their decision.' };
    // Whoever hasn't said anything against a loop by then lets it happen.
    if (this.proposal) return this.goRound(each);
    const plain: { player: PlayerId; answer: ChoiceAnswer } | null = g.pending ? dummyAnswer(g) : null;
    if (g.pending && !plain) return { ok: false, error: 'There is no plain answer to that.' };
    return this.act(seat, plain ? { type: 'choose', player: plain.player, answer: plain.answer } : { type: 'pass', player: this.match.acting! }, each);
  }
}
