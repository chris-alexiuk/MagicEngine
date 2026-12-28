import type { ObjectFilter } from '@mtg/schema';
import type { AttackTarget, DamageRecipient, GameEvent, GameState, ObjectId, PlayerId, ZoneName } from '../src/types.js';
import { ask } from './core.js';

/** What happened this turn, or last turn: the questions effects ask of the game's history ("if a creature died this turn"). */
export interface Was {
  id: ObjectId;
  zcc?: number;
  controller: PlayerId;
  owner?: PlayerId;
  token: boolean;
  types: string[];
  subtypes: string[];
  supertypes: string[];
  printed: string[];
}
export interface About {
  e: GameEvent;
  was: Was;
}
export interface Asked {
  what: string;
  filter?: ObjectFilter;
  card?: boolean;
  lastTurn?: boolean;
}
export interface CastSpell {
  event: GameEvent;
  player: PlayerId;
  id: ObjectId;
  zcc?: number;
  from?: ZoneName;
  mv: number;
  warped: boolean;
  /** The mana spent to cast it (CR 700.14). */
  spent: number;
  was: Was;
  spell?: { name: string } & Record<string, unknown>;
}
export interface Dealt {
  source: ObjectId;
  zcc?: number;
  to: DamageRecipient;
  amount: number;
  combat: boolean;
  was?: Was;
}
export interface Attack {
  attacker: ObjectId;
  target: AttackTarget;
  by: PlayerId;
  was?: Was;
}
type Which = { id: ObjectId; zcc: number };
const of = (o: Which) => ({ id: o.id, zcc: o.zcc });

export const happened = (g: GameState, kind: string, last = false): About[] => ask('history', g, 'happened', { kind, last });
export const countHappened = (g: GameState, asked: Asked, player: PlayerId): number => ask('history', g, 'count', { asked, player });
/** `types`: what is printed on the card. */
export const putIntoGraveyard = (g: GameState, last = false): { event: GameEvent; owner: PlayerId; types: string[]; token: boolean }[] =>
  ask<About[]>('history', g, 'put_into_graveyard', { last }).map((h) => ({ event: h.e, owner: h.was.owner!, types: h.was.printed, token: h.was.token }));
export const descended = (g: GameState, player: PlayerId, last = false): number => ask('history', g, 'descended', { player, last });
export const tokensCreated = (g: GameState, player: PlayerId, last = false): number => ask('history', g, 'tokens_created', { player, last });
export const crimes = (g: GameState, last = false): PlayerId[] => ask('history', g, 'crimes', { last });
export const casts = (g: GameState, last = false): CastSpell[] => ask('history', g, 'casts', { last });
/** `sign`: 1 for life gained, -1 for life lost. */
export const lifeChange = (g: GameState, player: PlayerId, sign: 1 | -1, last = false): number => ask('history', g, 'life_change', { player, sign, last });
export const lifeChanged = (g: GameState, sign: 1 | -1, last = false): PlayerId[] => ask('history', g, 'life_changed', { sign, last });
export const damageDealt = (g: GameState, last = false): Dealt[] => ask('history', g, 'damage', { last });
export const dealtBy = (g: GameState, o: Which, last = false): Dealt[] => ask('history', g, 'dealt_by', { object: of(o), last });
export const damageTaken = (g: GameState, player: PlayerId, last = false, _fresh?: undefined, noncombat = false): number => ask('history', g, 'damage_taken', { player, last, noncombat });
export const combatHits = (g: GameState, last = false): { player: PlayerId; source: ObjectId; was: Was }[] => ask('history', g, 'combat_hits', { last });
export const attacksMade = (g: GameState, last = false): Attack[] => ask('history', g, 'attacks', { last });
export const attacksBy = (g: GameState, o: Which): Attack[] => ask('history', g, 'attacks_by', { object: of(o) });
/** Each attacker once, however often it attacked. */
export function attackers(list: readonly Attack[]): Attack[] {
  const seen = new Set<string>();
  return list.filter((a) => !seen.has(`${a.attacker}:${a.was?.zcc}`) && seen.add(`${a.attacker}:${a.was?.zcc}`));
}
export const discards = (g: GameState, last = false): { id: ObjectId; zcc: number; player: PlayerId }[] => ask('history', g, 'discards', { last });
