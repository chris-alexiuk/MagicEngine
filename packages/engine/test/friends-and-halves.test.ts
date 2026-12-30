import { describe, expect, it } from 'vitest';
import { chars, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { on, settle } from './cedh.js';
import { game, onTop, pickNamed, tokens, yes, zone, type Kinds } from './printed.js';
import { field, hand, life, mana, play, player, size } from './scenes.js';

/** Friend or foe, amplify, grandeur, "if there are … or more"; and cards with two halves, of which only the one cast counts (CR 709.3a, 715.3a). */
const named = (...names: string[]): Kinds => ({ choose_objects: pickNamed(...names) });
const says = (...words: string[]): Kinds => {
  const left = [...words];
  return { choose_option: () => ({ kind: 'choose_option', choice: left.shift()! }) as never };
};
const castable = (g: GameState, object: string, face?: number) => legalActions(g, 'alice').some((a) => a.type === 'cast' && a.object === object && (face === undefined || (a.face ?? 0) === face));
const activate = (g: GameState, object: string, nth: number, more: object = {}, replies: Kinds = {}): GameState => {
  const found = legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === object && (a.ability ?? 0) === nth);
  if (!found) throw new Error('not offered');
  return settle(act(g, { ...found, ...more } as Action), replies);
};
const at = (...ids: string[]) => ({ targets: ids.map((id) => [on(id)]) });
const bury = (g: GameState, n: number, name = 'Pain', who = 'alice') => Array.from({ length: n }, () => give(g, who, name, 'graveyard'));
const SEARCH: Kinds = { search: (p) => ({ kind: 'search', objects: (p as { candidates: string[]; count: number }).candidates.slice(0, (p as { count: number }).count) }) as never };

describe('friend or foe', () => {
  it('Pir’s Whim: each is chosen, then the friends’ part and the foes’', () => {
    let g = game(["Pir's Whim"], { players: 3 });
    const [shrine, sword] = [field(g, 'Shrine', 'bob'), field(g, 'Sword', 'carol')];
    onTop(g, 'alice', 'Mountain');
    onTop(g, 'carol', 'Mountain');
    mana(g);
    const lands = (who: string) => g.zones.battlefield.filter((x) => g.objects[x]!.controller === who && chars(g, g.objects[x]!).types.includes('Land')).length;
    const before = ['alice', 'bob', 'carol'].map(lands);
    g = play(g, "Pir's Whim", {}, { ...says('friend', 'foe', 'friend'), ...SEARCH });
    expect(['alice', 'bob', 'carol'].map(lands)).toEqual([before[0]! + 1, before[1], before[2]! + 1]);
    expect([zone(g, shrine), zone(g, sword)]).toEqual(['graveyard', 'battlefield']);
  });

  it('Khorvath’s Fury, Regna’s Sanction, Zndrsplt’s Judgment', () => {
    let g = game(["Khorvath's Fury", "Regna's Sanction", "Zndrsplt's Judgment"]);
    mana(g);
    const [mine, theirs] = [hand(g), hand(g, 'bob')];
    g = play(g, "Khorvath's Fury", {}, says('friend', 'foe'));
    expect([hand(g), life(g, 'alice', 'bob')]).toEqual([mine + 1, [20, 20 - theirs]]);
    const [cat, giant, ogre] = [field(g, 'Cat'), field(g, 'Giant', 'bob'), field(g, 'Ogre', 'bob')];
    g = play(g, "Regna's Sanction", {}, { ...says('friend', 'foe'), ...named('Giant') });
    expect([size(g, cat), Boolean(g.objects[giant]!.tapped), Boolean(g.objects[ogre]!.tapped)]).toEqual([[2, 2], false, true]);
    g = play(g, "Zndrsplt's Judgment", {}, { ...says('friend', 'foe'), choose_objects: (p, x) => pickNamed((p as { player: string }).player === 'alice' ? 'Cat' : 'Ogre')(p, x) });
    expect([tokens(g, 'alice', 'Cat').length, zone(g, ogre), zone(g, giant)]).toEqual([1, 'hand', 'battlefield']);
  });
});

