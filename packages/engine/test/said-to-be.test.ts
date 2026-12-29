import { describe, expect, it } from 'vitest';
import { chars, power, toughness, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { on, settle, vanilla } from './cedh.js';
import { cast, DISCARD, free, game, lands, tokens, use, yes, zone, type Kinds } from './printed.js';

/** Where a dying permanent goes instead, what a returned card is from then on, and what cards are off the battlefield, as printed. */
const calm: Kinds = { ...DISCARD, declare_attackers: { kind: 'declare_attackers', attacks: [] }, declare_blockers: { kind: 'declare_blockers', blocks: [] } };
const until = (g: GameState, player: string, step: string, replies: Kinds = {}): GameState => settle(g, { ...calm, ...replies }, (x) => x.active === player && x.step === step && !x.pending && !x.stack.length);
const mana = (g: GameState, n = 9) => Object.assign(g.players.alice!.pool, { W: n, U: n, B: n, R: n, G: n, C: n });
const spell = (g: GameState, name: string, more: object = {}, replies: Kinds = {}) => settle(cast(g, 'alice', give(g, 'alice', name, 'hand'), more), replies);
const KILL = vanilla('Kill', 'Instant', '{0}', 'Destroy target permanent.');
const MILL = vanilla('Mill', 'Sorcery', '{0}', 'Each player mills a card.');
const what = (g: GameState, id: string) => chars(g, g.objects[id]!);

describe('"those cards" after everything left', () => {
  it('Ghostway: the cards it exiled come back, and no others; what you control by then stays', () => {
    let g = game([free('Ghostway')]);
    const [bear, cat, theirs, old] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Cat', 'battlefield'), give(g, 'bob', 'Bear', 'battlefield'), give(g, 'alice', 'Ogre', 'exile')];
    g = spell(g, 'Ghostway');
    const late = give(g, 'alice', 'Giant', 'battlefield');
    expect([bear, cat, theirs, old].map((x) => zone(g, x))).toEqual(['exile', 'exile', 'battlefield', 'exile']);
    g = until(g, 'bob', 'upkeep');
    expect([bear, cat, theirs, old, late].map((x) => zone(g, x))).toEqual(['battlefield', 'battlefield', 'battlefield', 'exile', 'battlefield']);
    expect(g.objects[late]!.zcc).toBe(0);
  });

  it('Planar Guide: everyone’s, under their owners’ control', () => {
    let g = game(['Planar Guide']);
    const guide = give(g, 'alice', 'Planar Guide', 'battlefield');
    const [mine, theirs] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'bob', 'Ogre', 'battlefield')];
    mana(g);
    g = settle(use(g, 'alice', guide, /Exile all creatures/));
    expect([guide, mine, theirs].map((x) => zone(g, x))).toEqual(['exile', 'exile', 'exile']);
    g = until(g, 'bob', 'upkeep');
    expect([guide, mine, theirs].map((x) => zone(g, x))).toEqual(['exile', 'battlefield', 'battlefield']);
    expect(g.objects[theirs]!.controller).toBe('bob');
  });
});

