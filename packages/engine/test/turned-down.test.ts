import { describe, expect, it } from 'vitest';
import { chars, legalActions, viewFor, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle } from './cedh.js';
import { game, no, onTop, pickNamed, yes, zone, type Kinds } from './printed.js';
import { calm, field, fight, hand, life, mana, pick, play, player, size, to, until } from './scenes.js';

/** Permanents turned face down by an effect, or put onto the battlefield so, and what is said of them then (CR 708); cards exiled face down (CR 406.3). */
const named = (...names: string[]): Kinds => ({ choose_objects: pickNamed(...names) });
const uses = (g: GameState, object: string, more: object = {}, replies: Kinds = {}): GameState => {
  const found = legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === object);
  if (!found) throw new Error('not offered');
  return settle(act(g, { ...found, ...more } as Action), replies);
};
const up = (g: GameState, object: string, replies: Kinds = {}, who = 'alice'): GameState => settle(act(g, { type: 'turn_face_up', player: who, object, autoTap: true } as Action), replies);
const down = (g: GameState, id: string) => Boolean(g.objects[id]!.faceDown);
const types = (g: GameState, id: string) => [chars(g, g.objects[id]!).types, chars(g, g.objects[id]!).subtypes].flat().sort();
const castable = (g: GameState, object: string, who = 'alice', face?: number) => legalActions(g, who).some((a) => a.type === 'cast' && a.object === object && (face === undefined || (a.face ?? 0) === face));
const sees = (g: GameState, who: string, id: string) => viewFor(g, who).objects[id]?.card === g.objects[id]!.card;
const targets = (...ids: string[]) => ({ targets: [ids.map((object) => ({ kind: 'object', object }))] });

