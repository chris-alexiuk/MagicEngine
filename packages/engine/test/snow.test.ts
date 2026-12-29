import { describe, expect, it } from 'vitest';
import { chars, legalActions, power, toughness, type Action, type GameState } from '../src/index.js';
import { act, give, makeCard } from './helpers.js';
import { on, settle } from './cedh.js';
import { cast, DISCARD, game, lands, tap, zone, type Kinds } from './printed.js';

/** CR 107.4h: {S} is paid with one mana of any type from a snow source. The cards as printed. */
const calm: Kinds = { ...DISCARD, declare_attackers: { kind: 'declare_attackers', attacks: [] }, declare_blockers: { kind: 'declare_blockers', blocks: [] } };
const until = (g: GameState, player: string, step: string): GameState => settle(g, calm, (x) => x.active === player && x.step === step && !x.pending && !x.stack.length);
const SNOW = ['Snow-Covered Forest', 'Snow-Covered Island'];
const offers = (g: GameState, type: string, object: string) => legalActions(g, 'alice').some((a) => a.type === type && 'object' in a && a.object === object);
const nth = (g: GameState, object: string, ability: number) => settle(act(g, { type: 'activate', player: 'alice', object, ability, autoTap: true } as Action));
const tapped = (g: GameState, ids: string[]) => ids.filter((x) => g.objects[x]!.tapped).length;