describe('it would die: somewhere else instead (CR 614)', () => {
  it('Nemata: exiled, and when that happens a Saproling; your own creatures die', () => {
    let g = game(['Nemata, Primeval Warden', KILL]);
    give(g, 'alice', 'Nemata, Primeval Warden', 'battlefield');
    const [mine, theirs] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'bob', 'Bear', 'battlefield')];
    g = spell(g, 'Kill', { targets: [[on(theirs)]] });
    expect([zone(g, theirs), tokens(g, 'alice', 'Saproling').length]).toEqual(['exile', 1]);
    g = spell(g, 'Kill', { targets: [[on(mine)]] });
    expect([zone(g, mine), tokens(g, 'alice', 'Saproling').length]).toEqual(['graveyard', 1]);
  });

  it('Valentin: the Pest is paid for', () => {
    for (const pay of [true, false]) {
      let g = game(['Valentin, Dean of the Vein // Lisette, Dean of the Root', KILL]);
      give(g, 'alice', 'Valentin, Dean of the Vein // Lisette, Dean of the Root', 'battlefield');
      const theirs = give(g, 'bob', 'Bear', 'battlefield');
      mana(g, 2);
      g = spell(g, 'Kill', { targets: [[on(theirs)]] }, { pay: { kind: 'pay', pay } as never });
      expect([zone(g, theirs), tokens(g, 'alice', 'Pest').length]).toEqual(['exile', pay ? 1 : 0]);
    }
  });

  it('Cosmic Intervention: this turn, and each comes back at the next end step', () => {
    let g = game([free('Cosmic Intervention'), KILL]);
    const [bear, sword, theirs] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Sword', 'battlefield'), give(g, 'bob', 'Bear', 'battlefield')];
    g = spell(g, 'Cosmic Intervention');
    for (const x of [bear, sword, theirs]) g = spell(g, 'Kill', { targets: [[on(x)]] });
    expect([bear, sword, theirs].map((x) => zone(g, x))).toEqual(['exile', 'exile', 'graveyard']);
    g = until(g, 'bob', 'upkeep');
    expect([bear, sword, theirs].map((x) => zone(g, x))).toEqual(['battlefield', 'battlefield', 'graveyard']);
    // The next turn it's over.
    g = until(g, 'alice', 'main1');
    g = spell(g, 'Kill', { targets: [[on(bear)]] });
    expect(zone(g, bear)).toBe('graveyard');
  });

  it('Dryad Militant: instants and sorceries, from anywhere; Samurai of the Pale Curtain: every permanent, itself too', () => {
    let g = game(['Dryad Militant', 'Samurai of the Pale Curtain', KILL, MILL]);
    give(g, 'alice', 'Dryad Militant', 'battlefield');
    const top = [give(g, 'alice', 'Pain', 'library'), give(g, 'bob', 'Bear', 'library')];
    g.zones.library.alice = [top[0]!, ...g.zones.library.alice!.filter((x) => x !== top[0])];
    g.zones.library.bob = [top[1]!, ...g.zones.library.bob!.filter((x) => x !== top[1])];
    const mill = give(g, 'alice', 'Mill', 'hand');
    g = settle(cast(g, 'alice', mill));
    expect([mill, ...top].map((x) => zone(g, x))).toEqual(['exile', 'exile', 'graveyard']);
    const samurai = give(g, 'bob', 'Samurai of the Pale Curtain', 'battlefield');
    const sword = give(g, 'alice', 'Sword', 'battlefield');
    g = spell(g, 'Kill', { targets: [[on(sword)]] });
    g = spell(g, 'Kill', { targets: [[on(samurai)]] });
    expect([sword, samurai].map((x) => zone(g, x))).toEqual(['exile', 'exile']);
  });

  it('Valgavoth: a card you didn’t control, into an opponent’s graveyard', () => {
    let g = game(['Valgavoth, Terror Eater', KILL, MILL, vanilla('Steal', 'Sorcery', '{0}', 'Gain control of target creature.')]);
    give(g, 'alice', 'Valgavoth, Terror Eater', 'battlefield');
    const [stolen, theirs, mine] = [give(g, 'bob', 'Bear', 'battlefield'), give(g, 'bob', 'Ogre', 'battlefield'), give(g, 'alice', 'Cat', 'battlefield')];
    g = spell(g, 'Steal', { targets: [[on(stolen)]] });
    const top = give(g, 'bob', 'Bear', 'library');
    g.zones.library.bob = [top, ...g.zones.library.bob!.filter((x) => x !== top)];
    g = spell(g, 'Mill');
    for (const x of [stolen, theirs, mine]) g = spell(g, 'Kill', { targets: [[on(x)]] });
    expect([top, stolen, theirs, mine].map((x) => zone(g, x))).toEqual(['exile', 'graveyard', 'exile', 'graveyard']);
  });

  it('Darigaaz: exiled with three egg counters; Necromancer’s Magemark: back to its owner’s hand', () => {
    let g = game(['Darigaaz Reincarnated', "Necromancer's Magemark", KILL]);
    const darigaaz = give(g, 'alice', 'Darigaaz Reincarnated', 'battlefield');
    const [bear, cat] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Cat', 'battlefield')];
    const mark = give(g, 'alice', "Necromancer's Magemark", 'battlefield');
    g.objects[mark]!.attachedTo = { id: bear, zcc: g.objects[bear]!.zcc };
    for (const x of [darigaaz, bear, cat]) g = spell(g, 'Kill', { targets: [[on(x)]] });
    expect([darigaaz, bear, cat].map((x) => zone(g, x))).toEqual(['exile', 'hand', 'graveyard']);
    expect(g.objects[darigaaz]!.counters.egg).toBe(3);
  });
});

