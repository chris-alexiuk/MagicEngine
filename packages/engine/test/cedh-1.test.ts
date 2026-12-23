import { describe, expect, it } from 'vitest';
import { apply, legalActions } from '../src/index.js';
import { chars, manaAbilities } from '../src/characteristics.js';
import { act, give, illegal, toStep } from './helpers.js';
import { at, CEDH, mana, on, settle, table, vanilla, zone } from './cedh.js';

const canCast = (g: Parameters<typeof legalActions>[0], player: string, id: string) => legalActions(g, player).some((a) => a.type === 'cast' && a.object === id);

describe('rules in force for a while', () => {
  it("Yawgmoth's Will: lands and spells from the graveyard this turn, and what would go there is exiled", () => {
    let g = table(["Yawgmoth's Will"]);
    const [forest, insight, ring] = ['Forest', 'Insight', 'Sol Ring'].map((n) => give(g, 'alice', n, 'graveyard'));
    expect(canCast(g, 'alice', insight!)).toBe(false);
    mana(g, 'alice', { B: 1, C: 3 });
    const will = give(g, 'alice', "Yawgmoth's Will", 'hand');
    g = settle(act(g, { type: 'cast', player: 'alice', object: will } as never));
    expect(zone(g, will)).toBe('exile');
    expect(legalActions(g, 'alice').some((a) => a.type === 'play_land' && a.object === forest)).toBe(true);
    g = act(g, { type: 'play_land', player: 'alice', object: forest! } as never);
    g = settle(act(g, { type: 'cast', player: 'alice', object: insight! } as never));
    expect(zone(g, insight!)).toBe('exile');
    g = settle(act(g, { type: 'cast', player: 'alice', object: ring! } as never));
    expect(zone(g, ring!)).toBe('battlefield');
    const later = give(g, 'alice', 'Insight', 'graveyard');
    expect(canCast(g, 'alice', later)).toBe(true);
    g = toStep(g, 'main1', 'bob');
    expect(g.zones.command.filter((id) => g.objects[id]!.stands)).toEqual([]);
    const mine = give(g, 'alice', 'Shock', 'hand');
    mana(g, 'alice', { R: 1 });
    g = act(g, { type: 'pass', player: 'bob' });
    g = settle(act(g, { type: 'cast', player: 'alice', object: mine, targets: [[at('bob')]] } as never));
    expect(zone(g, mine)).toBe('graveyard');
  });

  it('Revel in Silence: opponents cast nothing and use no loyalty abilities this turn; the next turn they do', () => {
    let g = table(['Flamescroll Celebrant // Revel in Silence'], { player: 'bob' });
    const walker = give(g, 'bob', 'Walker', 'battlefield');
    g.objects[walker]!.counters.loyalty = 3;
    const insight = give(g, 'bob', 'Insight', 'hand');
    const revel = give(g, 'alice', 'Flamescroll Celebrant // Revel in Silence', 'hand');
    g = act(g, { type: 'pass', player: 'bob' });
    mana(g, 'alice', { W: 2 });
    g = settle(act(g, { type: 'cast', player: 'alice', object: revel, face: 1 } as never));
    expect(zone(g, revel)).toBe('exile');
    expect(illegal(g, { type: 'cast', player: 'bob', object: insight } as never)).toMatch(/can't be cast/);
    expect(legalActions(g, 'bob').some((a) => a.type === 'activate' && a.object === walker)).toBe(false);
    const own = give(g, 'alice', 'Shock', 'hand');
    mana(g, 'alice', { R: 1 });
    g = act(g, { type: 'pass', player: 'bob' });
    expect(canCast(g, 'alice', own)).toBe(true);
    g = toStep(toStep(g, 'main1', 'alice'), 'main1', 'bob');
    expect(canCast(g, 'bob', insight)).toBe(true);
    expect(legalActions(g, 'bob').some((a) => a.type === 'activate' && a.object === walker)).toBe(true);
  });

  it("Ral, Leyline Prodigy's +1: cheaper until your next turn, on everybody's turn between", () => {
    let g = table(['Ral, Monsoon Mage // Ral, Leyline Prodigy', vanilla('Bolt', 'Instant', '{1}{R}', 'Bolt deals 3 damage to any target.')]);
    const ral = give(g, 'alice', 'Ral, Monsoon Mage // Ral, Leyline Prodigy', 'battlefield');
    g.objects[ral]!.face = 1;
    g.objects[ral]!.counters.loyalty = 2;
    g = settle(act(g, { type: 'activate', player: 'alice', object: ral, ability: 0 } as never));
    expect(g.objects[ral]!.counters.loyalty).toBe(3);
    const bolt = give(g, 'alice', 'Bolt', 'hand');
    for (const [who, ok] of [['alice', true], ['bob', true], ['alice', false]] as const) {
      if (g.active !== who || who === 'alice' && !ok) g = toStep(g, 'main1', who);
      const s = structuredClone(g);
      s.players.alice!.pool.R = 1;
      s.priority = 'alice';
      expect(apply(s, { type: 'cast', player: 'alice', object: bolt, targets: [[at('bob')]] } as never).ok).toBe(ok);
      if (!ok) break;
    }
  });

  it("Autumn's Veil: not countered by a blue or black spell, by others yes; creatures that come later are covered too", () => {
    let g = table(["Autumn's Veil", vanilla('Red Counter', 'Instant', '{R}', 'Counter target spell.')]);
    mana(g, 'alice', { G: 1 });
    g = settle(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', "Autumn's Veil", 'hand') } as never));
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    for (const [name, pool, countered] of [['Counterspell', { U: 2 }, false], ['Red Counter', { R: 1 }, true]] as const) {
      let s = structuredClone(g);
      const spell = give(s, 'alice', 'Insight', 'hand');
      s = act(s, { type: 'cast', player: 'alice', object: spell } as never);
      s = act(s, { type: 'pass', player: 'alice' });
      mana(s, 'bob', pool);
      const before = s.zones.library.alice!.length;
      s = settle(act(s, { type: 'cast', player: 'bob', object: give(s, 'bob', name, 'hand'), targets: [[on(spell)]] } as never));
      expect(before - s.zones.library.alice!.length).toBe(countered ? 0 : 1);
    }
    g = act(g, { type: 'pass', player: 'alice' });
    mana(g, 'bob', { U: 1, R: 1 });
    expect(illegal(g, { type: 'cast', player: 'bob', object: give(g, 'bob', 'Blue Bolt', 'hand'), targets: [[on(bear)]] } as never)).toMatch(/target/i);
    expect(apply(g, { type: 'cast', player: 'bob', object: give(g, 'bob', 'Shock', 'hand'), targets: [[on(bear)]] } as never).ok).toBe(true);
  });
});

describe('what spells cost', () => {
  it('Trinisphere: three mana at the least while it is untapped, whatever was taken off, and for a free spell too', () => {
    let g = table(['Trinisphere', vanilla('Discount', 'Artifact', '{0}', 'Spells you cast cost {2} less to cast.')]);
    const tri = give(g, 'bob', 'Trinisphere', 'battlefield');
    give(g, 'alice', 'Discount', 'battlefield');
    const cost = (name: string, pool: Parameters<typeof mana>[2]) => {
      const s = structuredClone(g);
      mana(s, 'alice', pool);
      return apply(s, { type: 'cast', player: 'alice', object: give(s, 'alice', name, 'hand') } as never).ok;
    };
    expect([cost('Insight', { C: 2 }), cost('Insight', { C: 3 }), cost('Big Rock', { C: 2 }), cost('Big Rock', { C: 3 }), cost('Bear', { G: 1, C: 1 }), cost('Bear', { G: 1, C: 2 })]).toEqual([false, true, false, true, false, true]);
    g.objects[tri]!.tapped = true;
    expect(cost('Insight', {})).toBe(true);
  });

  it('Damping Sphere: one more for each spell its caster has cast this turn; a land tapped for two makes {C}', () => {
    let g = table(['Damping Sphere']);
    give(g, 'bob', 'Damping Sphere', 'battlefield');
    g = settle(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Insight', 'hand') } as never));
    const second = give(g, 'alice', 'Insight', 'hand');
    expect(apply(g, { type: 'cast', player: 'alice', object: second } as never).ok).toBe(false);
    const tomb = give(g, 'alice', 'Tomb', 'battlefield');
    const ring = give(g, 'alice', 'Sol Ring', 'battlefield');
    // The planner counts the Tomb for one: Big Rock is {5}, and one more for the spell cast before it.
    expect(apply(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Rock', 'hand'), autoTap: true } as never).ok).toBe(true);
    let s = act(g, { type: 'activate_mana', player: 'alice', object: tomb, ability: 0 } as never);
    expect(s.players.alice!.pool.C).toBe(1);
    expect(s.players.alice!.life).toBe(18);
    s = act(s, { type: 'activate_mana', player: 'alice', object: ring, ability: 0 } as never);
    expect(s.players.alice!.pool.C).toBe(3);
    // Bob has cast nothing this turn: his costs what it says.
    s = act(s, { type: 'pass', player: 'alice' });
    mana(s, 'bob', { R: 1 });
    expect(apply(s, { type: 'cast', player: 'bob', object: give(s, 'bob', 'Shock', 'hand'), targets: [[at('alice')]] } as never).ok).toBe(true);
  });

  it('Disruptor Flute: the named card costs {3} more, and its abilities can’t be used unless they make mana — from a hand neither', () => {
    let g = table(['Disruptor Flute', vanilla('Channel', 'Land', '', '{T}: Add {G}.\nChannel — {1}, Discard this card: Draw a card.')]);
    mana(g, 'alice', { C: 2 });
    g = settle(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Disruptor Flute', 'hand') } as never), { as_enters: { kind: 'as_enters', choice: 'Channel' } as never });
    const card = give(g, 'bob', 'Channel', 'hand');
    const land = give(g, 'bob', 'Channel', 'battlefield');
    g = act(g, { type: 'pass', player: 'alice' });
    mana(g, 'bob', { C: 1 });
    expect(legalActions(g, 'bob').filter((a) => a.type === 'activate' && a.object === card)).toEqual([]);
    expect(apply(g, { type: 'activate', player: 'bob', object: card, ability: 1 } as never).ok).toBe(false);
    expect(apply(g, { type: 'activate_mana', player: 'bob', object: land, ability: 0 } as never).ok).toBe(true);
    let h = table(['Disruptor Flute']);
    const flute = give(h, 'alice', 'Disruptor Flute', 'battlefield');
    h.objects[flute]!.chosen = { cardName: 'Insight' };
    const insight = give(h, 'alice', 'Insight', 'hand');
    mana(h, 'alice', { C: 2 });
    expect(apply(h, { type: 'cast', player: 'alice', object: insight } as never).ok).toBe(false);
    mana(h, 'alice', { C: 3 });
    expect(apply(h, { type: 'cast', player: 'alice', object: insight } as never).ok).toBe(true);
  });

  it('Lavinia, Azorius Renegade: no noncreature spell of greater mana value than the caster’s own lands', () => {
    const g = table(['Lavinia, Azorius Renegade']);
    give(g, 'bob', 'Lavinia, Azorius Renegade', 'battlefield');
    for (let i = 0; i < 4; i++) give(g, 'bob', 'Forest', 'battlefield');
    for (let i = 0; i < 2; i++) give(g, 'alice', 'Forest', 'battlefield');
    mana(g, 'alice', { C: 5, G: 1 });
    const ok = (name: string) => apply(g, { type: 'cast', player: 'alice', object: give(g, 'alice', name, 'hand') } as never).ok;
    expect([ok('Rock'), ok('Big Rock'), ok('Bear')]).toEqual([true, false, true]);
  });
});

describe('names, types and lands', () => {
  it('Petrified Hamlet: a land card name as it enters; those lands make only mana', () => {
    let g = table(['Petrified Hamlet', vanilla('Strip', 'Land', '', '{T}, Sacrifice Strip: Destroy target land.')]);
    const strip = give(g, 'bob', 'Strip', 'battlefield');
    const forest = give(g, 'alice', 'Forest', 'battlefield');
    const hamlet = give(g, 'alice', 'Petrified Hamlet', 'hand');
    g = act(g, { type: 'play_land', player: 'alice', object: hamlet } as never);
    g = settle(g, {
      choose_option: (p) => {
        expect((p as { options: string[] }).options).toContain('Forest');
        expect((p as { options: string[] }).options).not.toContain('Bear');
        return { kind: 'choose_option', choice: 'Strip' } as never;
      },
    });
    g = act(g, { type: 'pass', player: 'alice' });
    expect(apply(g, { type: 'activate', player: 'bob', object: strip, ability: 0, targets: [[on(forest)]] } as never).ok).toBe(false);
    expect(manaAbilities(g, g.objects[strip]!)).toHaveLength(1);
    expect(manaAbilities(g, g.objects[hamlet]!)).toHaveLength(1);
  });

  it('Thran Portal: the chosen basic land type’s mana, for 1 life each time', () => {
    let g = table(['Thran Portal']);
    const portal = give(g, 'alice', 'Thran Portal', 'hand');
    g = act(g, { type: 'play_land', player: 'alice', object: portal } as never);
    g = settle(g, { as_enters: { kind: 'as_enters', choice: 'Swamp' } as never });
    expect(g.objects[portal]!.tapped).toBe(false);
    expect(chars(g, g.objects[portal]!).subtypes).toEqual(expect.arrayContaining(['Gate', 'Swamp']));
    const s = act(g, { type: 'activate_mana', player: 'alice', object: portal, ability: 0 } as never);
    expect([s.players.alice!.pool.B, s.players.alice!.life]).toEqual([1, 19]);
    // Tapped for a spell by the engine's own plan: the life is paid too.
    const t = act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Sol Ring', 'hand'), autoTap: true } as never);
    expect([t.players.alice!.life, t.objects[portal]!.tapped]).toEqual([19, true]);
  });

  it('Lifecraft Engine: Vehicle creatures are of the chosen type too, and that type gets +1/+1 (not the Engine)', () => {
    let g = table(['Lifecraft Engine', vanilla('Copter', 'Artifact — Vehicle', '{2}', 'Crew 1', { power: '3', toughness: '3' })]);
    mana(g, 'alice', { C: 3 });
    const engine = give(g, 'alice', 'Lifecraft Engine', 'hand');
    g = settle(act(g, { type: 'cast', player: 'alice', object: engine } as never), { as_enters: { kind: 'as_enters', choice: 'Bear' } as never });
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const crew = give(g, 'alice', 'Elf', 'battlefield');
    const copter = give(g, 'alice', 'Copter', 'battlefield');
    expect(chars(g, g.objects[copter]!).subtypes).not.toContain('Bear');
    g = settle(act(g, { type: 'activate', player: 'alice', object: copter, ability: 0, costs: { crew: [crew] } } as never));
    expect([chars(g, g.objects[copter]!).subtypes.includes('Bear'), chars(g, g.objects[copter]!).power, chars(g, g.objects[bear]!).power]).toEqual([true, 4, 3]);
  });

  it('Encroaching Mycosynth: nonland permanents, permanent spells and cards you own are artifacts too', () => {
    let g = table(['Encroaching Mycosynth', vanilla('Foundry', 'Artifact', '{0}', 'Artifact spells you cast cost {1} less to cast.')]);
    give(g, 'alice', 'Encroaching Mycosynth', 'battlefield');
    give(g, 'alice', 'Foundry', 'battlefield');
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const forest = give(g, 'alice', 'Forest', 'battlefield');
    const theirs = give(g, 'bob', 'Bear', 'battlefield');
    const inHand = give(g, 'alice', 'Bear', 'hand');
    const shock = give(g, 'alice', 'Shock', 'hand');
    const types = (id: string) => chars(g, g.objects[id]!).types.includes('Artifact');
    expect([bear, forest, theirs, inHand, shock].map(types)).toEqual([true, false, false, true, false]);
    mana(g, 'alice', { G: 1 });
    g = act(g, { type: 'cast', player: 'alice', object: inHand } as never);
    expect(types(inHand)).toBe(true);
  });

  it('Partner—Friends forever is a keyword like the other partners', () => {
    expect(CEDH['Bjorna, Nightfall Alchemist']!.automation).toBe('full');
    expect(CEDH['Bjorna, Nightfall Alchemist']!.faces[0]!.keywords).toContainEqual({ id: 'partner', text: 'Friends forever' });
  });
});
