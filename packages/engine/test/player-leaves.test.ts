import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/index.js';
import { checkRules } from '../scripts/lib/rule-checks.js';
import { act, give, makeCard, passRound, start, toStep } from './helpers.js';

/**
 * CR 800.4a: when a player leaves the game, the objects they own leave with them, effects that give them control of
 * something end, and whatever they would still control is exiled. CR 800.4c: so is a permanent that comes back to them
 * later, once the last effect giving it to someone else ends. (A random game found a player's stolen land still in
 * play after they had lost.)
 */
const CARDS = [
  makeCard({ name: 'Annexation', type_line: 'Sorcery', mana_cost: '{0}', oracle_text: 'Gain control of target permanent.' }),
  makeCard({ name: 'Grave Robbery', type_line: 'Sorcery', mana_cost: '{0}', oracle_text: 'Put target creature card from a graveyard onto the battlefield under your control.' }),
  makeCard({ name: 'Leash', type_line: 'Enchantment — Aura', mana_cost: '{0}', oracle_text: 'Enchant creature\nYou control enchanted creature.' }),
];

const lose = (g: GameState, player: string) => {
  g.players[player]!.life = 0;
  return act(g, { type: 'pass', player: g.priority! });
};
const cast = (g: GameState, player: string, card: string, target: string) => passRound(act(g, { type: 'cast', player, object: give(g, player, card, 'hand'), autoTap: true, targets: [[{ kind: 'object', object: target }]] }));

describe('CR 800.4a: what a player who leaves the game controls', () => {
  it('goes back to its controller when they had it through an effect', () => {
    let g = toStep(start({ players: 3, extra: CARDS }), 'main1', 'alice');
    const land = give(g, 'bob', 'Forest', 'battlefield');
    g = cast(g, 'alice', 'Annexation', land);
    expect(g.objects[land]!.controller).toBe('alice');
    g = lose(g, 'alice');
    expect(g.players.alice!.lost).toBe(true);
    expect(g.objects[land]).toMatchObject({ zone: 'battlefield', controller: 'bob' });
    expect(checkRules(g)).toBeNull();
  });

  it('is exiled when they put it onto the battlefield themselves', () => {
    let g = toStep(start({ players: 3, extra: CARDS }), 'main1', 'alice');
    const bears = give(g, 'bob', 'Grizzly Bears', 'graveyard');
    g = cast(g, 'alice', 'Grave Robbery', bears);
    expect(g.objects[bears]).toMatchObject({ zone: 'battlefield', controller: 'alice', owner: 'bob' });
    g = lose(g, 'alice');
    expect(g.objects[bears]!.zone).toBe('exile');
    expect(checkRules(g)).toBeNull();
  });

  it('CR 800.4c: is exiled later, when the effect that gave it to another player ends', () => {
    let g = toStep(start({ players: 4, extra: CARDS }), 'main1', 'alice');
    const bears = give(g, 'bob', 'Grizzly Bears', 'graveyard');
    g = cast(g, 'alice', 'Grave Robbery', bears);
    const leash = give(g, 'carol', 'Leash', 'battlefield');
    g.objects[leash]!.attachedTo = { id: bears, zcc: g.objects[bears]!.zcc };
    g = passRound(g);
    expect(g.objects[bears]!.controller).toBe('carol');
    g = lose(g, 'alice');
    expect(g.objects[bears]).toMatchObject({ zone: 'battlefield', controller: 'carol' });
    expect(checkRules(g)).toBeNull();
    g = lose(g, 'carol');
    expect(g.objects[bears]!.zone).toBe('exile');
    expect(g.over).toBe(false);
    expect(checkRules(g)).toBeNull();
  });
});