describe('turned face down', () => {
  it('Cyber Conversion: a 2/2 Cyberman artifact creature with nothing else to it, and no way to turn it up (CR 708.2)', () => {
    let g = game(['Cyber Conversion', 'Grinning Demon']);
    const [giant, demon] = [field(g, 'Giant', 'bob'), field(g, 'Grinning Demon')];
    mana(g);
    g = play(g, 'Cyber Conversion', targets(giant));
    expect([size(g, giant), types(g, giant), chars(g, g.objects[giant]!).name, down(g, giant)]).toEqual([[2, 2], ['Artifact', 'Creature', 'Cyberman'], '', true]);
    // Its own morph still turns this one up (CR 702.37e).
    g = play(g, 'Cyber Conversion', targets(demon));
    expect([size(g, demon), legalActions(g, 'alice').some((a) => a.type === 'turn_face_up' && a.object === demon)]).toEqual([[2, 2], true]);
    g = up(g, demon);
    expect([size(g, demon), down(g, demon)]).toEqual([[6, 6], false]);
  });

  it('Wall of Deceit: down for {3}, up for {U}; Obscuring Aether becomes a creature', () => {
    let g = game(['Wall of Deceit', 'Obscuring Aether']);
    const [wall, aether] = [field(g, 'Wall of Deceit'), field(g, 'Obscuring Aether')];
    mana(g);
    g = uses(g, wall);
    expect([size(g, wall), down(g, wall)]).toEqual([[2, 2], true]);
    g = up(g, wall);
    expect([size(g, wall), down(g, wall)]).toEqual([[0, 5], false]);
    g = uses(g, aether);
    expect([size(g, aether), types(g, aether)]).toEqual([[2, 2], ['Creature']]);
  });

  it('Ixidron: every other nontoken creature, and as big as there are of them; a double-faced one stays as it is (CR 712.16)', () => {
    let g = game(['Ixidron']);
    const [giant, cat] = [field(g, 'Giant', 'bob'), field(g, 'Cat')];
    mana(g);
    g = play(g, 'Ixidron');
    const ixidron = g.zones.battlefield.at(-1)!;
    expect([down(g, giant), down(g, cat), down(g, ixidron), size(g, ixidron)]).toEqual([true, true, false, [2, 2]]);
  });

  it('Weaver of Lies and Backslide: only creatures with a morph ability (CR 702.37b)', () => {
    let g = game(['Weaver of Lies', 'Hooded Hydra', 'Backslide', 'Deathmist Raptor']);
    const [weaver, hydra, raptor, giant] = [field(g, 'Weaver of Lies'), field(g, 'Hooded Hydra', 'bob'), field(g, 'Deathmist Raptor', 'bob'), field(g, 'Giant', 'bob')];
    g.objects[hydra]!.counters = { '+1/+1': 1 };
    mana(g);
    g = play(g, 'Backslide', targets(weaver));
    expect(down(g, weaver)).toBe(true);
    g = settle(act(g, { type: 'turn_face_up', player: 'alice', object: weaver, autoTap: true } as Action), {
      trigger_targets: (p) => {
        const c = (p as unknown as { prompts: { candidates: { object: string }[] }[] }).prompts[0]!.candidates;
        expect(c.map((x) => x.object).sort()).toEqual([hydra, raptor].sort());
        return { kind: 'trigger_targets', targets: [c] } as never;
      },
    });
    expect([down(g, hydra), down(g, raptor), down(g, giant), size(g, hydra)]).toEqual([true, true, false, [3, 3]]);
    // Hooded Hydra: five more as it is turned face up (CR 708.8).
    g.active = 'bob';
    mana(g, 'bob');
    g.priority = 'bob';
    g = up(g, hydra, {}, 'bob');
    expect(g.objects[hydra]!.counters!['+1/+1']).toBe(6);
  });

  it('Crowd-Control Warden and Aquamorph Entity: as it enters, or as it is turned face up', () => {
    let g = game(['Crowd-Control Warden', 'Aquamorph Entity', 'Cyber Conversion']);
    field(g, 'Cat');
    field(g, 'Ogre');
    mana(g);
    g = play(g, 'Crowd-Control Warden');
    const warden = g.zones.battlefield.at(-1)!;
    expect(g.objects[warden]!.counters!['+1/+1']).toBe(2);
    g = play(g, 'Aquamorph Entity', {}, pick(/1\/5/));
    const entity = g.zones.battlefield.at(-1)!;
    expect(size(g, entity)).toEqual([1, 5]);
    g = play(g, 'Cyber Conversion', targets(entity));
    expect(size(g, entity)).toEqual([2, 2]);
    g = up(g, entity, pick(/5\/1/));
    expect(size(g, entity)).toEqual([5, 1]);
    g = play(g, 'Cyber Conversion', targets(warden));
    mana(g);
    g = up(g, warden);
    // The two it had, and one for each of three other creatures.
    expect(g.objects[warden]!.counters!['+1/+1']).toBe(5);
  });

  it('Primal Clay: one of three, and a copy of it chooses again (CR 707.5)', () => {
    let g = game(['Primal Clay', 'Clone']);
    mana(g);
    g = play(g, 'Primal Clay', {}, pick(/Wall/));
    const clay = g.zones.battlefield.at(-1)!;
    expect([size(g, clay), types(g, clay), chars(g, g.objects[clay]!).keywords.map((k) => k.id)]).toEqual([[1, 6], ['Artifact', 'Creature', 'Shapeshifter', 'Wall'], ['defender']]);
    g = play(g, 'Clone', {}, { as_enters: { kind: 'as_enters', copy: clay } as never, ...pick(/flying/) });
    const clone = g.zones.battlefield.at(-1)!;
    expect([size(g, clone), chars(g, g.objects[clone]!).keywords.map((k) => k.id).includes('flying')]).toEqual([[2, 2], true]);
  });

  it('Vesuvan Shapeshifter: a copy until it is turned face down, and another when it is turned up again', () => {
    let g = game(['Vesuvan Shapeshifter']);
    const [giant, ogre] = [field(g, 'Giant', 'bob'), field(g, 'Ogre', 'bob')];
    mana(g);
    g = play(g, 'Vesuvan Shapeshifter', {}, { as_enters: { kind: 'as_enters', copy: giant } as never });
    const it = g.zones.battlefield.at(-1)!;
    expect([chars(g, g.objects[it]!).name, size(g, it)]).toEqual(['Giant', [5, 5]]);
    g = until(g, 'bob', 'main1');
    g = until(g, 'alice', 'main1', yes);
    expect([down(g, it), size(g, it)]).toEqual([true, [2, 2]]);
    mana(g);
    g = up(g, it, { as_enters: { kind: 'as_enters', copy: ogre } as never });
    expect([chars(g, g.objects[it]!).name, size(g, it)]).toEqual(['Ogre', [3, 3]]);
    // Copying nothing, it is itself.
    g = until(g, 'bob', 'main1');
    g = until(g, 'alice', 'main1', yes);
    mana(g);
    g = up(g, it, { as_enters: { kind: 'as_enters', copy: null } as never });
    expect(zone(g, it)).toBe('graveyard');
  });
});