describe('snow mana (CR 107.4h)', () => {
  it('Icehide Golem: one mana from a snow land, and from nothing else', () => {
    const start = game(['Icehide Golem', ...SNOW]);
    const golem = give(start, 'alice', 'Icehide Golem', 'hand');
    lands(start, 'alice', 3);
    expect(offers(start, 'cast', golem)).toBe(false);
    expect(() => cast(start, 'alice', golem)).toThrow();
    const snow = give(start, 'alice', 'Snow-Covered Forest', 'battlefield');
    expect(offers(start, 'cast', golem)).toBe(true);
    const g = settle(cast(start, 'alice', golem));
    expect([zone(g, golem), g.objects[snow]!.tapped]).toEqual(['battlefield', true]);
  });

  it('is paid from the pool only with what a snow source made', () => {
    let g = game(['Icehide Golem', ...SNOW]);
    const [first, second] = [give(g, 'alice', 'Icehide Golem', 'hand'), give(g, 'alice', 'Icehide Golem', 'hand')];
    const [forest] = lands(g, 'alice', 1);
    const snow = give(g, 'alice', 'Snow-Covered Forest', 'battlefield');
    g = tap(g, 'alice', forest!);
    expect(() => act(g, { type: 'cast', player: 'alice', object: first } as Action)).toThrow();
    g = tap(g, 'alice', snow);
    g = settle(act(g, { type: 'cast', player: 'alice', object: first } as Action));
    expect(zone(g, first)).toBe('battlefield');
    // The Forest's {G} is still there, and doesn't pay for the other.
    expect(() => act(g, { type: 'cast', player: 'alice', object: second } as Action)).toThrow();
  });

  it('Faceless Haven: three other snow lands make it a 4/3 with every creature type until the turn ends', () => {
    let g = game(['Faceless Haven', ...SNOW]);
    const haven = give(g, 'alice', 'Faceless Haven', 'battlefield');
    const snow = lands(g, 'alice', 2, 'Snow-Covered Forest');
    lands(g, 'alice', 4);
    snow.push(give(g, 'alice', 'Snow-Covered Island', 'battlefield'));
    g = nth(g, haven, 0);
    const c = chars(g, g.objects[haven]!);
    expect([...c.types].sort()).toEqual(['Creature', 'Land']);
    expect([power(g, g.objects[haven]!), toughness(g, g.objects[haven]!)]).toEqual([4, 3]);
    expect(c.keywords.map((x) => x.id)).toContain('vigilance');
    expect(c.subtypes).toContain('Goblin');
    expect([tapped(g, snow), g.objects[haven]!.tapped]).toEqual([3, false]);
    expect(chars(until(g, 'bob', 'main1'), g.objects[haven]!).types).toContain('Land');
    expect(chars(until(g, 'bob', 'main1'), until(g, 'bob', 'main1').objects[haven]!).types).toEqual(['Land']);
  });

  it('Ascendant Spirit: {S}{S}, then {S}{S}{S} of the Warrior, then {S}{S}{S}{S} of the Angel', () => {
    let g = game(['Ascendant Spirit', ...SNOW]);
    const spirit = give(g, 'alice', 'Ascendant Spirit', 'battlefield');
    lands(g, 'alice', 9, 'Snow-Covered Island');
    const is = (x: GameState) => [power(x, x.objects[spirit]!), toughness(x, x.objects[spirit]!), ...chars(x, x.objects[spirit]!).subtypes].join(' ');
    g = nth(g, spirit, 0);
    expect(is(g)).toBe('2 3 Spirit Warrior');
    g = nth(g, spirit, 1);
    expect([is(g), g.objects[spirit]!.counters]).toEqual(['4 4 Spirit Warrior Angel', { flying: 1 }]);
    g = nth(g, spirit, 2);
    expect(g.objects[spirit]!.counters).toEqual({ flying: 1, '+1/+1': 2 });
    expect(offers(g, 'activate', spirit)).toBe(false);
  });

  it('{U}{S}: the one source of blue is kept for {U}', () => {
    const spell = makeCard({ name: 'Cold Snap Test', type_line: 'Sorcery', mana_cost: '{U}{S}', oracle_text: 'You gain 1 life.' });
    let g = game([spell, ...SNOW]);
    const id = give(g, 'alice', 'Cold Snap Test', 'hand');
    lands(g, 'alice', 2, 'Snow-Covered Forest');
    const island = give(g, 'alice', 'Snow-Covered Island', 'battlefield');
    g = settle(cast(g, 'alice', id));
    expect([g.players.alice!.life, g.objects[island]!.tapped]).toEqual([(game([]).players.alice!.life ?? 0) + 1, true]);
  });

  it('Graven Lore: scry as many as the {S} spent on it', () => {
    let g = game(['Graven Lore', ...SNOW]);
    const lore = give(g, 'alice', 'Graven Lore', 'hand');
    lands(g, 'alice', 3, 'Snow-Covered Island');
    lands(g, 'alice', 2);
    let seen = -1;
    const hand = g.zones.hand.alice!.length;
    g = settle(cast(g, 'alice', lore), { scry: ((p: { objects: string[] }) => ((seen = p.objects.length), { kind: 'scry', top: p.objects, bottom: [] })) as never });
    expect([seen, g.zones.hand.alice!.length]).toEqual([3, hand - 1 + 3]);
  });

  it("Berg Strider: the permanent stays tapped only if {S} was spent on the Strider", () => {
    for (const snowy of [true, false]) {
      let g = game(['Berg Strider', ...SNOW]);
      const strider = give(g, 'alice', 'Berg Strider', 'hand');
      const bear = give(g, 'bob', 'Ogre', 'battlefield');
      lands(g, 'alice', 5, snowy ? 'Snow-Covered Island' : 'Island');
      g = settle(cast(g, 'alice', strider), { trigger_targets: { kind: 'trigger_targets', targets: [[on(bear)]] } as never });
      expect(g.objects[bear]!.tapped).toBe(true);
      expect(until(g, 'bob', 'main1').objects[bear]!.tapped).toBe(snowy);
    }
  });

  it('Tundra Fumarole: {C} for each {S} spent, kept until the turn ends', () => {
    let g = game(['Tundra Fumarole', 'Snow-Covered Island', makeCard({ name: 'Snow-Covered Mountain', type_line: 'Basic Snow Land — Mountain', oracle_text: '({T}: Add {R}.)' })]);
    const fumarole = give(g, 'alice', 'Tundra Fumarole', 'hand');
    const ogre = give(g, 'bob', 'Ogre', 'battlefield');
    lands(g, 'alice', 2, 'Snow-Covered Mountain');
    lands(g, 'alice', 1, 'Mountain');
    g = settle(cast(g, 'alice', fumarole, { targets: [[on(ogre)]] }));
    const has = (x: GameState) => (x.players.alice!.restricted ?? []).reduce((n, r) => n + (r.color === 'C' ? r.amount : 0), 0) + x.players.alice!.pool.C;
    expect([zone(g, ogre), has(g)]).toEqual(['graveyard', 2]);
    expect(has(until(g, 'alice', 'end'))).toBe(2);
    expect(has(until(g, 'bob', 'main1'))).toBe(0);
  });
});
