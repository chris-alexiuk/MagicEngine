import { readFileSync } from 'node:fs';
import type { CardDef } from '@mtg/schema';
import type { ScryfallCard } from '@mtg/compiler';
import type { ChoiceAnswer, GameState, PlayerId } from '../src/index.js';
import { act, give, makeCard, start, toStep } from './helpers.js';

/**
 * The cards from last year's winning Commander decks that took readers or rules of their own, as printed
 * (test/cedh-cards.json: the Oracle text, so a test of one is a test of the card).
 */
const raw = JSON.parse(readFileSync(new URL('./cedh-cards.json', import.meta.url), 'utf8')) as (Partial<ScryfallCard> & { name: string; type_line: string })[];
export const CEDH: Record<string, CardDef> = Object.fromEntries(raw.map((c) => [c.name, makeCard(c)]));

export const vanilla = (name: string, type_line: string, mana_cost = '{0}', oracle_text = '', more: Partial<ScryfallCard> = {}): CardDef =>
  makeCard({ name, type_line, mana_cost, cmc: [...mana_cost.matchAll(/\{([^}]+)\}/g)].reduce((n, m) => n + (/^\d+$/.test(m[1]!) ? Number(m[1]) : m[1] === 'X' ? 0 : 1), 0), oracle_text, ...(/Creature/.test(type_line) ? { power: '2', toughness: '2' } : {}), ...more });

/** Plain cards most of these tests want something of. */
export const PLAIN = [
  vanilla('Bear', 'Creature — Bear', '{1}{G}'),
  vanilla('Elf', 'Creature — Elf Druid', '{G}', '{T}: Add {G}.', { power: '1', toughness: '1' }),
  vanilla('Rock', 'Artifact', '{2}'),
  vanilla('Big Rock', 'Artifact', '{5}'),
  vanilla('Sol Ring', 'Artifact', '{1}', '{T}: Add {C}{C}.'),
  vanilla('Shock', 'Instant', '{R}', 'Shock deals 2 damage to any target.'),
  vanilla('Insight', 'Sorcery', '{0}', 'Draw a card.'),
  vanilla('Blue Bolt', 'Instant', '{U}', 'Blue Bolt deals 2 damage to any target.'),
  vanilla('Counterspell', 'Instant', '{U}{U}', 'Counter target spell.'),
  vanilla('Walker', 'Legendary Planeswalker — Jace', '{3}', '+1: Draw a card.', { loyalty: '3' }),
  vanilla('Island', 'Basic Land — Island', '', '({T}: Add {U}.)'),
  vanilla('Tomb', 'Land', '', '{T}: Add {C}{C}. Tomb deals 2 damage to you.'),
];

type Pending = NonNullable<GameState['pending']>;
export type Reply = ChoiceAnswer | ((p: Pending, g: GameState) => ChoiceAnswer);

/** A game at `player`'s main phase, with these cards to be had. */
export function table(cards: (string | CardDef)[], opts: { players?: number; player?: PlayerId } = {}): GameState {
  const extra = [...PLAIN, ...cards.map((c) => (typeof c === 'string' ? CEDH[c]! : c))];
  return toStep(start({ extra, players: opts.players ?? 2 }), 'main1', opts.player ?? 'alice');
}

/** Everybody passes and the questions are answered, by kind, until the stack is empty. A kind asked for that has no answer stops the test. */
export function settle(g: GameState, replies: Partial<Record<Pending['kind'], Reply | Reply[]>> = {}, until: (g: GameState) => boolean = (s) => !s.stack.length && !s.pending): GameState {
  const queues = Object.fromEntries(Object.entries(replies).map(([k, v]) => [k, Array.isArray(v) ? [...v] : v])) as Record<string, Reply | Reply[]>;
  for (let i = 0; i < 200 && !until(g); i++) {
    if (!g.pending) {
      g = act(g, { type: 'pass', player: g.priority! });
      continue;
    }
    const p = g.pending;
    const q = queues[p.kind];
    const r = Array.isArray(q) ? q.shift() : q;
    if (!r) throw new Error(`asked for ${p.kind}: ${JSON.stringify(p).slice(0, 400)}`);
    g = act(g, { type: 'choose', player: (p as { player: PlayerId }).player, answer: typeof r === 'function' ? r(p, g) : r } as never);
  }
  return g;
}

export const on = (id: string) => ({ kind: 'object' as const, object: id });
export const at = (player: PlayerId) => ({ kind: 'player' as const, player });
/** Mana put straight into a player's pool. */
export function mana(g: GameState, player: PlayerId, pool: Partial<Record<'W' | 'U' | 'B' | 'R' | 'G' | 'C', number>>): void {
  Object.assign(g.players[player]!.pool, pool);
}
export const zone = (g: GameState, id: string) => g.objects[id]!.zone;
export const tokensOf = (g: GameState, player: PlayerId) => g.zones.battlefield.filter((id) => g.objects[id]!.token && g.objects[id]!.controller === player);
/** Puts these on top of a player's library, the first on top. */
export const onTop = (g: GameState, player: string, ...names: string[]) => names.reverse().map((n) => { const id = give(g, player, n, 'library'); const lib = g.zones.library[player]!; lib.splice(lib.indexOf(id), 1); lib.unshift(id); return id; }).reverse();
export const cast = (g: GameState, player: string, name: string, more: object = {}) => act(g, { type: 'cast', player, object: give(g, player, name, 'hand'), ...more } as never);
