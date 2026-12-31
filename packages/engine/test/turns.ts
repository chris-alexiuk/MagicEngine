/** Turns, attacks and choices in one line each, for the tests that take cards of the list one by one. */
import { chars, legalActions, type Action, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give } from './helpers.js';
import type { Kinds } from './printed.js';
import { card, obj, objects, type P } from './saying.js';
import { player, until } from './scenes.js';

export const bob = player('bob');
/** A card for nothing, with these words. */
export const free = (name: string, type: string, text = '', more: object = {}) => card(name, type, '{0}', text, more);
export const beast = (name: string, type: string, cost = '{0}', more: object = {}) => card(name, `Creature — ${type}`, cost, '', { power: '2', toughness: '2', ...more });
export const picks = (f: (p: P, g: GameState) => string[]) => objects((p, g) => (p.candidates.length ? f(p, g) : []));
export const first = picks((p) => p.candidates.slice(0, Math.max(1, p.min)));
export const every = picks((p) => p.candidates.slice(0, p.max));
export const none = objects(() => []);
/** Those of these that may be chosen. */
export const these = (...ids: string[]) => picks((p) => ids.filter((x) => p.candidates.includes(x)).slice(0, p.max));
export const no: Kinds = { may: { kind: 'may', yes: false } };
/** An ability it has from elsewhere, or isn't printed on it: the only one offered. */
export const useIts = (g: GameState, id: string, more: object = {}, replies: Kinds = {}, who = 'alice') => {
  const a = uses(g, id, who)[0];
  if (!a) throw new Error('nothing offered');
  return settle(act(g, { ...a, autoTap: true, ...more } as Action), replies);
};
/** Combat damage as it is suggested. */
export const SHARE: Kinds = {
  assign_combat_damage: (p) => ({ kind: 'assign_combat_damage', assignments: Object.fromEntries((p as unknown as { choices: { attacker: string; suggested: unknown }[] }).choices.map((c) => [c.attacker, c.suggested])) }) as never,
};
export const casts = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a) => (a.type === 'cast' || a.type === 'play_land') && a.object === id);
export const uses = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a) => a.type === 'activate' && a.object === id);
/** Bob's next first main phase; alice's after that; her next draw step, upkeep behind her. */
export const later = (g: GameState, replies: Kinds = {}) => until(g, 'bob', 'main1', replies);
export const mine = (g: GameState, replies: Kinds = {}) => until(later(g, replies), 'alice', 'main1', replies);
export const upkeep = (g: GameState, replies: Kinds = {}) => until(later(g, replies), 'alice', 'draw', replies);
export const ending = (g: GameState, replies: Kinds = {}) => until(g, 'alice', 'end', replies);
export const now = (g: GameState, id: string) => chars(g, g.objects[id]!);
export const yard = (g: GameState, name: string, who = 'alice') => give(g, who, name, 'graveyard');
export const pass = (g: GameState, who = g.priority!) => act(g, { type: 'pass', player: who } as Action);
export const plus = (g: GameState, id: string, n: number, kind = '+1/+1') => void (g.objects[id]!.counters[kind] = n);
/** Attackers declared, and nothing after it yet. */
export const declare = (g: GameState, ids: string[], replies: Kinds = {}, target: object = bob) => {
  const s = settle(g, replies, (x) => x.pending?.kind === 'declare_attackers');
  return act(s, { type: 'choose', player: s.pending!.player, answer: { kind: 'declare_attackers', attacks: ids.map((attacker) => ({ attacker, target })) } } as Action);
};
export const attacking = (g: GameState, ids: string[], replies: Kinds = {}, target: object = bob) => settle(declare(g, ids, replies, target), replies, (x) => !x.pending && !x.stack.length);
/** … and blockers declared too: `[blocker, attacker]`. */
export const blocking = (g: GameState, ids: string[], blocks: [string, string][], replies: Kinds = {}, target: object = bob) => {
  const s = settle(declare(g, ids, replies, target), replies, (x) => x.pending?.kind === 'declare_blockers');
  const done = act(s, { type: 'choose', player: s.pending!.player, answer: { kind: 'declare_blockers', blocks: blocks.map(([blocker, attacker]) => ({ blocker, attacker })) } } as Action);
  return settle(done, replies, (x) => !x.pending && !x.stack.length);
};
/** The targets of the triggers that ask for them. */
export const onto = (...ids: string[]): Kinds => ({ trigger_targets: { kind: 'trigger_targets', targets: ids.map((x) => [obj(x)]) } as never });
/** Its equip ability, at this creature. */
export const equip = (g: GameState, id: string, host: string, who = 'alice') => {
  const a = legalActions(g, who).find((x) => x.type === 'activate' && x.object === id);
  if (!a) throw new Error('not offered: equip');
  return settle(act(g, { ...a, targets: [[obj(host)]], autoTap: true } as Action));
};
