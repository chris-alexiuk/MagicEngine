import { startsOutside, type CardDB, type CardDef } from '@mtg/schema';
import { apply, createGame, type Action, type GameEvent, type GameState, type PlayerId } from '@mtg/engine';
import { DEFAULT_STOPS, SOLO_STOPS, type Stops } from '@mtg/host';
import { deckPrintings, type Deck } from '../deck/model';
import type { Printing } from '../skins';

export * from '@mtg/host';

/**
 * A game on one screen: the engine state, every action applied (so a saved game is replayed rather than stored), and
 * each seat's auto-pass settings. Nothing here touches the DOM.
 */

/**
 * - versus: you against one to three opponents the computer plays (the engine's own `computer`: crates/engine/src/bots.rs).
 * - solo: you against a practice dummy that never acts (a playtest).
 * - open: one person plays every seat with every hand face up; the screen follows whoever decides.
 * - hotseat: players pass the device, and each sees only their own hand.
 * - online: each on a screen of their own; the game is on a server (online.ts).
 */
export type Mode = 'versus' | 'solo' | 'open' | 'hotseat' | 'online';

export interface Seat {
  id: PlayerId;
  name: string;
  deckName: string;
  commanders: string[];
  /** The deck's companion, which starts outside the game (CR 702.139a). */
  companion?: string;
  /** Card names, one per card (commanders included). */
  cards: string[];
  /** The practice dummy: it never acts, and its choices are answered for it. */
  dummy?: boolean;
  /** The computer plays it. */
  computer?: boolean;
  /** CR 603.3b: asked for the order of its triggers (not in games saved before there was such a question). */
  ordersTriggers?: true;
  /** Printings the deck asked for by another name, by card name: what those cards are drawn with. */
  skins?: Record<string, Printing>;
}

export interface GameSetup {
  seats: Seat[];
  seed: number;
  firstPlayer?: PlayerId;
  /** Missing in games saved before modes existed: those were hotseat games. */
  mode?: Mode;
}

export const modeOf = (s: GameSetup): Mode => s.mode ?? 'hotseat';
export const dummiesOf = (s: GameSetup): Set<PlayerId> => new Set(s.seats.filter((x) => x.dummy).map((x) => x.id));
export const computersOf = (s: GameSetup): Set<PlayerId> => new Set(s.seats.filter((x) => x.computer).map((x) => x.id));
/** Undo replays the game without its last decision, so it's offered only where no other person is at the table. */
export const canUndoIn = (m: Mode) => m === 'versus' || m === 'solo' || m === 'open';

/** A seat's stops before its player changes them. */
export const defaultStops = (m: Mode): Stops => (m === 'solo' ? SOLO_STOPS : DEFAULT_STOPS);

/** Every card definition a game might use: the decks' cards plus dungeons (they start outside the game, CR 309.2). */
export function cardsFor(seats: Seat[], db: CardDB, lookup: (name: string) => CardDef | undefined): Record<string, CardDef> {
  const cards: Record<string, CardDef> = {};
  for (const c of [...db.cards, ...db.tokens]) if (startsOutside(c)) cards[c.name] = c;
  for (const s of seats) {
    for (const n of [...s.cards, ...(s.companion ? [s.companion] : [])]) {
      const def = lookup(n);
      if (!def) throw new Error(`${s.name}’s deck has a card the card DB doesn’t know: ${n}.`);
      cards[n] = def;
    }
  }
  return cards;
}

export function seatFromDeck(id: PlayerId, name: string, deck: Deck, lookup?: (name: string) => CardDef | undefined): Seat {
  const skins = lookup ? deckPrintings(deck, lookup) : {};
  return {
    id,
    name,
    deckName: deck.name,
    commanders: [...deck.commanders],
    ...(deck.companion ? { companion: deck.companion } : {}),
    cards: [...deck.commanders, ...deck.main.flatMap((c) => Array.from({ length: c.count }, () => c.name))],
    ...(Object.keys(skins).length ? { skins } : {}),
    ordersTriggers: true,
  };
}

/** The practice dummy: a library of basic lands it never plays. */
export function dummySeat(id: PlayerId, land: string): Seat {
  return { id, name: 'Practice dummy', deckName: `${land} ×100`, commanders: [], cards: Array.from({ length: 100 }, () => land), dummy: true };
}

export function newGame(setup: GameSetup, cards: Record<string, CardDef>): { state: GameState; events: GameEvent[] } {
  return createGame({
    players: setup.seats.map((s) => ({ id: s.id, name: s.name, deck: s.cards, ...(s.commanders.length ? { commanders: s.commanders } : {}), ...(s.companion ? { companion: s.companion } : {}), ...(s.ordersTriggers && !s.computer && !s.dummy ? { ordersTriggers: true as const } : {}) })),
    cards,
    format: 'commander',
    seed: setup.seed,
    ...(setup.firstPlayer ? { firstPlayer: setup.firstPlayer } : {}),
  });
}

// ---------------------------------------------------------------------------
// Saving: the setup and the actions; loading replays them (the engine is deterministic).
// ---------------------------------------------------------------------------

const SAVE_KEY = 'mtg-game-v1';

export interface SavedGame {
  setup: GameSetup;
  actions: Action[];
  /** Where each of the players' own decisions starts in `actions` (what undo goes back to). */
  marks?: number[];
  savedAt: string;
}

export function saveGame(s: SavedGame): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(s));
  } catch {
    /* storage full or blocked: the game just isn't resumable */
  }
}

export function loadSavedGame(): SavedGame | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as SavedGame;
    return s && Array.isArray(s.actions) && s.setup && Array.isArray(s.setup.seats) ? s : null;
  } catch {
    return null;
  }
}

export function clearSavedGame(): void {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch {
    /* nothing to do */
  }
}

/**
 * Replays a saved game; null if it no longer replays (the card DB or engine changed). `each` sees every action as it's
 * applied, for rebuilding the log.
 */
export function replay(
  saved: Pick<SavedGame, 'setup' | 'actions'>,
  cards: Record<string, CardDef>,
  each: (before: GameState, after: GameState, events: GameEvent[]) => void,
): GameState | null {
  try {
    const start = newGame(saved.setup, cards);
    let state = start.state;
    each(state, state, start.events);
    for (const a of saved.actions) {
      const r = apply(state, a);
      if (!r.ok) return null;
      each(state, r.state, r.events);
      state = r.state;
    }
    return state;
  } catch {
    return null;
  }
}
