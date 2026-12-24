import { describe, expect, it } from 'vitest';
import type { ChoiceAnswer, GameState, Target } from '../src/index.js';
import { act, give, makeCard, start, toStep } from './helpers.js';

// "Reveal cards from the top of your library until you reveal a creature card": a creature turned into whatever comes first
// (December 2026, for the decks that turn Rograkh into Griselbrand).

const CARDS = [
  makeCard({ name: 'Polymorph', type_line: 'Sorcery', mana_cost: '{3}{U}', cmc: 4, oracle_text: "Destroy target creature. It can't be regenerated. Its controller reveals cards from the top of their library until they reveal a creature card. The player puts that card onto the battlefield, then shuffles all other cards revealed this way into their library." }),
  makeCard({ name: 'Transmogrify', type_line: 'Sorcery', mana_cost: '{3}{R}', cmc: 4, oracle_text: "Exile target creature. That creature's controller reveals cards from the top of their library until they reveal a creature card. That player puts that card onto the battlefield, then shuffles the rest into their library." }),
  makeCard({ name: 'Reality Scramble', type_line: 'Sorcery', mana_cost: '{2}{R}{R}', cmc: 4, oracle_text: 'Put target permanent you own on the bottom of your library. Reveal cards from the top of your library until you reveal a card that shares a card type with that permanent. Put that card onto the battlefield and the rest on the bottom of your library in a random order.\nRetrace' }),
  makeCard({ name: 'Chaos Mutation', type_line: 'Instant', mana_cost: '{3}{U}{R}', cmc: 5, oracle_text: 'Exile any number of target creatures controlled by different players. For each creature exiled this way, its controller reveals cards from the top of their library until they reveal a creature card, puts that card onto the battlefield, then puts the rest on the bottom of their library in a random order.' }),
  makeCard({ name: 'Divergent Transformations', type_line: 'Instant', mana_cost: '{6}{R}', cmc: 7, oracle_text: 'Undaunted (This spell costs {1} less to cast for each opponent.)\nExile two target creatures. For each of those creatures, its controller reveals cards from the top of their library until they reveal a creature card, puts that card onto the battlefield, then shuffles the rest into their library.' }),
  makeCard({ name: 'Lukka, Coppercoat Outcast', type_line: 'Legendary Planeswalker — Lukka', mana_cost: '{3}{R}{R}', cmc: 5, loyalty: '5', oracle_text: '−2: Exile target creature you control, then reveal cards from the top of your library until you reveal a creature card with greater mana value. Put that card onto the battlefield and the rest on the bottom of your library in a random order.' }),
  makeCard({ name: 'Proteus Staff', type_line: 'Artifact', mana_cost: '{3}', cmc: 3, oracle_text: "{2}{U}, {T}: Put target creature on the bottom of its owner's library. That creature's controller reveals cards from the top of their library until they reveal a creature card. The player puts that card onto the battlefield and the rest on the bottom of their library in any order. Activate only as a sorcery." }),
  makeCard({ name: 'Shallow Grave', type_line: 'Instant', mana_cost: '{1}{B}', cmc: 2, oracle_text: 'Return the top creature card of your graveyard to the battlefield. That creature gains haste until end of turn. Exile it at the beginning of the next end step.' }),
  // --- helpers ---
  makeCard({ name: 'Demon', type_line: 'Creature — Demon', mana_cost: '{4}{B}{B}{B}{B}', cmc: 8, power: '7', toughness: '7' }),
  makeCard({ name: 'Bear', type_line: 'Creature — Bear', mana_cost: '{1}{G}', cmc: 2, power: '2', toughness: '2' }),
  makeCard({ name: 'Trinket', type_line: 'Artifact', mana_cost: '{0}', cmc: 0 }),
  makeCard({ name: 'Notion', type_line: 'Sorcery', mana_cost: '{0}', cmc: 0, oracle_text: 'You gain 1 life.' }),
];

const obj = (object: string): Target => ({ kind: 'object', object });

