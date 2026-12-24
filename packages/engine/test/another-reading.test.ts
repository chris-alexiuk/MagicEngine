import { describe, expect, it } from 'vitest';
import type { ChoiceAnswer, GameState, Target } from '../src/index.js';
import { act, give, illegal, makeCard, start, toStep } from './helpers.js';

// Every fully automatic card was compared, word by word, with another project's hand-written description of the same card
// (December 2026): what it does and how much, whom it can target, what it waits for, what it counts, what it costs. Where
// the two disagreed the printed text decided. These are the ones this engine had wrong.

const CARDS = [
  makeCard({ name: 'Fury', type_line: 'Creature — Elemental Incarnation', mana_cost: '{3}{R}{R}', cmc: 5, power: '3', toughness: '3', oracle_text: 'Double strike\nWhen this creature enters, it deals 4 damage divided as you choose among any number of target creatures and/or planeswalkers.\nEvoke—Exile a red card from your hand.' }),
  makeCard({ name: 'Forked Bolt', type_line: 'Sorcery', mana_cost: '{R}', cmc: 1, oracle_text: 'Forked Bolt deals 2 damage divided as you choose among one or two targets.' }),
  makeCard({ name: "Urza's Workshop", type_line: "Land — Urza's", mana_cost: '', cmc: 0, oracle_text: "{T}: Add {C}.\nMetalcraft — {T}: Add {C} for each Urza's land you control. Activate only if you control three or more artifacts." }),
  makeCard({ name: 'Quirion Beastcaller', type_line: 'Creature — Dryad Warrior', mana_cost: '{1}{G}', cmc: 2, power: '2', toughness: '2', oracle_text: 'Whenever you cast a creature spell, put a +1/+1 counter on this creature.\nWhen this creature dies, distribute X +1/+1 counters among any number of target creatures you control, where X is the number of +1/+1 counters on this creature.' }),
  // --- helpers ---
  makeCard({ name: "Urza's Yard", type_line: "Land — Urza's", mana_cost: '', cmc: 0, oracle_text: '{T}: Add {C}.' }),
  makeCard({ name: 'Trinket', type_line: 'Artifact', mana_cost: '{0}', cmc: 0 }),
  makeCard({ name: 'Bear', type_line: 'Creature — Bear', mana_cost: '{1}{G}', cmc: 2, power: '2', toughness: '2' }),
  makeCard({ name: 'Undo', type_line: 'Instant', mana_cost: '{0}', cmc: 0, oracle_text: 'Destroy target permanent.' }),
];

const obj = (object: string): Target => ({ kind: 'object', object });
const setup = (): GameState => {
  const g = toStep(start({ extra: CARDS }), 'main1', 'alice');
  return { ...g, players: { ...g.players, alice: { ...g.players.alice!, pool: { W: 20, U: 20, B: 20, R: 20, G: 20, C: 20 } } } };
};
function settle(g: GameState, targets: Target[]): GameState {
  for (let i = 0; i < 60 && (g.stack.length || g.pending); i++) {
    g = g.pending ? act(g, { type: 'choose', player: g.pending.player, answer: { kind: 'trigger_targets', targets: [targets] } as ChoiceAnswer }) : act(g, { type: 'pass', player: g.priority! });
  }
  return g;
}
const cast = (g: GameState, name: string, targets: Target[] = []): GameState => settle(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', name, 'hand'), autoTap: true }), targets);

describe('"among any number of targets" may be none (CR 107.1c, 115.6)', () => {
  it("Fury with nobody else around doesn't have to burn itself", () => {
    const g = cast(setup(), 'Fury');
    const fury = g.zones.battlefield.find((id) => g.objects[id]!.card === 'Fury')!;
    expect(g.objects[fury]).toMatchObject({ zone: 'battlefield', damage: 0 });
  });

  it('Fury divides 4 damage among the targets it does choose', () => {
    const g = setup();
    const bears = [give(g, 'bob', 'Bear', 'battlefield'), give(g, 'bob', 'Bear', 'battlefield')];
    const after = cast(g, 'Fury', bears.map(obj));
    expect(bears.map((b) => after.objects[b]!.zone)).toEqual(['graveyard', 'graveyard']);
  });

  it('Quirion Beastcaller dies with no other creature of yours to put counters on', () => {
    const g = setup();
    const it = give(g, 'alice', 'Quirion Beastcaller', 'battlefield');
    const after = settle(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Undo', 'hand'), targets: [[obj(it)]] }), []);
    expect(after.objects[it]!.zone).toBe('graveyard');
    expect(after.stack).toHaveLength(0);
  });

  it('"among one or two targets" is at least one', () => {
    const g = setup();
    expect(illegal(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Forked Bolt', 'hand'), autoTap: true, targets: [[]] })).toBeTruthy();
  });
});

describe("land types spelled with an apostrophe", () => {
  it("Urza's Workshop counts the Urza's lands", () => {
    let g = setup();
    const shop = give(g, 'alice', "Urza's Workshop", 'battlefield');
    give(g, 'alice', "Urza's Yard", 'battlefield');
    for (let i = 0; i < 3; i++) give(g, 'alice', 'Trinket', 'battlefield');
    const before = g.players.alice!.pool.C;
    g = act(g, { type: 'activate_mana', player: 'alice', object: shop, ability: 1 });
    expect(g.players.alice!.pool.C - before).toBe(2);
  });
});