describe('put onto the battlefield face down', () => {
  it('Yedora: a Forest and nothing else; its owner’s', () => {
    let g = game(['Yedora, Grave Gardener']);
    field(g, 'Yedora, Grave Gardener');
    const cat = field(g, 'Cat');
    g = play(g, 'Pain', targets(cat), yes);
    expect([zone(g, cat), types(g, cat), down(g, cat)]).toEqual(['battlefield', ['Forest', 'Land'], true]);
    expect(legalActions(g, 'alice').some((a) => a.type === 'activate_mana' && a.object === cat)).toBe(true);
  });

  it('Ashcloud Phoenix, Shorecrasher Elemental, Deathmist Raptor', () => {
    let g = game(['Ashcloud Phoenix', 'Shorecrasher Elemental', 'Deathmist Raptor']);
    const [phoenix, shore] = [field(g, 'Ashcloud Phoenix'), field(g, 'Shorecrasher Elemental')];
    const raptor = give(g, 'alice', 'Deathmist Raptor', 'graveyard');
    mana(g);
    g = play(g, 'Pain', targets(phoenix));
    expect([zone(g, phoenix), down(g, phoenix), size(g, phoenix)]).toEqual(['battlefield', true, [2, 2]]);
    g = uses(g, shore);
    expect([zone(g, shore), down(g, shore)]).toEqual(['battlefield', true]);
    // Turning it up brings the Raptor back, up or down.
    const before = life(g, 'alice', 'bob');
    g = up(g, phoenix, { ...yes, ...pick(/face down/) });
    expect([zone(g, raptor), down(g, raptor)]).toEqual(['battlefield', true]);
    expect(life(g, 'alice', 'bob')).toEqual(before.map((n) => n - 2));
  });

  it('Yarus: a face-down creature that dies comes back and is turned face up', () => {
    let g = game(['Yarus, Roar of the Old Gods', 'Cyber Conversion']);
    field(g, 'Yarus, Roar of the Old Gods');
    const giant = field(g, 'Giant');
    mana(g);
    g = play(g, 'Cyber Conversion', targets(giant));
    g = play(g, 'Pain', targets(giant));
    expect([zone(g, giant), down(g, giant), size(g, giant)]).toEqual(['battlefield', false, [5, 5]]);
  });

  it('Cybership: two cards nobody has seen, under your control', () => {
    let g = game(['Cybership']);
    const ship = field(g, 'Cybership');
    const crew = field(g, 'Giant');
    const [a, b] = onTop(g, 'bob', 'Giant', 'Mountain');
    g = settle(act(g, { type: 'activate', player: 'alice', object: ship, ability: 0, costs: { crew: [crew] } } as Action));
    g = fight(g, [[ship, player('bob')]]);
    expect([a, b].map((x) => [g.objects[x!]!.controller, types(g, x!), size(g, x!)])).toEqual([a, b].map(() => ['alice', ['Artifact', 'Creature', 'Cyberman'], [2, 2]]));
  });
});

describe('what was turned this turn', () => {
  it('Kaust and Oblivious Bookworm', () => {
    let g = game(['Kaust, Eyes of the Glade', 'Oblivious Bookworm', 'Grinning Demon', 'Backslide']);
    field(g, 'Kaust, Eyes of the Glade');
    field(g, 'Oblivious Bookworm');
    const [demon, giant] = [field(g, 'Grinning Demon'), field(g, 'Giant')];
    mana(g);
    g = play(g, 'Backslide', targets(demon));
    g = up(g, demon);
    let n = hand(g);
    g = fight(g, [[demon, player('bob')], [giant, player('bob')]]);
    expect(hand(g)).toBe(n + 1);
    // Turned one up: nothing to discard.
    n = hand(g);
    g = settle(g, { ...calm, ...yes }, (x) => x.step === 'end' && !x.stack.length && !x.pending);
    expect(hand(g)).toBe(n + 1);
    g = until(g, 'bob', 'main1');
    g = until(g, 'alice', 'main2');
    n = hand(g);
    g = settle(g, { ...calm, ...yes, discard: (p, x) => ({ kind: 'discard', objects: x.zones.hand['alice']!.slice(0, 1) }) as never }, (x) => x.step === 'end' && !x.stack.length && !x.pending);
    expect(hand(g)).toBe(n);
  });
});