describe('cards shown or thrown away for their name or kind', () => {
  it('Kilnmouth Dragon: three for each Dragon card shown (CR 702.38a)', () => {
    let g = game(['Kilnmouth Dragon', 'Tarox Bladewing']);
    const [a, b] = [give(g, 'alice', 'Tarox Bladewing', 'hand'), give(g, 'alice', 'Kilnmouth Dragon', 'hand')];
    give(g, 'alice', 'Cat', 'hand');
    mana(g);
    g = play(g, 'Kilnmouth Dragon', {}, {
      as_enters: (p) => {
        expect([...(p as { candidates: string[] }).candidates].sort()).toEqual([a, b].sort());
        return { kind: 'as_enters', cards: [a, b] } as never;
      },
    });
    const dragon = g.zones.battlefield.at(-1)!;
    expect(size(g, dragon)).toEqual([11, 11]);
    g.objects[dragon]!.sick = false;
    g = activate(g, dragon, 0, { targets: [[player('bob')]] });
    expect(life(g, 'bob')).toEqual([14]);
  });

  it('Tarox Bladewing and Linessa: another card of that name', () => {
    let g = game(['Tarox Bladewing', 'Linessa, Zephyr Mage']);
    const [tarox, linessa] = [field(g, 'Tarox Bladewing'), field(g, 'Linessa, Zephyr Mage')];
    expect(legalActions(g, 'alice').some((a) => a.type === 'activate' && a.object === tarox)).toBe(false);
    const other = give(g, 'alice', 'Tarox Bladewing', 'hand');
    g = activate(g, tarox, 0);
    expect([zone(g, other), size(g, tarox)]).toEqual(['graveyard', [8, 7]]);
    give(g, 'alice', 'Linessa, Zephyr Mage', 'hand');
    const [giant, sword, land] = [field(g, 'Giant', 'bob'), field(g, 'Sword', 'bob'), field(g, 'Mountain', 'bob')];
    g = activate(g, linessa, 1, { targets: [[player('bob')]] });
    expect([giant, sword, land].map((x) => zone(g, x))).toEqual(['hand', 'hand', 'hand']);
  });
});

describe('if there are that many', () => {
  it('Psychic Rebuttal copies what it countered, for its new controller', () => {
    let g = game(['Psychic Rebuttal']);
    bury(g, 2);
    const pain = give(g, 'bob', 'Pain', 'hand');
    g.active = g.priority = 'bob';
    g = act(g, { type: 'cast', player: 'bob', object: pain, targets: [[player('alice')]], autoTap: true } as Action);
    g = act(g, { type: 'pass', player: 'bob' } as Action);
    mana(g);
    const rebuttal = give(g, 'alice', 'Psychic Rebuttal', 'hand');
    g = settle(act(g, { type: 'cast', player: 'alice', object: rebuttal, targets: at(pain).targets, autoTap: true } as Action), { ...yes, copy_targets: { kind: 'copy_targets', targets: [[player('bob')]] } as never });
    expect([life(g, 'alice', 'bob'), zone(g, pain)]).toEqual([[20, 17], 'graveyard']);
  });

  it('Necromantic Summons, Animist’s Awakening, Shower of Coals, with and without', () => {
    for (const yard of [0, 7]) {
      let g = game(['Necromantic Summons', "Animist's Awakening", 'Shower of Coals']);
      const giant = give(g, 'bob', 'Giant', 'graveyard');
      bury(g, yard);
      mana(g);
      g = play(g, 'Necromantic Summons', at(giant));
      expect([g.objects[giant]!.controller, size(g, giant)]).toEqual(['alice', yard ? [7, 7] : [5, 5]]);
      const [l1, , l2] = onTop(g, 'alice', 'Mountain', 'Cat', 'Mountain');
      g = play(g, "Animist's Awakening", { x: 3 });
      expect([l1!, l2!].map((x) => [zone(g, x), Boolean(g.objects[x]!.tapped)])).toEqual([['battlefield', !yard], ['battlefield', !yard]]);
      const [a, b] = [field(g, 'Ogre', 'bob'), field(g, 'Giant', 'bob')];
      g = play(g, 'Shower of Coals', { targets: [[on(a), on(b), player('bob')]] });
      expect([zone(g, a), g.objects[b]!.damage, life(g, 'bob')]).toEqual(yard ? ['graveyard', 4, [16]] : ['battlefield', 2, [18]]);
    }
  });

  it('Cleansing Meditation: back only from your graveyard, of what it destroyed', () => {
    let g = game(['Cleansing Meditation']);
    const [mine, theirs] = [field(g, 'Shrine'), field(g, 'Shrine', 'bob')];
    const old = give(g, 'alice', 'Shrine', 'graveyard');
    bury(g, 7);
    mana(g);
    g = play(g, 'Cleansing Meditation');
    expect([mine, theirs, old].map((x) => zone(g, x))).toEqual(['battlefield', 'graveyard', 'graveyard']);
  });

  it('Portcullis: the third creature waits until it is gone', () => {
    let g = game(['Portcullis']);
    const gate = field(g, 'Portcullis');
    field(g, 'Ogre');
    mana(g);
    g = play(g, 'Cat');
    expect(g.zones.exile).toEqual([]);
    g = play(g, 'Giant');
    const giant = g.zones.exile[0]!;
    expect(g.cards[g.objects[giant]!.card]!.name).toBe('Giant');
    g.objects[gate]!.counters = {};
    g = act(g, { type: 'manual', player: 'alice', op: { kind: 'move', object: gate, to: 'graveyard' } } as unknown as Action);
    g = settle(g);
    expect(zone(g, giant)).toBe('battlefield');
  });

  it('Pick the Brain: the rest of that name only with four types in your graveyard', () => {
    for (const many of [false, true]) {
      let g = game(['Pick the Brain']);
      const [a, b] = [give(g, 'bob', 'Ogre', 'hand'), give(g, 'bob', 'Ogre', 'library')];
      if (many) for (const x of ['Cat', 'Pain', 'Mountain', 'Shrine']) give(g, 'alice', x, 'graveyard');
      mana(g);
      g = play(g, 'Pick the Brain', { targets: [[player('bob')]] }, { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.filter((x) => [a, b].includes(x)) }) as never });
      expect([zone(g, a), zone(g, b)]).toEqual(['exile', many ? 'exile' : 'library']);
    }
  });

  it('Thought Shucker once a game; Profane Procession at three', () => {
    let g = game(['Thought Shucker', 'Profane Procession // Tomb of the Dusk Rose']);
    const [rat, rite] = [field(g, 'Thought Shucker'), field(g, 'Profane Procession // Tomb of the Dusk Rose')];
    mana(g);
    const offered = () => legalActions(g, 'alice').some((a) => a.type === 'activate' && a.object === rat);
    expect(offered()).toBe(false);
    bury(g, 7);
    g = activate(g, rat, 0);
    expect([size(g, rat)[0], offered()]).toEqual([2, false]);
    for (const n of [1, 2, 3]) {
      mana(g);
      g = activate(g, rite, 0, at(field(g, 'Cat', 'bob')));
      expect(g.objects[rite]!.face ?? 0).toBe(n === 3 ? 1 : 0);
    }
  });
});

