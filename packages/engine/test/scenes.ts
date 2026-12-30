import { chars, power, toughness, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle } from './cedh.js';
import { cast, DISCARD, type Kinds } from './printed.js';

/** For tests of what cards do once they are in play: put there, played and fought with, and what is so afterwards. */
export const calm: Kinds = { ...DISCARD, declare_attackers: { kind: 'declare_attackers', attacks: [] }, declare_blockers: { kind: 'declare_blockers', blocks: [] } };
export const until = (g: GameState, player: string, step: string, more: Kinds = {}): GameState => settle(g, { ...calm, ...more }, (x) => x.active === player && x.step === step && !x.pending && !x.stack.length);
export const mana = (g: GameState, player = 'alice', n = 20) => Object.assign(g.players[player]!.pool, { W: n, U: n, B: n, R: n, G: n, C: n });
export const field = (g: GameState, name: string, player = 'alice') => {
  const id = give(g, player, name, 'battlefield');
  Object.assign(g.objects[id]!, { sick: false });
  return id;
};
export const wear = (g: GameState, aura: string, host: string, player = 'alice') => {
  const id = field(g, aura, player);
  g.objects[id]!.attachedTo = { id: host, zcc: g.objects[host]!.zcc };
  return id;
};
export const play = (g: GameState, name: string, more: object = {}, replies: Kinds = {}, player = 'alice') => settle(cast(g, player, give(g, player, name, 'hand'), more), replies);
export const to = (...targets: object[]): Kinds => ({ trigger_targets: { kind: 'trigger_targets', targets: [targets] } as never });
export const size = (g: GameState, id: string) => [power(g, g.objects[id]!), toughness(g, g.objects[id]!)];
export const hand = (g: GameState, player = 'alice') => g.zones.hand[player]!.length;
export const life = (g: GameState, ...players: string[]) => players.map((p) => g.players[p]!.life);
export const pay = (yes_: boolean): Kinds => ({ pay: { kind: 'pay', pay: yes_ } as never });
export const pick = (says: RegExp): Kinds => ({ choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options.find((o) => says.test(o))! }) });
/** `attacks`: who attacks whom; `blocks`: who blocks whom. On to the second main phase. */
export const fight = (g: GameState, attacks: [string, object][], blocks: [string, string][] = [], replies: Kinds = {}, until_: (x: GameState) => boolean = (x) => x.step === 'main2') => {
  let s = settle(g, replies, (x) => x.pending?.kind === 'declare_attackers');
  s = act(s, { type: 'choose', player: s.pending!.player, answer: { kind: 'declare_attackers', attacks: attacks.map(([attacker, target]) => ({ attacker, target })) } } as Action);
  return settle(s, { declare_blockers: (p) => ({ kind: 'declare_blockers', blocks: blocks.filter(([b]) => (p as { blockers: string[] }).blockers.includes(b)).map(([blocker, attacker]) => ({ blocker, attacker })) }), ...replies }, (x) => until_(x) && !x.pending && !x.stack.length);
};
/** The keywords it has now. */
export const legalKeywords = (g: GameState, id: string): string[] => chars(g, g.objects[id]!).keywords.map((k) => k.id);
export const player = (p: string) => ({ kind: 'player', player: p });
export const walker = (id: string) => ({ kind: 'planeswalker', object: id });
