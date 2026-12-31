import {
  actionFor,
  apply,
  createGame,
  decidesFor,
  eventsFor,
  legalActions,
  viewFor,
  type Action,
  type GameEvent,
  type GameState,
  type PlayerId,
  type PlayerView,
  type Seed,
  type SeenAction,
} from '@mtg/engine';
import type { CardDef } from '@mtg/schema';
import { acting, decider } from './stops.js';

/**
 * One game, held in one place: a server room, a simulation and a search for lines all play on this.
 *
 *   - Seats act; what they send is checked, and an action the rules refuse changes nothing.
 *   - The game is its setup and its log: the same setup and actions give the same game, so that is what is stored.
 *   - Each seat is told what it may know: its view, and events as it saw them.
 *   - A state never changes: an action gives a new one. `fork` goes on from a game as it stands, to try something in it.
 */

export interface MatchSeat {
  id: PlayerId;
  name: string;
  /** Card keys, one per card (commanders included). */
  deck: string[];
  commanders?: string[];
  /** The card (its key) revealed as this seat's companion (CR 702.139a). */
  companion?: string;
  /** Sticker sheets, for a deck with cards that use them (at least ten; the usual ones if none are said). */
  stickers?: string[];
  /** For simulations: when this seat passes without being asked (PlayerState.passes). */
  passes?: 'always' | 'between_mains';
  /** CR 603.3b: asked for the order of its triggers (PlayerState.ordersTriggers). */
  ordersTriggers?: true;
}

export interface MatchSetup {
  seats: MatchSeat[];
  /** A string for a game whose players mustn't be able to work it out (rng.ts); a number is fine for a simulation. */
  seed: Seed;
  format?: 'commander' | 'constructed';
  firstPlayer?: PlayerId;
}

export interface MatchOptions {
  /** Definitions of the cards in the decks, by key. */
  cards: Record<string, CardDef>;
  /** Moving cards and changing life totals by hand, for cards the engine can't carry out: off unless the players allow it. */
  manual?: boolean;
  /** Actions in one turn after which the game is given up as a draw (a loop nobody can end, CR 104.4b). 0: never. */
  turnLimit?: number;
}

export interface MatchResult {
  winner: PlayerId | null;
  /** 'rules': the game ended by its own rules; 'stalled': given up after too many actions in a turn; else as it was called off. */
  by: 'rules' | 'stalled' | (string & {});
}

export type Acted = { ok: true; events: GameEvent[] } | { ok: false; error: string; /** The engine broke on it: a bug, reported as such. */ crash?: true };

export class Match {
  readonly setup: MatchSetup;
  readonly opts: MatchOptions;
  /** Every action taken, in order. */
  readonly log: Action[] = [];
  /** What setting the game up did (shuffles, opening hands). */
  readonly opening: GameEvent[];
  private now: GameState;
  /** The latest view of each seat: the next is made of what has changed since. */
  private readonly views = new Map<PlayerId | null, { view: PlayerView; of: GameState }>();
  private listed: { at: number; seat: PlayerId; actions: Action[] } | null = null;
  private turnStart = { turn: 0, at: 0 };
  private calledOff: MatchResult | null = null;

  constructor(setup: MatchSetup, opts: MatchOptions, from?: { state: GameState; log: Action[]; opening: GameEvent[]; calledOff: MatchResult | null; turnStart: { turn: number; at: number } }) {
    this.setup = setup;
    this.opts = opts;
    if (from) {
      this.now = from.state;
      this.log.push(...from.log);
      this.opening = from.opening;
      this.calledOff = from.calledOff;
      this.turnStart = { ...from.turnStart };
    } else {
      const game = createGame({
        players: setup.seats.map((s) => ({ id: s.id, name: s.name, deck: s.deck, ...(s.commanders?.length ? { commanders: s.commanders } : {}), ...(s.companion ? { companion: s.companion } : {}), ...(s.stickers?.length ? { stickers: s.stickers } : {}), ...(s.passes ? { passes: s.passes } : {}), ...(s.ordersTriggers ? { ordersTriggers: s.ordersTriggers } : {}) })),
        cards: opts.cards,
        format: setup.format ?? 'commander',
        seed: setup.seed,
        ...(setup.firstPlayer ? { firstPlayer: setup.firstPlayer } : {}),
      });
      this.now = game.state;
      this.opening = game.events;
    }
  }

  /** The whole game, hidden cards and all: for whoever holds the match, never for a seat. */
  get state(): GameState {
    return this.now;
  }

  get over(): boolean {
    return this.now.over || this.calledOff !== null;
  }