describe('what a returned card is', () => {
  it('Storm of Souls: 1/1 flying Spirits, whatever else they are', () => {
    let g = game([free('Storm of Souls')]);
    const [bear, giant, sword] = [give(g, 'alice', 'Bear', 'graveyard'), give(g, 'alice', 'Giant', 'graveyard'), give(g, 'alice', 'Sword', 'graveyard')];
    const storm = give(g, 'alice', 'Storm of Souls', 'hand');
    g = settle(cast(g, 'alice', storm));
    expect([bear, giant, sword, storm].map((x) => zone(g, x))).toEqual(['battlefield', 'battlefield', 'graveyard', 'exile']);
    expect([power(g, g.objects[giant]!), toughness(g, g.objects[giant]!)]).toEqual([1, 1]);
    expect(what(g, giant).subtypes).toEqual(expect.arrayContaining(['Giant', 'Spirit']));
    expect(what(g, giant).keywords.some((k) => k.id === 'flying')).toBe(true);
  });

  it('Chainer: black, and a Nightmare too; Xu-Ifit: a Skeleton with no abilities', () => {
    let g = game(['Chainer, Dementia Master', 'Xu-Ifit, Osteoharmonist', vanilla('Flyer', 'Creature — Bird', '{1}{W}', 'Flying', { power: '2', toughness: '2' })]);
    const [chainer, xu] = [give(g, 'alice', 'Chainer, Dementia Master', 'battlefield'), give(g, 'alice', 'Xu-Ifit, Osteoharmonist', 'battlefield')];
    const [bear, flyer] = [give(g, 'bob', 'Ogre', 'graveyard'), give(g, 'alice', 'Flyer', 'graveyard')];
    mana(g);
    g = settle(use(g, 'alice', chainer, /Put target creature card/, { targets: [[on(bear)]] }));
    expect(g.objects[bear]).toMatchObject({ zone: 'battlefield', controller: 'alice' });
    expect([...what(g, bear).colors]).toEqual(['B']);
    expect(what(g, bear).subtypes).toEqual(expect.arrayContaining(['Ogre', 'Nightmare']));
    g = settle(use(g, 'alice', xu, /Return target creature card/, { targets: [[on(flyer)]] }));
    expect(what(g, flyer).subtypes).toEqual(expect.arrayContaining(['Bird', 'Skeleton']));
    expect(what(g, flyer).keywords).toEqual([]);
  });

  it('Grave Betrayal: yours at the next end step, with a counter, a black Zombie as well', () => {
    let g = game(['Grave Betrayal', KILL]);
    give(g, 'alice', 'Grave Betrayal', 'battlefield');
    const ogre = give(g, 'bob', 'Ogre', 'battlefield');
    g = spell(g, 'Kill', { targets: [[on(ogre)]] });
    expect(zone(g, ogre)).toBe('graveyard');
    g = until(g, 'bob', 'upkeep');
    expect(g.objects[ogre]).toMatchObject({ zone: 'battlefield', controller: 'alice', counters: { '+1/+1': 1 } });
    expect([...what(g, ogre).colors].sort()).toEqual(['B', 'R']);
    expect(what(g, ogre).subtypes).toEqual(expect.arrayContaining(['Ogre', 'Zombie']));
  });

  it('Otherworldly Escort: a Spirit Detective and nothing else, so it stays dead the second time', () => {
    let g = game(['Otherworldly Escort', KILL]);
    const escort = give(g, 'alice', 'Otherworldly Escort', 'battlefield');
    g = spell(g, 'Kill', { targets: [[on(escort)]] });
    expect(g.objects[escort]).toMatchObject({ zone: 'battlefield', counters: { charge: 4 } });
    expect([...what(g, escort).subtypes].sort()).toEqual(['Detective', 'Spirit']);
    g = spell(g, 'Kill', { targets: [[on(escort)]] });
    expect(zone(g, escort)).toBe('graveyard');
  });

  it('Abuelo’s Awakening: an artifact that is a 1/1 creature with X more', () => {
    let g = game(["Abuelo's Awakening"]);
    const sword = give(g, 'alice', 'Sword', 'graveyard');
    mana(g, 3);
    g = spell(g, "Abuelo's Awakening", { x: 3, targets: [[on(sword)]] });
    expect([power(g, g.objects[sword]!), toughness(g, g.objects[sword]!)]).toEqual([4, 4]);
    expect([...what(g, sword).types].sort()).toEqual(['Artifact', 'Creature']);
  });
});