/** Alice's main phase, with the libraries holding only these cards, from the top. */
const setup = (libraries: Record<string, string[]>): GameState => {
  const g = toStep(start({ extra: CARDS }), 'main1', 'alice');
  for (const p of g.order) for (const id of [...g.zones.library[p]!]) (g.zones.library[p] = g.zones.library[p]!.filter((x) => x !== id)), g.zones.exile.push(id), (g.objects[id]!.zone = 'exile');
  for (const [p, names] of Object.entries(libraries)) for (const n of names) give(g, p, n, 'library');
  return { ...g, players: { ...g.players, alice: { ...g.players.alice!, pool: { W: 20, U: 20, B: 20, R: 20, G: 20, C: 20 } } } };
};
const library = (g: GameState, p: string): string[] => g.zones.library[p]!.map((id) => g.objects[id]!.card);
const board = (g: GameState, p: string): string[] => g.zones.battlefield.filter((id) => g.objects[id]!.controller === p).map((id) => g.objects[id]!.card);
function settle(g: GameState, answer?: (g: GameState) => ChoiceAnswer): GameState {
  for (let i = 0; i < 60 && (g.stack.length || g.pending); i++) g = g.pending ? act(g, { type: 'choose', player: g.pending.player, answer: answer!(g) }) : act(g, { type: 'pass', player: g.priority! });
  return g;
}
const cast = (g: GameState, name: string, targets: Target[][] = []): GameState => settle(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', name, 'hand'), autoTap: true, targets }));

describe('Polymorph and its kind', () => {
  it('Polymorph destroys the creature; the first creature card of its controller comes, the rest is shuffled in', () => {
    const g = setup({ alice: ['Notion', 'Trinket', 'Notion', 'Demon', 'Bear'] });
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const after = cast(g, 'Polymorph', [[obj(bear)]]);
    expect(after.objects[bear]!.zone).toBe('graveyard');
    expect(board(after, 'alice')).toEqual(['Demon']);
    expect(library(after, 'alice').sort()).toEqual(['Bear', 'Notion', 'Notion', 'Trinket']);
  });

  it("an opponent's creature gives that opponent the next one", () => {
    const g = setup({ alice: ['Demon'], bob: ['Notion', 'Bear'] });
    const bear = give(g, 'bob', 'Bear', 'battlefield');
    const after = cast(g, 'Transmogrify', [[obj(bear)]]);
    expect(after.objects[bear]!.zone).toBe('exile');
    expect(board(after, 'bob')).toEqual(['Bear']);
    expect(board(after, 'alice')).toEqual([]);
    expect(library(after, 'alice')).toEqual(['Demon']);
  });

  it('a creature stolen from an opponent is replaced from the library of who controlled it', () => {
    const g = setup({ alice: ['Notion', 'Demon'], bob: ['Bear'] });
    const bear = give(g, 'bob', 'Bear', 'battlefield');
    g.objects[bear]!.controller = 'alice';
    g.objects[bear]!.baseController = 'alice';
    const after = cast(g, 'Polymorph', [[obj(bear)]]);
    expect(board(after, 'alice')).toEqual(['Demon']);
  });

  it('nothing happens when the creature is gone', () => {
    let g = setup({ alice: ['Demon'] });
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    g = act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Polymorph', 'hand'), autoTap: true, targets: [[obj(bear)]] });
    g.objects[bear]!.zcc += 1;
    expect(library(settle(g), 'alice')).toEqual(['Demon']);
  });

  it('Reality Scramble looks for what the permanent was: an artifact finds an artifact, a creature a creature', () => {
    const g = setup({ alice: ['Notion', 'Demon', 'Trinket', 'Notion'] });
    const trinket = give(g, 'alice', 'Trinket', 'battlefield');
    const after = cast(g, 'Reality Scramble', [[obj(trinket)]]);
    expect(board(after, 'alice')).toEqual(['Trinket']);
    // The one card not looked at is on top now; the two before the hit went under it, and the old Trinket was on the bottom already.
    expect(library(after, 'alice')[0]).toBe('Notion');
    expect(library(after, 'alice')).toHaveLength(4);
    const h = setup({ alice: ['Trinket', 'Notion', 'Demon'] });
    const bear = give(h, 'alice', 'Bear', 'battlefield');
    expect(board(cast(h, 'Reality Scramble', [[obj(bear)]]), 'alice')).toEqual(['Demon']);
  });

  it('Reality Scramble finds the creature it put on the bottom if there is no other', () => {
    const g = setup({ alice: ['Notion', 'Notion'] });
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const after = cast(g, 'Reality Scramble', [[obj(bear)]]);
    expect(board(after, 'alice')).toEqual(['Bear']);
  });

  it('Chaos Mutation: one creature each, of different players, and each gets another', () => {
    const g = setup({ alice: ['Demon', 'Notion'], bob: ['Notion', 'Demon'] });
    const mine = give(g, 'alice', 'Bear', 'battlefield');
    const theirs = give(g, 'bob', 'Bear', 'battlefield');
    const more = give(g, 'bob', 'Bear', 'battlefield');
    expect(() => cast(structuredClone(g), 'Chaos Mutation', [[obj(theirs), obj(more)]])).toThrow();
    const after = cast(g, 'Chaos Mutation', [[obj(mine), obj(theirs)]]);
    expect(board(after, 'alice')).toEqual(['Demon']);
    expect(board(after, 'bob').sort()).toEqual(['Bear', 'Demon']);
  });

  it('Divergent Transformations needs two creatures, costs {1} less for each opponent, and gives each controller one', () => {
    const g = setup({ alice: ['Notion', 'Demon'], bob: ['Demon', 'Notion'] });
    const mine = give(g, 'alice', 'Bear', 'battlefield');
    expect(() => cast(structuredClone(g), 'Divergent Transformations', [[obj(mine)]])).toThrow();
    const theirs = give(g, 'bob', 'Bear', 'battlefield');
    const spent = (h: GameState) => Object.values(h.players.alice!.pool).reduce((a, b) => a + b, 0);
    const before = spent(g);
    const after = cast(g, 'Divergent Transformations', [[obj(mine), obj(theirs)]]);
    expect(before - spent(after)).toBe(7 - (g.order.length - 1));
    expect(board(after, 'alice')).toEqual(['Demon']);
    expect(board(after, 'bob')).toEqual(['Demon']);
  });

  it('Divergent Transformations on two creatures of one player: twice', () => {
    const g = setup({ alice: ['Demon', 'Notion', 'Bear'] });
    const two = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Bear', 'battlefield')];
    expect(board(cast(g, 'Divergent Transformations', [two.map(obj)]), 'alice').sort()).toEqual(['Bear', 'Demon']);
  });

  it('Lukka passes over creatures that cost no more', () => {
    let g = setup({ alice: ['Bear', 'Notion', 'Demon'] });
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const lukka = give(g, 'alice', 'Lukka, Coppercoat Outcast', 'battlefield');
    g.objects[lukka]!.counters = { loyalty: 5 };
    g = settle(act(g, { type: 'activate', player: 'alice', object: lukka, ability: 0, targets: [[obj(bear)]] }));
    expect(board(g, 'alice').sort()).toEqual(['Demon', 'Lukka, Coppercoat Outcast']);
    expect(library(g, 'alice').sort()).toEqual(['Bear', 'Notion']);
  });

  it('Proteus Staff: the creature goes to the bottom, and the rest follows it in the order its controller likes', () => {
    let g = setup({ alice: ['Notion', 'Trinket', 'Demon', 'Notion'] });
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const staff = give(g, 'alice', 'Proteus Staff', 'battlefield');
    const [first, second] = g.zones.library.alice!;
    g = settle(act(g, { type: 'activate', player: 'alice', object: staff, ability: 0, autoTap: true, targets: [[obj(bear)]] }), () => ({ kind: 'choose_objects', objects: [second!, first!] }));
    expect(board(g, 'alice').sort()).toEqual(['Demon', 'Proteus Staff']);
    expect(library(g, 'alice')).toEqual(['Notion', 'Bear', 'Trinket', 'Notion']);
  });

  it('Shallow Grave takes the creature card put there last, gives it haste, and exiles that one', () => {
    let g = setup({ alice: ['Notion'] });
    const bear = give(g, 'alice', 'Bear', 'graveyard');
    const demon = give(g, 'alice', 'Demon', 'graveyard');
    give(g, 'alice', 'Notion', 'graveyard');
    g = cast(g, 'Shallow Grave');
    expect(g.objects[demon]!.zone).toBe('battlefield');
    expect(g.objects[bear]!.zone).toBe('graveyard');
    g = settle(toStep(g, 'end', 'alice'));
    expect(g.objects[demon]!.zone).toBe('exile');
    expect(g.objects[bear]!.zone).toBe('graveyard');
  });
});