  get result(): MatchResult | null {
    return this.calledOff ?? (this.now.over ? { winner: this.now.winner, by: 'rules' } : null);
  }

  /** Who has to decide something now. */
  get decider(): PlayerId | null {
    return this.over ? null : decider(this.now);
  }

  /** In whose name: the player the choice or the priority is — another than the decider while that player is controlled (CR 723). */
  get acting(): PlayerId | null {
    return this.over ? null : acting(this.now);
  }

  /** What this seat could do with priority (nothing while a choice is waited for: `state.pending` says what is asked). */
  legal(seat: PlayerId): readonly Action[] {
    if (this.over) return [];
    if (this.listed?.at !== this.log.length || this.listed.seat !== seat) this.listed = { at: this.log.length, seat, actions: legalActions(this.now, seat) };
    return this.listed.actions;
  }

  /** What a seat sees. Not to be changed: it shares with the seat's views before and after it whatever is the same in them. */
  view(seat: PlayerId | null): PlayerView {
    let v = this.views.get(seat);
    if (v?.of !== this.now) this.views.set(seat, (v = { view: viewFor(this.now, seat, v), of: this.now }));
    return v.view;
  }

  /** An action as a seat saw it, with the events it saw. Asked right after the action was taken. */
  seen(action: Action, events: GameEvent[], seat: PlayerId | null): { action: SeenAction; events: GameEvent[] } {
    return { action: actionFor(action, seat, this.now), events: eventsFor(this.now, events, seat) };
  }

  /** Takes an action for a seat. Refused — nothing changes — if it isn't theirs to take or the rules don't allow it. */
  act(seat: PlayerId, action: Action): Acted {
    if (this.over) return { ok: false, error: 'The game is over.' };
    // CR 723.5: who controls a player decides for them, and they don't. CR 723.6: but anyone may concede, and only for themself.
    if (action.type === 'concede' ? action.player !== seat : decidesFor(this.now, action.player) !== seat) return { ok: false, error: action.player === seat ? 'Another player decides for you this turn.' : 'That is another player’s action.' };
    if ((action.type === 'manual' || action.type === 'activate_manual') && !this.opts.manual) return { ok: false, error: 'Changing the game by hand isn’t allowed in this match.' };
    const done = this.carryOut(action);
    if (!done.ok) return done;
    this.log.push(action);
    if (this.now.turn !== this.turnStart.turn) this.turnStart = { turn: this.now.turn, at: this.log.length };
    else if (this.opts.turnLimit && this.log.length - this.turnStart.at > this.opts.turnLimit && !this.now.over) this.callOff({ winner: null, by: 'stalled' });
    return done;
  }

  /** Takes an action out of a log again, for whoever took it. */
  redo(action: Action): Acted {
    return this.act(action.type === 'concede' ? action.player : decidesFor(this.now, action.player), action);
  }

  /** The game went on from here to there by these actions, each carried out by the engine: a loop gone round (loops.ts). */
  went(to: GameState, actions: readonly Action[]): void {
    this.now = to;
    for (const a of actions) this.log.push(a);
    if (to.turn !== this.turnStart.turn) this.turnStart = { turn: to.turn, at: this.log.length };
  }

  /** Ends the match without the game having ended: a time limit, players gone, a draw agreed. */
  callOff(result: MatchResult): void {
    if (!this.over) this.calledOff = result;
  }

  private carryOut(action: Action): Acted {
    try {
      const r = apply(this.now, action);
      if (!r.ok) return r;
      this.now = r.state;
      return { ok: true, events: r.events };
    } catch (err) {
      // `apply` never changes the state it is given, so a crash leaves the game where it was.
      return { ok: false, error: `The engine couldn’t carry that out: ${(err as Error).message}`, crash: true };
    }
  }

  /** The game as it stands, to go on with separately. */
  fork(opts: Partial<MatchOptions> = {}): Match {
    return new Match(this.setup, { ...this.opts, ...opts }, { state: this.now, log: this.log, opening: this.opening, calledOff: this.calledOff, turnStart: this.turnStart });
  }

  /** The game played again from its setup and log. */
  static replay(setup: MatchSetup, opts: MatchOptions, log: readonly Action[]): Match {
    const m = new Match(setup, opts);
    for (const a of log) {
      const r = m.redo(a);
      if (!r.ok) throw new Error(`action ${m.log.length + 1} of the log no longer applies: ${r.error}`);
    }
    return m;
  }

  /** A short text that two games share only if they stand alike: to check that a replay came out the same. */
  digest(): string {
    const { cards: _cards, ...rest } = this.now;
    const text = JSON.stringify(rest);
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  }
}