describe('what cards are off the battlefield (CR 604.1)', () => {
  it('Arcane Adaptation: the chosen type on creatures, creature spells and cards you own — not on theirs, nor on other cards', () => {
    let g = game([free('Arcane Adaptation')]);
    g = spell(g, 'Arcane Adaptation', {}, { as_enters: { kind: 'as_enters', choice: 'Merfolk' } as never });
    const mine = (['battlefield', 'hand', 'graveyard', 'library', 'exile'] as const).map((z) => give(g, 'alice', 'Bear', z));
    const [theirs, sword] = [give(g, 'bob', 'Bear', 'hand'), give(g, 'alice', 'Sword', 'hand')];
    expect(mine.map((x) => what(g, x).subtypes.includes('Merfolk'))).toEqual([true, true, true, true, true]);
    expect([theirs, sword].map((x) => what(g, x).subtypes.includes('Merfolk'))).toEqual([false, false]);
  });

  it('Dune Chanter: your lands and land cards are Deserts', () => {
    const g = game(['Dune Chanter']);
    give(g, 'alice', 'Dune Chanter', 'battlefield');
    const l = [give(g, 'alice', 'Mountain', 'battlefield'), give(g, 'alice', 'Mountain', 'graveyard'), give(g, 'bob', 'Mountain', 'battlefield'), give(g, 'alice', 'Bear', 'graveyard')];
    expect(l.map((x) => what(g, x).subtypes.includes('Desert'))).toEqual([true, true, false, false]);
    expect(what(g, l[0]!).subtypes).toContain('Mountain');
  });

  it('Painter’s Servant: everything is that color too, everywhere; Mycosynth Lattice: nothing has any', () => {
    let g = game([free("Painter's Servant"), 'Mycosynth Lattice']);
    g = spell(g, "Painter's Servant", {}, { as_enters: { kind: 'as_enters', choice: 'U' } as never });
    const l = [give(g, 'alice', 'Ogre', 'battlefield'), give(g, 'bob', 'Ogre', 'library'), give(g, 'bob', 'Mountain', 'graveyard'), give(g, 'alice', 'Sword', 'hand')];
    const colors = () => l.map((x) => [...what(g, x).colors].sort().join(''));
    expect(colors()).toEqual(['RU', 'RU', 'U', 'U']);
    const lattice = give(g, 'alice', 'Mycosynth Lattice', 'battlefield');
    g.objects[lattice]!.timestamp = ++g.clock;
    expect(colors()).toEqual(['', '', '', '']);
    expect(what(g, l[0]!).types).toContain('Artifact');
    expect(what(g, l[1]!).types).not.toContain('Artifact');
  });

  it('Biotransference: creature spells are artifact spells', () => {
    let g = game(['Biotransference', vanilla('Counter Artifact', 'Instant', '{0}', 'Counter target artifact spell.')]);
    give(g, 'alice', 'Biotransference', 'battlefield');
    lands(g, 'alice', 2);
    const bear = give(g, 'alice', 'Bear', 'hand');
    g = cast(g, 'alice', bear);
    expect(what(g, bear).types).toEqual(expect.arrayContaining(['Artifact', 'Creature']));
    const counter = give(g, 'alice', 'Counter Artifact', 'hand');
    g = settle(act(g, { type: 'cast', player: 'alice', object: counter, targets: [[{ kind: 'object', object: bear }]] }), yes);
    expect(zone(g, bear)).toBe('graveyard');
  });
});
