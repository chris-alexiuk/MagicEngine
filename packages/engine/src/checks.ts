import type { CardDef, FaceDef } from '@mtg/schema';
import { ask, withCards } from './core.js';
import './node-core.js';
import type { Action, GameState } from './types.js';

/**
 * What tries the engine out, on several threads at once: every card of a pool played once on a standard board
 * (crates/engine/src/sandbox.rs), and random games with every action checked (random_games.rs). Not in the browser's engine.
 */

/** A card played one way. */
export interface Tryout {
  /** What was played and how: "cast", "cast face 1", "cast evoke", "ability 0", "mana 1", "play land", "from graveyard: cast flashback". */
  label: string;
  /** The board it was played on: main, respond, mine, charging, attacking, aftermath, attacked, defending. */
  board: string;
  /** resolved, countered, fizzled, played, done, or how it stopped. */
  outcome: string;
  /** Where the card was at the end. */
  zone?: string;
  /** What changed while it resolved (so many lines of it). */
  did: string[];
  fp: string;
  /** With `trace`: the action as it was taken and every event, in order. */
  trace?: string[];
}
export interface CardReport {
  /** Certain problems: each one means the engine does not play this card. */
  issues: string[];
  /** Things to look at: they are wrong more often than not. */
  warnings: string[];
  /** How it went that is no fault: an ability this board gives no use for, a cost the board's lands can't pay. */
  notes: string[];
  runs: Tryout[];
  /** One fingerprint for everything every run saw. */
  fp: string;
  ms: number;
}
/** What the boards are made of: the cards on them (and what a game should know from the start), and the faces of two tokens. */
export interface Props {
  cards: Record<string, CardDef>;
  soldier: FaceDef;
  treasure: FaceDef;
  /** The spells of the tour, by name. */
  tour: Record<string, CardDef>;
}
export interface CheckOptions {
  /** Threads. */
  jobs?: number;
  /** At most this many ways of playing one card from the hand (10). */
  maxRuns?: number;
  /** Keep every event of every run (for looking at one card). */
  trace?: boolean;
}
type Pool = Record<string, CardDef>;
const done = <T>(what: string, pool: Pool, ids: readonly string[], props: Props, opts: object): T => JSON.parse(withCards(what, pool, { ...props, ids, ...opts })) as T;
/** Plays these cards of the pool (cards by id) every way the engine offers: a report for each, in order. */
export const checkCards = (pool: Pool, ids: readonly string[], props: Props, opts: CheckOptions = {}): CardReport[] => done('check_cards', pool, ids, props, opts);

/** What reading some cards once more came to (second_reader.rs). */
export interface Opinion {
  /** Plays with a text of their own, and those of them there was something to compare. */
  plays: number;
  compared: number;
  /** The disagreements, each a card to read: "Name [the play] what is off | the text". */
  lines: string[];
  /** Triggered abilities that no stop of the tour set off. */
  never: string[];
  /** Triggered abilities that resolved on the tour and never changed a thing. */
  silent: string[];
}
/** What the texts of these cards say is held against what happened. `stops`: on the tour, at the stops whose name this pattern finds. */
export const secondReader = (pool: Pool, ids: readonly string[], props: Props, opts: { jobs?: number; stops?: string } = {}): Opinion => done('second_reader', pool, ids, props, opts);

/** Every ability of these cards resolved twice, as things are and without its source (in_response.rs). */
export interface Twice {
  abilities: number;
  same: number;
  lines: string[];
}
export const inResponse = (pool: Pool, ids: readonly string[], props: Props, opts: { jobs?: number; other?: boolean; token?: boolean } = {}): Twice => done('in_response', pool, ids, props, opts);

export interface GamesOptions {
  games: number;
  seed: number;
  /** How many players; by default two, three and four in turn. */
  players?: number;
  /** Each deck has a legendary creature of its colors as its commander. */
  commander?: boolean;
  /** Cards (by id) to fill about half of each deck with. */
  focus?: string[];
  /** The dungeons players can venture into (CR 309.2). */
  dungeons: CardDef[];
  /** One state in so many is searched for actions the engine would take and the list doesn't have (40; 0: none). */
  probe?: number;
  /** One state in so many is looked at as each player sees it, for what they shouldn't (10; 0: none). */
  views?: number;
  /** Threads. */
  jobs?: number;
  /** Only this game. */
  only?: number;
  /** Stop there, and give the state and the action. */
  at?: number;
  /** Give every action taken. */
  log?: boolean;
}
export interface Failure {
  game: number;
  step: number;
  /** crash, rejected, invariant, leak, unlisted: see random_games.rs. */
  kind: 'crash' | 'rejected' | 'invariant' | 'leak' | 'unlisted';
  detail: string;
  action: string;
}
export interface GamesTally {
  counts: Record<string, number>;
  slowest: { ms: number; game: number; action: string };
  failures: Failure[];
  /** Each game: its number, its turns, the actions taken, and the game's own dice at the end. */
  each: [game: number, turns: number, actions: number, dice: number][];
  log?: Action[];
  scene?: { state: GameState; action: Action };
}
/** Random testers play games with random decks from the pool (cards by id), and every action is checked. */
export function randomGames(pool: Record<string, CardDef>, opts: GamesOptions): GamesTally {
  return JSON.parse(withCards('random_games', pool, opts)) as GamesTally;
}
/** A word of a text changed to another, as a game does it (CR 612; crates/engine/src/reword.rs): a color is its letter. */
export interface WordChange {
  kind: 'color' | 'land_type' | 'creature_type';
  from: string;
  to: string;
}
/** The keywords and abilities of a face with that word changed. `name`: the card's, which stays as it is. */
export function reworded<T extends Pick<FaceDef, 'keywords' | 'abilities'>>(face: T, name: string, w: WordChange): Pick<FaceDef, 'keywords' | 'abilities'> {
  return ask('reworded', null, { keywords: face.keywords, abilities: face.abilities }, name, w);
}
