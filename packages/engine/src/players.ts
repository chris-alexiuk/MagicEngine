import { ask, withCards } from './core.js';
import type { NewGameOptions } from './index.js';
import { RulesError, type Action, type GameState, type PlayerId } from './types.js';

/**
 * The players the engine has of its own (crates/engine/src/bots.rs): what an agent is measured against, and what plays when
 * nobody is there. Each sees what its seat sees, and nothing else.
 *
 *   - random: anything at all, as long as it's allowed.
 *   - idle: nothing it doesn't have to do.
 *   - develop: a land each turn, then the most expensive thing it can cast; attacks whoever can't block well.
 *   - computer: curves out, attacks where that is safe or wins, blocks what it should, answers what is worth an answer.
 */
export type BuiltIn = 'random' | 'idle' | 'develop' | 'computer';
export const BUILT_IN: readonly BuiltIn[] = ['random', 'develop', 'computer', 'idle'];

/** An action a player takes, one the rules allow, and what it took to get there: questions answered, answers refused, decisions made for it. */
export interface PlayerMove {
  action: Action;
  questions: number;
  refused: number;
  defaulted: number;
}

const GONE = /has gone home/;

export class Player {
  private id = 0;
  /** `seed`: for its dice. A player with the same seed does the same in the same game. */
  constructor(readonly play: BuiltIn, readonly seed: string) {}

  /** Its number in the engine, where it is kept with what it remembers of its turn. */
  get number(): number {
    return (this.id ||= ask<number>('player', null, this.play, this.seed));
  }

  /**
   * What it does now. Null: nobody is asked anything. `everywhere`: it is asked wherever it could do something; else, as a
   * person's seat would be, in its main phases, in combat, as a turn ends, and to respond.
   */
  move(g: GameState, everywhere = false): PlayerMove | null {
    return this.there(() => ask('player_move', g, this.number, everywhere));
  }

  /** (An engine that broke and was started again doesn't know its players any more: another like it takes the seat.) */
  there<T>(fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      if (!(err instanceof RulesError) || !GONE.test(err.message)) throw err;
      this.id = 0;
      return fn();
    }
  }
}

export interface PlayedSeat {
  seat: PlayerId;
  won: boolean;
  lostOnTurn?: number;
  life: number;
  mulligans: number;
  decisions: number;
  questions: number;
  refused: number;
  defaulted: number;
}
export interface PlayedGame {
  /** 'rules': it ended by its own rules; else why it was called off. */
  result: { winner: PlayerId | null; by: string };
  turns: number;
  actions: number;
  seats: PlayedSeat[];
  log?: Action[];
}
/** A whole game between these players, one for each seat (the same one may have several). */
export function playGame({ cards, ...options }: NewGameOptions, players: readonly Player[], how: { maxTurns?: number; turnLimit?: number; log?: boolean } = {}): PlayedGame {
  const play = () => JSON.parse(withCards('play_pod', cards, options, { ...how, plays: players.map((p) => p.number) })) as PlayedGame;
  return players.reduce<() => PlayedGame>((next, p) => () => p.there(next), play)();
}
