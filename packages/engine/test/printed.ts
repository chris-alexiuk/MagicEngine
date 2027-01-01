import { readFileSync } from 'node:fs';
import type { CardDef } from '@mtg/schema';
import { linkNamed, registerPoolSubtypes, type ScryfallCard } from '@mtg/compiler';
import { legalActions, type Action, type GameState, type PlayerId } from '../src/index.js';
import { act, give, makeCard, start, toStep } from './helpers.js';
import { PLAIN, settle, vanilla, type Reply } from './cedh.js';

/** For tests of cards as they are printed (one-by-one-cards.json: their texts), and the plain cards they are played with. */
export const raw = JSON.parse(readFileSync(new URL('./one-by-one-cards.json', import.meta.url), 'utf8')) as (Partial<ScryfallCard> & { name: string; type_line: string })[];
registerPoolSubtypes(raw.map((c) => c.type_line));
export const CARD: Record<string, CardDef> = Object.fromEntries(raw.map((c) => [c.name, makeCard(c)]));
// What makes cards by name carries them, as in the pool. (Here, before any game is made with these: a game freezes its cards.)
linkNamed(Object.values(CARD));
/** The same card, cast for nothing. */
export const free = (name: string): CardDef => makeCard({ ...raw.find((c) => c.name === name)!, mana_cost: '{0}' });

export const MORE = [
  vanilla('Giant', 'Creature — Giant', '{4}{R}', '', { power: '5', toughness: '5' }),
  vanilla('Ogre', 'Creature — Ogre', '{2}{R}', '', { power: '3', toughness: '3' }),
  vanilla('Cat', 'Creature — Cat', '{W}', '', { power: '1', toughness: '1' }),
  vanilla('Legend', 'Legendary Creature — Human', '{R}{W}', '', { power: '2', toughness: '2' }),
  vanilla('Sword', 'Artifact — Equipment', '{1}', 'Equipped creature gets +1/+0.\nEquip {1}'),
  vanilla('Shrine', 'Enchantment', '{1}{W}'),
  vanilla('Treasure Maker', 'Sorcery', '{0}', 'Create a Treasure token.'),
  vanilla('Free Draw', 'Instant', '{0}', 'Draw a card.'),
  vanilla('Pain', 'Sorcery', '{0}', 'Pain deals 3 damage to any target.'),
  vanilla('Edict', 'Sorcery', '{0}', 'Each player sacrifices a creature.'),
  vanilla('Red Card', 'Instant', '{R}', 'Red Card deals 2 damage to any target.'),
  vanilla('Mountain', 'Basic Land — Mountain', '', '({T}: Add {R}.)'),
  vanilla('Costly', 'Sorcery', '{3}', 'You gain 5 life.'),
];
export type Kinds = Partial<Record<NonNullable<GameState['pending']>['kind'], Reply | Reply[]>>;

export const game = (names: (string | CardDef)[], opts: { players?: number } = {}): GameState =>
  toStep(start({ extra: [...PLAIN, ...MORE, ...names.map((n) => (typeof n === 'string' ? CARD[n]! : n))], players: opts.players ?? 2 }), 'main1', 'alice');
/** These cards on top of a library, the first one topmost. */
export const onTop = (g: GameState, player: PlayerId, ...names: string[]): string[] => {
  const ids = names.map((n) => give(g, player, n, 'library'));
  g.zones.library[player] = [...ids, ...g.zones.library[player]!.filter((x) => !ids.includes(x))];
  return ids;
};
export const cast = (g: GameState, player: PlayerId, object: string, more: object = {}): GameState => act(g, { type: 'cast', player, object, autoTap: true, ...more } as Action);
export const lands = (g: GameState, player: PlayerId, n: number, name = 'Forest'): string[] => Array.from({ length: n }, () => give(g, player, name, 'battlefield'));
/** Its activated ability that says this, as it is offered. */
export const use = (g: GameState, player: PlayerId, object: string, says: RegExp, more: object = {}): GameState => {
  const o = g.objects[object]!;
  const all = g.cards[o.card]!.faces[o.face ?? 0]!.abilities.filter((a) => a.kind === 'activated' && !a.mana);
  const found = legalActions(g, player).find((a) => a.type === 'activate' && a.object === object && says.test(all[a.ability ?? 0]?.text ?? ''));
  if (!found) throw new Error(`not offered: ${says}`);
  return act(g, { ...found, ...more } as Action);
};
export const tap = (g: GameState, player: PlayerId, object: string, more: object = {}): GameState => act(g, { type: 'activate_mana', player, object, ability: 0, ...more } as Action);
export const zone = (g: GameState, id: string) => g.objects[id]?.zone;
export const tokens = (g: GameState, player: PlayerId, name: string) => g.zones.battlefield.filter((x) => g.objects[x]!.controller === player && g.objects[x]!.token && g.cards[g.objects[x]!.card]!.name.startsWith(name));
export const pickNamed = (...names: string[]): Extract<Reply, (...a: never[]) => unknown> => (p, g) => {
  const c = (p as { candidates: string[] }).candidates;
  return { kind: 'choose_objects', objects: names.map((n) => c.find((x) => g.cards[g.objects[x]!.card]!.name === n)!).filter(Boolean) };
};
export const yes: Kinds = { cast_free: { kind: 'cast_free', cast: true }, may: { kind: 'may', yes: true } };
export const no: Kinds = { cast_free: { kind: 'cast_free', cast: false }, may: { kind: 'may', yes: false } };
/** `attackers` attack `player` and nobody blocks: on to the damage and what it triggers. */
export const DISCARD: Kinds = { discard_to_hand_size: (p, g) => ({ kind: 'discard_to_hand_size', objects: g.zones.hand[p.player as PlayerId]!.slice(0, (p as { count: number }).count) }) };
export const hit = (g: GameState, player: PlayerId, attackers: string[], replies: Kinds = {}): GameState => {
  let s = settle(g, replies, (x) => x.pending?.kind === 'declare_attackers');
  s = act(s, { type: 'choose', player: s.pending!.player as PlayerId, answer: { kind: 'declare_attackers', attacks: attackers.map((attacker) => ({ attacker, target: { kind: 'player', player } })) } } as Action);
  const none: Reply = { kind: 'declare_blockers', blocks: [] };
  return settle(s, { declare_blockers: none, ...replies }, (x) => x.step === 'main2' || (x.step === 'combat_damage' && !x.stack.length && !x.pending));
};
