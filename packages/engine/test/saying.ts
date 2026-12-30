import { expect } from 'vitest';
import { chars, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle, vanilla } from './cedh.js';
import { DISCARD, game as table_, onTop, pickNamed, use, yes, zone, type Kinds } from './printed.js';
import { field, fight, hand, player, until } from './scenes.js';

/** For tests of cards further down the list: a spell cast and all that follows, a creature killed, an attack to its end. */
export const card = vanilla;
export const game: typeof table_ = (names, opts) => table_([...names, SMASH, SLAY], opts);
export const named = (...names: string[]): Kinds => ({ choose_objects: pickNamed(...names) });
export const obj = (object: string) => ({ kind: 'object', object });
export const aim = (...ids: string[]) => ({ targets: ids.map((object) => [obj(object)]) });
export const at = (...ps: string[]) => ({ targets: ps.map((p) => [player(p)]) });
export const zones = (g: GameState, ...ids: string[]) => ids.map((id) => zone(g, id));
export const owner = (g: GameState, ...ids: string[]) => ids.map((id) => g.objects[id]!.controller);
export const refused = (f: () => unknown) => expect(f).toThrow();
export const has = (g: GameState, id: string, k: string) => chars(g, g.objects[id]!).keywords.some((x) => x.id === k);
export const counters = (g: GameState, id: string, kind = '+1/+1') => g.objects[id]!.counters[kind] ?? 0;
export const energy = (g: GameState, n: number, who = 'alice') => void ((g.players[who]!.counters ??= {}).energy = n);
export const left = (g: GameState, who = 'alice') => g.players[who]!.counters?.energy ?? 0;
export const COPIES: Kinds = { copy_targets: { kind: 'copy_targets' } as never };
/** How many cards more a hand has after that. */
export const drew = (g: GameState, f: () => GameState, who = 'alice') => {
  const n = hand(g, who);
  return hand(f(), who) - n;
};
export const SMASH = card('Smash', 'Instant', '{0}', 'Destroy target artifact.');
export const SLAY = card('Slay', 'Instant', '{0}', 'Destroy target creature.');
/** The one spell on the stack. */
export const spellOn = (g: GameState) => (g.stack[0] as { object: string }).object;
export const enters = (more: object): Kinds => ({ as_enters: { kind: 'as_enters', ...more } as never });
/** The spell, cast this way, and everything that follows. */
export const say = (g: GameState, name: string, more: object = {}, replies: Kinds = {}, from = 'hand', who = 'alice') => {
  const id = give(g, who, name, from as never);
  return { g: settle(act(g, { type: 'cast', player: who, object: id, ...more } as Action), { ...COPIES, ...replies }), id };
};
/** Its next chapter, as this player's main phase begins. */
export const chapter = (g: GameState, name: string, n: number, replies: Kinds = {}) => {
  const id = field(g, name);
  g.objects[id]!.counters.lore = n - 1;
  return { g: until(until(g, 'bob', 'main1', replies), 'alice', 'main1', replies), id };
};
/** Killed, by whoever may act. */
export const dies = (g: GameState, id: string, replies: Kinds = {}) => say(g, 'Slay', aim(id), replies, 'hand', g.priority!).g;
export const attack = (g: GameState, attacks: [string, object][], blocks: [string, string][] = [], replies: Kinds = {}) => fight(g, attacks, blocks, { ...DISCARD, ...replies });
export type P = { player: string; candidates: string[]; options: string[]; max: number; min: number; count: number };
export const objects = (f: (p: P, g: GameState) => string[]): Kinds => ({ choose_objects: (p, g) => ({ kind: 'choose_objects', objects: f(p as unknown as P, g) }) as never });
export const option = (f: (p: P) => string): Kinds => ({ choose_option: (p) => ({ kind: 'choose_option', choice: f(p as unknown as P) }) as never });
/** The first of what may be sacrificed or discarded. */
export const firsts: Kinds = {
  sacrifice: (p) => ({ kind: 'sacrifice', objects: (p as unknown as P).candidates.slice(0, (p as unknown as P).count) }) as never,
  discard: (p, g) => ({ kind: 'discard', objects: g.zones.hand[(p as unknown as P).player]!.slice(0, (p as unknown as P).count) }) as never,
};
/** One of its abilities, and everything that follows. */
export const activate = (g: GameState, id: string, says: RegExp, more: object = {}, replies: Kinds = {}, who = 'alice') => settle(use(g, who, id, says, more), { copy_targets: { kind: 'copy_targets' } as never, ...replies });
