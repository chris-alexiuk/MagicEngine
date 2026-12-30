import { describe, expect, it } from 'vitest';
import { legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { on, settle } from './cedh.js';
import { cast, game, lands, zone, type Kinds } from './printed.js';
import { field, life, mana, until } from './scenes.js';

/** What is paid instead of a mana cost (CR 118.9): for this spell, or for every spell a player casts. */
const offers = (g: GameState, object: string, p = 'alice') => legalActions(g, p).flatMap((a) => (a.type === 'cast' && a.object === object ? [a] : []));
/** Cast the way it is offered, with what would pay for it. */
const castAs = (g: GameState, object: string, alt: string, more: object = {}, replies: Kinds = {}): GameState => settle(act(g, { ...offers(g, object).find((a) => (a.alt ?? a.extras?.[0]) === alt)!, ...more } as Action), replies, (x) => !x.stack.length && !x.pending);
const ways = (g: GameState, object: string, p = 'alice') => [...new Set(offers(g, object, p).map((a) => a.alt ?? 'mana'))].sort();

describe('instead of the mana cost', () => {
  it('Fist of Suns: {W}{U}{B}{R}{G} for any spell', () => {
    let g = game(['Fist of Suns', 'Trench Gorger']);
    const big = give(g, 'alice', 'Trench Gorger', 'hand');
    Object.assign(g.players.alice!.pool, { W: 1, U: 1, B: 1, R: 1, G: 1 });
    expect(ways(g, big)).toEqual([]);
    field(g, 'Fist of Suns');
    const [way] = ways(g, big);
    expect(way).toMatch(/^instead/);
    g = settle(cast(g, 'alice', big, { alt: way }), { may: { kind: 'may', yes: false } });
    expect([zone(g, big), Object.values(g.players.alice!.pool).reduce((a, b) => a + b, 0)]).toEqual(['battlefield', 0]);
  });

  it('Nissa: eight {E} for a permanent spell', () => {
    let g = game(['Nissa, Worldsoul Speaker', 'Trench Gorger', 'Reverent Silence']);
    field(g, 'Nissa, Worldsoul Speaker');
    const [big, sorcery] = [give(g, 'alice', 'Trench Gorger', 'hand'), give(g, 'alice', 'Reverent Silence', 'hand')];
    g.players.alice!.counters = { energy: 7 };
    expect(ways(g, big)).toEqual([]);
    g.players.alice!.counters!.energy = 9;
    expect(ways(g, sorcery)).toEqual([]);
    g = settle(cast(g, 'alice', big, { alt: ways(g, big)[0] }), { may: { kind: 'may', yes: false } });
    expect([zone(g, big), g.players.alice!.counters!.energy]).toEqual(['battlefield', 1]);
  });

  it('Primal Prayers: {E}, and then at any time', () => {
    let g = game(['Primal Prayers']);
    field(g, 'Primal Prayers');
    const [bear, giant] = [give(g, 'alice', 'Bear', 'hand'), give(g, 'alice', 'Giant', 'hand')];
    g = until(g, 'bob', 'main1');
    mana(g, 'alice');
    g.players.alice!.counters = { energy: 1 };
    g = settle(g, {}, (x) => x.priority === 'alice');
    expect([ways(g, bear).length, ways(g, giant)]).toEqual([1, []]);
    g = settle(cast(g, 'alice', bear, { alt: ways(g, bear)[0] }), {});
    expect([zone(g, bear), g.players.alice!.counters!.energy]).toEqual(['battlefield', 0]);
  });

  it('Conspiracy Unraveler: collect evidence 10', () => {
    let g = game(['Conspiracy Unraveler']);
    field(g, 'Conspiracy Unraveler');
    const ogre = give(g, 'alice', 'Ogre', 'hand');
    give(g, 'alice', 'Giant', 'graveyard');
    expect(ways(g, ogre)).toEqual([]);
    give(g, 'alice', 'Giant', 'graveyard');
    const evidence = [...g.zones.graveyard.alice!];
    g = castAs(g, ogre, ways(g, ogre)[0]!);
    expect(zone(g, ogre)).toBe('battlefield');
    expect(evidence.filter((id) => zone(g, id) === 'exile').length).toBe(2);
  });

  it('Invigorate: with a Forest, an opponent of your choice gains 3 life — unless they can’t', () => {
    let g = game(['Invigorate'], { players: 3 });
    const bear = field(g, 'Bear');
    const id = give(g, 'alice', 'Invigorate', 'hand');
    expect(ways(g, id)).toEqual([]);
    lands(g, 'alice', 1);
    g.players.alice!.pool = {} as never;
    for (const l of g.zones.battlefield) if (g.objects[l]!.controller === 'alice' && l !== bear) g.objects[l]!.tapped = true;
    expect(ways(g, id)).toEqual(['alt:bob', 'alt:carol']);
    const before = life(g, 'bob', 'carol');
    g = settle(cast(g, 'alice', id, { alt: 'alt:carol', targets: [[on(bear)]] }), {});
    expect(life(g, 'bob', 'carol').map((n, i) => n - before[i]!)).toEqual([0, 3]);
  });

  it('Reverent Silence: each other player gains 6', () => {
    let g = game(['Reverent Silence'], { players: 3 });
    lands(g, 'alice', 1);
    const id = give(g, 'alice', 'Reverent Silence', 'hand');
    for (const l of g.zones.battlefield) g.objects[l]!.tapped = true;
    const before = life(g, 'alice', 'bob', 'carol');
    g = settle(cast(g, 'alice', id, { alt: 'alt' }), {});
    expect(life(g, 'alice', 'bob', 'carol').map((n, i) => n - before[i]!)).toEqual([0, 6, 6]);
  });

  it('Foil: an Island card and another card', () => {
    let g = game(['Foil']);
    g.zones.hand.alice = [];
    const foil = give(g, 'alice', 'Foil', 'hand');
    const island = give(g, 'alice', 'Island', 'hand');
    const bolt = give(g, 'bob', 'Bear', 'hand');
    g = until(g, 'bob', 'main1');
    mana(g, 'bob');
    g = cast(g, 'bob', bolt);
    g = settle(g, {}, (x) => x.priority === 'alice' && x.stack.length === 1);
    g.players.alice!.pool = {} as never;
    for (const c of g.zones.hand.alice!) if (![foil, island].includes(c)) g.objects[c]!.zone = 'hand';
    g.zones.hand.alice = [foil, island];
    expect(ways(g, foil)).toEqual([]);
    give(g, 'alice', 'Giant', 'hand');
    expect(ways(g, foil)).toEqual(['alt']);
    g = castAs(g, foil, 'alt', { targets: [[on(bolt)]] });
    expect([zone(g, bolt), g.zones.hand.alice!.length]).toEqual(['graveyard', 0]);
  });

  it('Hand of Emrakul: four Eldrazi Spawn, not any Eldrazi', () => {
    const g = game(['Hand of Emrakul']);
    const id = give(g, 'alice', 'Hand of Emrakul', 'hand');
    for (let i = 0; i < 4; i++) field(g, 'Hand of Emrakul');
    expect(ways(g, id)).toEqual([]);
  });

  it("Tegwyll's Scouring: at any time, by tapping three with flying as well", () => {
    let g = game(["Tegwyll's Scouring", 'Keeper of the Lens', 'Windshaper Planetar']);
    const id = give(g, 'alice', "Tegwyll's Scouring", 'hand');
    g = until(g, 'bob', 'main1');
    const angels = [0, 1].map(() => field(g, 'Windshaper Planetar'));
    mana(g);
    g = settle(g, {}, (x) => x.priority === 'alice');
    expect(offers(g, id)).toEqual([]);
    angels.push(field(g, 'Windshaper Planetar'));
    g = act(g, offers(g, id)[0]!);
    expect(angels.map((a) => g.objects[a]!.tapped)).toEqual([true, true, true]);
  });
});