describe('exiled face down', () => {
  it('Gonti: whoever controls the creature looks, and may play it', () => {
    let g = game(['Gonti, Night Minister'], { players: 3 });
    field(g, 'Gonti, Night Minister');
    const cat = field(g, 'Cat');
    const [ogre] = onTop(g, 'bob', 'Ogre');
    g = fight(g, [[cat, player('bob')]]);
    expect([zone(g, ogre!), sees(g, 'alice', ogre!), sees(g, 'bob', ogre!), sees(g, 'carol', ogre!)]).toEqual(['exile', true, false, false]);
    mana(g);
    expect(castable(g, ogre!)).toBe(true);
  });

  it('Vivien: only as a creature spell; Black Cat: the two exiled, not the other seven', () => {
    let g = game(['Vivien, Champion of the Wilds', 'Black Cat, Cunning Thief']);
    const vivien = field(g, 'Vivien, Champion of the Wilds');
    g.objects[vivien]!.counters = { loyalty: 4 };
    const [cat] = onTop(g, 'alice', 'Cat', 'Pain', 'Mountain');
    const minus = legalActions(g, 'alice').filter((a) => a.type === 'activate' && a.object === vivien).at(-1)!;
    g = settle(act(g, minus as Action), { choose_objects: (p, x) => ((p as { max: number }).max === 1 ? pickNamed('Cat')(p, x) : ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates } as never)) });
    mana(g);
    expect([zone(g, cat!), castable(g, cat!), sees(g, 'bob', cat!)]).toEqual(['exile', true, false]);
    const nine = onTop(g, 'bob', 'Giant', 'Ogre', 'Cat', 'Pain', 'Mountain', 'Mountain', 'Mountain', 'Mountain', 'Mountain');
    g = play(g, 'Black Cat, Cunning Thief', {}, { ...to(player('bob')), ...named('Giant', 'Pain') });
    mana(g);
    expect(nine.map((x) => [zone(g, x), castable(g, x)])).toEqual(nine.map((_, i) => (i === 0 || i === 3 ? ['exile', true] : ['library', false])));
  });

  it('Arvinox: from the bottom, permanent spells only, with mana of any color', () => {
    let g = game(['Arvinox, the Mind Flail']);
    field(g, 'Arvinox, the Mind Flail');
    const shrine = give(g, 'bob', 'Shrine', 'library');
    g.zones.library['bob'] = [...g.zones.library['bob']!.filter((x) => x !== shrine), shrine];
    g = until(g, 'bob', 'main1');
    expect([zone(g, shrine), sees(g, 'alice', shrine), sees(g, 'bob', shrine)]).toEqual(['exile', true, false]);
    g = until(g, 'alice', 'main1');
    Object.assign(g.players['alice']!.pool, { R: 2 });
    expect(castable(g, shrine)).toBe(true);
  });

  it('Discover the Impossible: cast it, or have it; Extract Power, Vulcan Mind-Meld', () => {
    let g = game(['Discover the Impossible', 'Extract Power', 'Vulcan Mind-Meld']);
    mana(g);
    let [red] = onTop(g, 'alice', 'Red Card', 'Ogre', 'Cat', 'Mountain', 'Mountain');
    g = play(g, 'Discover the Impossible', {}, { ...named('Red Card'), cast_free: { kind: 'cast_free', cast: false } as never });
    expect(zone(g, red!)).toBe('hand');
    const [ogre] = onTop(g, 'alice', 'Ogre', 'Cat', 'Mountain', 'Mountain', 'Mountain');
    g = play(g, 'Discover the Impossible', {}, named('Ogre'));
    expect(zone(g, ogre!)).toBe('hand');
    const [mine, theirs] = [onTop(g, 'alice', 'Giant')[0]!, onTop(g, 'bob', 'Costly')[0]!];
    g = play(g, 'Extract Power');
    Object.assign(g.players['alice']!.pool, { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
    expect([castable(g, mine), castable(g, theirs), sees(g, 'bob', mine)]).toEqual([true, true, false]);
    mana(g);
    const [m2] = onTop(g, 'alice', 'Cat');
    const [t1, t2] = onTop(g, 'bob', 'Ogre', 'Giant');
    g = play(g, 'Vulcan Mind-Meld', { targets: [[player('bob')]] });
    mana(g);
    expect([sees(g, 'bob', m2!), sees(g, 'alice', m2!), castable(g, t1!), castable(g, t2!), castable(g, m2!)]).toEqual([true, false, true, true, false]);
  });

  it('Memory Jar: seven new cards for the turn; Suppress: until the end of their next turn', () => {
    let g = game(['Memory Jar', 'Suppress']);
    const jar = field(g, 'Memory Jar');
    const [mine, theirs] = [[...g.zones.hand['alice']!], [...g.zones.hand['bob']!]];
    g = uses(g, jar);
    expect([hand(g), hand(g, 'bob'), zone(g, mine[0]!), sees(g, 'alice', mine[0]!)]).toEqual([7, 7, 'exile', false]);
    g = settle(g, {}, (x) => x.step === 'end' && !x.stack.length && !x.pending);
    expect([[...g.zones.hand['alice']!].sort(), [...g.zones.hand['bob']!].sort()]).toEqual([[...mine].sort(), [...theirs].sort()]);
    g = until(g, 'bob', 'main1');
    g = until(g, 'alice', 'main1');
    mana(g);
    const held = [...g.zones.hand['bob']!];
    g = play(g, 'Suppress', { targets: [[player('bob')]] });
    expect(hand(g, 'bob')).toBe(0);
    g = until(g, 'bob', 'main1');
    expect(held.map((x) => zone(g, x))).toEqual(held.map(() => 'exile'));
    g = until(g, 'alice', 'upkeep', no);
    expect(held.filter((x) => ['hand', 'graveyard'].includes(zone(g, x)!))).toEqual(held);
  });

  it('Bottled Cloister and Moonring Mirror: the hand goes in, and comes out', () => {
    let g = game(['Bottled Cloister', 'Moonring Mirror']);
    field(g, 'Bottled Cloister');
    const held = [...g.zones.hand['alice']!];
    g = until(g, 'bob', 'main1');
    expect([hand(g), held.map((x) => zone(g, x)).every((z) => z === 'exile')]).toEqual([0, true]);
    g = until(g, 'alice', 'main1');
    expect(held.every((x) => g.zones.hand['alice']!.includes(x))).toBe(true);
    g = game(['Moonring Mirror']);
    field(g, 'Moonring Mirror');
    g = until(g, 'bob', 'main1');
    const top = g.zones.library['alice']![1]!;
    g = until(g, 'alice', 'main1', no);
    // (She drew one for the turn, and the next went under the Mirror.)
    expect(g.zones.exile).toContain(top);
    g = until(g, 'bob', 'main1');
    const first = [...g.zones.hand['alice']!];
    g = until(g, 'alice', 'upkeep', yes);
    expect([g.zones.hand['alice'], first.every((x) => g.zones.exile.includes(x))]).toEqual([[top], true]);
  });

  it('Doomsday Excruciator: six cards left, if it was cast', () => {
    let g = game(['Doomsday Excruciator']);
    mana(g);
    g = play(g, 'Doomsday Excruciator');
    expect([g.zones.library['alice']!.length, g.zones.library['bob']!.length]).toEqual([6, 6]);
  });

  it('The Foretold Soldier and Ethereal Valkyrie: foretold, for its own cost or {2} less (CR 702.143e)', () => {
    let g = game(['The Foretold Soldier', 'Ethereal Valkyrie']);
    const soldier = field(g, 'The Foretold Soldier');
    g = fight(g, [[soldier, player('bob')]]);
    expect([zone(g, soldier), sees(g, 'bob', soldier)]).toEqual(['exile', false]);
    mana(g);
    expect(castable(g, soldier)).toBe(false);
    for (const x of [...g.zones.hand['alice']!]) g.zones.hand['alice'] = g.zones.hand['alice']!.filter((y) => y !== x);
    const giant = give(g, 'alice', 'Giant', 'hand');
    g = play(g, 'Ethereal Valkyrie', {}, named('Giant'));
    expect(zone(g, giant)).toBe('exile');
    g = until(g, 'bob', 'main1');
    g = until(g, 'alice', 'main1', { ...no, ...named('Giant') });
    Object.assign(g.players['alice']!.pool, { C: 2, G: 0, R: 1 });
    // {4}{R}, less {2}; {1}{G}, and no green.
    expect([castable(g, giant), castable(g, soldier)]).toEqual([true, false]);
    Object.assign(g.players['alice']!.pool, { C: 1, G: 1, R: 0 });
    expect([castable(g, giant), castable(g, soldier)]).toEqual([false, true]);
  });
});