describe('only the half that is cast counts', () => {
  const BORROWER = 'Brazen Borrower // Petty Theft';
  it('Vizier of the Menagerie: creature spells, so not Petty Theft; Precognition Field: that, and not the Borrower (CR 715.3a)', () => {
    for (const [card, faces] of [['Vizier of the Menagerie', [true, false]], ['Precognition Field', [false, true]]] as const) {
      const g = game([card, BORROWER]);
      field(g, card);
      field(g, 'Cat', 'bob');
      const [b] = onTop(g, 'alice', BORROWER);
      mana(g);
      expect([castable(g, b!, 0), castable(g, b!, 1)]).toEqual([...faces]);
    }
  });

  it('Vivien: the exiled card only as the creature', () => {
    let g = game(['Vivien, Champion of the Wilds', BORROWER]);
    const vivien = field(g, 'Vivien, Champion of the Wilds');
    g.objects[vivien]!.counters = { loyalty: 4 };
    field(g, 'Cat', 'bob');
    const [b] = onTop(g, 'alice', BORROWER, 'Pain', 'Mountain');
    const minus = legalActions(g, 'alice').filter((a) => a.type === 'activate' && a.object === vivien).at(-1)!;
    g = settle(act(g, minus as Action), { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { max: number }).max === 1 ? [b] : (p as { candidates: string[] }).candidates }) as never });
    mana(g);
    expect([zone(g, b!), castable(g, b!, 0), castable(g, b!, 1)]).toEqual(['exile', true, false]);
  });

  it('cascading into an adventurer card: either half (CR 702.85a, 715.3); Fire // Ice is too big in the library (CR 709.4b)', () => {
    for (const half of ['Brazen Borrower', 'Petty Theft']) {
      let g = game(['Bloodbraid Elf', 'Fire // Ice', BORROWER]);
      const cat = field(g, 'Cat', 'bob');
      const [split, card] = onTop(g, 'alice', 'Fire // Ice', BORROWER);
      mana(g);
      g = play(g, 'Bloodbraid Elf', {}, { ...says(half), cast_free: (p) => ({ kind: 'cast_free', cast: true, ...((p as { face?: number }).face ? { targets: [[on(cat)]] } : {}) }) as never });
      expect([zone(g, split!), zone(g, card!), zone(g, cat)]).toEqual(half === 'Petty Theft' ? ['library', 'exile', 'hand'] : ['library', 'battlefield', 'battlefield']);
      mana(g);
      expect(castable(g, card!, 0)).toBe(half === 'Petty Theft');
    }
  });

  it('a split card is both its halves anywhere but on the stack (CR 709.4)', () => {
    const g = game(['Fire // Ice']);
    const id = give(g, 'alice', 'Fire // Ice', 'hand');
    expect([[...chars(g, g.objects[id]!).colors].sort(), chars(g, g.objects[id]!).name]).toEqual([['R', 'U'], 'Fire // Ice']);
  });

  it('Meddling Mage: naming Petty Theft leaves the Borrower alone (CR 201.4f)', () => {
    let g = game(['Meddling Mage', BORROWER]);
    field(g, 'Cat', 'bob');
    mana(g);
    g = play(g, 'Meddling Mage', {}, { as_enters: { kind: 'as_enters', choice: 'Petty Theft' } as never });
    const b = give(g, 'alice', BORROWER, 'hand');
    expect([castable(g, b, 0), castable(g, b, 1)]).toEqual([true, false]);
    g = game(['Meddling Mage', 'Fire // Ice']);
    mana(g);
    g = play(g, 'Meddling Mage', {}, { as_enters: { kind: 'as_enters', choice: 'Fire' } as never });
    const f = give(g, 'alice', 'Fire // Ice', 'hand');
    expect([castable(g, f, 0), castable(g, f, 1)]).toEqual([false, true]);
  });
});