describe('what turning it face up costs', () => {
  const offered = (g: GameState, id: string) => legalActions(g, 'alice').filter((a) => a.type === 'turn_face_up' && a.object === id);
  const cloaked = (g: GameState, name: string): string => {
    const id = field(g, name);
    g.objects[id]!.faceDown = 'morph' as never;
    return id;
  };

  it('islands to return, a card to discard, life to pay, a card to show (CR 702.37a)', () => {
    let g = game(['Fathom Seer', 'Gathan Raiders', 'Zombie Cutthroat', 'Ruthless Ripper']);
    const [seer, raiders, zombie, ripper] = ['Fathom Seer', 'Gathan Raiders', 'Zombie Cutthroat', 'Ruthless Ripper'].map((n) => cloaked(g, n));
    for (const x of g.zones.battlefield.filter((x) => g.cards[g.objects[x]!.card]!.name === 'Island')) g.zones.battlefield = g.zones.battlefield.filter((y) => y !== x);
    expect(offered(g, seer!)).toEqual([]);
    expect(offered(g, zombie!)).toHaveLength(1);
    g = up(g, zombie!);
    expect([life(g, 'alice'), size(g, zombie!)]).toEqual([[15], [3, 4]]);
    const cat = give(g, 'alice', 'Cat', 'hand');
    g = settle(act(g, { type: 'turn_face_up', player: 'alice', object: raiders!, costs: { discard: [cat] } } as Action));
    expect([zone(g, cat), down(g, raiders!)]).toEqual(['graveyard', false]);
    // A black card in hand: shown, and kept.
    g.zones.hand['alice'] = [];
    expect(offered(g, ripper!)).toEqual([]);
    const demon = give(g, 'alice', 'Zombie Cutthroat', 'hand');
    g = up(g, ripper!, to(player('bob')));
    expect([zone(g, demon), life(g, 'bob')]).toEqual(['hand', [18]]);
  });

  it('an X, which its ability knows (CR 702.37f)', () => {
    let g = game(['Bane of the Living', 'Warbreak Trumpeter']);
    const bane = cloaked(g, 'Bane of the Living');
    const [cat, giant] = [field(g, 'Cat', 'bob'), field(g, 'Giant', 'bob')];
    Object.assign(g.players['alice']!.pool, { B: 4, R: 0 });
    expect(offered(g, bane)[0]).toMatchObject({ x: 0, xMax: 2 });
    g = settle(act(g, { type: 'turn_face_up', player: 'alice', object: bane, x: 2 } as Action));
    expect([zone(g, cat), size(g, giant), size(g, bane)]).toEqual(['graveyard', [3, 3], [2, 1]]);
    Object.assign(g.players['alice']!.pool, { R: 5 });
    const horn = cloaked(g, 'Warbreak Trumpeter');
    g = settle(act(g, { type: 'turn_face_up', player: 'alice', object: horn, x: 2 } as Action));
    expect(g.zones.battlefield.filter((x) => g.objects[x]!.token)).toHaveLength(2);
  });

  it('Gift of Doom goes onto a creature as it is turned up; Exiled Doomsayer makes morph dearer, and nothing else', () => {
    let g = game(['Gift of Doom', 'Exiled Doomsayer', 'Grinning Demon']);
    const [gift, cat, ogre] = [cloaked(g, 'Gift of Doom'), field(g, 'Cat'), field(g, 'Ogre')];
    g = settle(act(g, { type: 'turn_face_up', player: 'alice', object: gift, costs: { sacrifice: [cat] } } as Action), { choose_objects: { kind: 'choose_objects', objects: [ogre] } as never, may: { kind: 'may', yes: true } });
    expect([zone(g, cat), g.objects[gift]!.attachedTo?.id, chars(g, g.objects[ogre]!).keywords.map((k) => k.id).sort()]).toEqual(['graveyard', ogre, ['deathtouch', 'indestructible']]);
    const demon = cloaked(g, 'Grinning Demon');
    field(g, 'Exiled Doomsayer', 'bob');
    Object.assign(g.players['alice']!.pool, { B: 4 });
    expect(offered(g, demon)).toEqual([]);
    g.players['alice']!.pool.B = 6;
    expect(offered(g, demon)).toHaveLength(1);
  });

  it('a manifested card with morph: either cost (CR 701.40c)', () => {
    let g = game(['Ainok Survivalist']);
    const id = field(g, 'Ainok Survivalist');
    g.objects[id]!.faceDown = 'manifest' as never;
    mana(g);
    expect(offered(g, id).map((a) => (a as { way?: number }).way ?? 0)).toEqual([0, 1]);
    g = settle(act(g, { type: 'turn_face_up', player: 'alice', object: id, way: 1, autoTap: true } as Action));
    // Not its megamorph cost: no counter.
    expect([down(g, id), g.objects[id]!.counters?.['+1/+1'] ?? 0]).toEqual([false, 0]);
  });
});
