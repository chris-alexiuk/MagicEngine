import { describe, expect, it } from 'vitest';
import { apply, legalActions, type Action, type GameState } from '../src/index.js';
import { give } from './helpers.js';
import { settle } from './cedh.js';
import { game, lands, no, onTop, pickNamed, tokens, use, yes, zone, type Kinds } from './printed.js';
import { field, fight, hand, life, mana, play, player, to, until } from './scenes.js';

/** Hands shown and chosen from; and card names, types and colors chosen as something resolves (CR 201.3, 205.2a). */
const named = (...names: string[]): Kinds => ({ choose_objects: pickNamed(...names) });
const aim = (...ps: string[]) => ({ targets: ps.map((p) => [player(p)]) });
/** (A hand that is shown is looked at, with nothing to choose.) */
const says = (choice: string): Kinds => ({ ...named(), choose_option: { kind: 'choose_option', choice } as never });
const enters = (...choices: string[]): Kinds => ({ ...named(), as_enters: choices.map((choice) => ({ kind: 'as_enters', choice })) as never });
const holds = (g: GameState, who: string, ...names: string[]) => names.map((n) => give(g, who, n, 'hand'));
const bare = (g: GameState, ...who: string[]) => who.forEach((p) => (g.zones.hand[p] = []));
const zones = (g: GameState, ...ids: string[]) => ids.map((id) => zone(g, id));
const castable = (g: GameState, id: string, who = 'alice') => legalActions(g, who).some((a) => a.type === 'cast' && a.object === id);
const playable = (g: GameState, id: string, who = 'alice') => legalActions(g, who).some((a) => a.type === 'play_land' && a.object === id);

describe('a hand is shown, and something is chosen from it', () => {
  it.each([
    ['Tourach’s Canticle', 'Tourach\'s Canticle', 'Giant', 'graveyard'],
    ['Memory Leak', 'Memory Leak', 'Giant', 'exile'],
    ['Agonizing Remorse', 'Agonizing Remorse', 'Giant', 'exile'],
    ['Covetous Urge', 'Covetous Urge', 'Giant', 'exile'],
    ['Psychic Intrusion', 'Psychic Intrusion', 'Giant', 'exile'],
  ])('%s', (_n, card, pickIt, where) => {
    let g = game([card]);
    bare(g, 'bob');
    const [giant, cat] = holds(g, 'bob', 'Giant', 'Cat');
    mana(g);
    g = play(g, card, aim('bob'), named(pickIt));
    expect(zone(g, giant!)).toBe(where);
    // The Canticle takes another at random.
    expect(zone(g, cat!)).toBe(card.startsWith('Tourach') ? 'graveyard' : 'hand');
    if (/Urge|Intrusion/.test(card)) expect(castable(g, giant!)).toBe(true);
  });

  it('Memory Leak reaches into the graveyard as well, but never takes a land', () => {
    let g = game(['Memory Leak']);
    bare(g, 'bob');
    holds(g, 'bob', 'Forest');
    const cat = give(g, 'bob', 'Cat', 'graveyard');
    mana(g);
    let offered: string[] = [];
    g = play(g, 'Memory Leak', aim('bob'), { choose_objects: (p) => ((offered = (p as { candidates: string[] }).candidates), { kind: 'choose_objects', objects: [cat] }) as never });
    expect(zone(g, cat)).toBe('exile');
    expect(offered.length === 0 || (offered.length === 1 && offered[0] === cat)).toBe(true);
  });

  it('Vendilion Clique: only if you choose one is there a card drawn for it', () => {
    for (const choose of [true, false]) {
      let g = game(['Vendilion Clique']);
      bare(g, 'bob');
      const [giant] = holds(g, 'bob', 'Giant', 'Forest');
      mana(g);
      g = play(g, 'Vendilion Clique', {}, { ...to(player('bob')), ...(choose ? named('Giant') : { choose_objects: { kind: 'choose_objects', objects: [] } }) });
      expect(zone(g, giant!)).toBe(choose ? 'library' : 'hand');
      expect(hand(g, 'bob')).toBe(2);
      if (choose) expect(g.zones.library.bob!.at(-1)).toBe(giant);
    }
  });

  it('Distended Mindbender: one of each kind', () => {
    let g = game(['Distended Mindbender']);
    bare(g, 'bob');
    const [giant, cat, land] = holds(g, 'bob', 'Giant', 'Cat', 'Forest');
    mana(g);
    g = play(g, 'Distended Mindbender', {}, { ...to(player('bob')), ...named('Cat', 'Giant') });
    expect(zones(g, giant!, cat!, land!)).toEqual(['graveyard', 'graveyard', 'hand']);
  });

  it('Thieving Sprite: they choose what to show, you choose from that', () => {
    let g = game(['Thieving Sprite']);
    bare(g, 'bob');
    const [giant, cat] = holds(g, 'bob', 'Giant', 'Cat');
    mana(g);
    g = play(g, 'Thieving Sprite', {}, { ...to(player('bob')), ...named('Cat') });
    expect(zones(g, giant!, cat!)).toEqual(['hand', 'graveyard']);
  });

  it('Dreams of Steel and Oil: from the hand and from the graveyard', () => {
    let g = game(['Dreams of Steel and Oil']);
    bare(g, 'bob');
    const [cat, land] = holds(g, 'bob', 'Cat', 'Forest');
    const sword = give(g, 'bob', 'Sword', 'graveyard');
    mana(g);
    g = play(g, 'Dreams of Steel and Oil', aim('bob'), { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) as never });
    expect(zones(g, cat!, land!, sword)).toEqual(['exile', 'hand', 'exile']);
  });

  it('Lobotomy: every card with that name, wherever it is; a basic land card can’t be chosen', () => {
    let g = game(['Lobotomy']);
    bare(g, 'bob');
    const [cat, land] = holds(g, 'bob', 'Cat', 'Forest');
    const more = [give(g, 'bob', 'Cat', 'graveyard'), give(g, 'bob', 'Cat', 'library')];
    mana(g);
    g = play(g, 'Lobotomy', aim('bob'), { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) as never });
    expect(zones(g, cat!, land!, ...more)).toEqual(['exile', 'hand', 'exile', 'exile']);
  });

  it('Thought-Stalker Warlock: you choose if they lost life this turn, they do otherwise', () => {
    for (const hurt of [true, false]) {
      let g = game(['Thought-Stalker Warlock']);
      bare(g, 'bob');
      const [giant, cat] = holds(g, 'bob', 'Giant', 'Cat');
      mana(g);
      if (hurt) g = play(g, 'Pain', aim('bob'));
      const seen: string[] = [];
      g = play(g, 'Thought-Stalker Warlock', {}, { ...to(player('bob')), choose_objects: (p, s) => ((p as { candidates: string[] }).candidates.length && seen.push(p.player as string), (named('Giant').choose_objects as never as (a: unknown, b: unknown) => never)(p, s)), discard: (p) => (seen.push(p.player as string), { kind: 'discard', objects: [giant!] }) as never } as Kinds);
      expect(zones(g, giant!, cat!)).toEqual(['graveyard', 'hand']);
      expect(seen).toEqual([hurt ? 'alice' : 'bob']);
    }
  });

  it('Leshrac’s Sigil: paid for, or nothing', () => {
    let g = game(['Leshrac\'s Sigil']);
    field(g, 'Leshrac\'s Sigil');
    bare(g, 'bob');
    g = until(g, 'bob', 'main1');
    bare(g, 'bob');
    const [giant] = holds(g, 'bob', 'Giant');
    mana(g, 'alice', 2);
    mana(g, 'bob');
    g = play(g, 'Elf', {}, { ...yes, pay: { kind: 'pay', pay: true } as never, ...named('Giant') }, 'bob');
    expect(zone(g, giant!)).toBe('graveyard');
  });

  it('Mindleech Mass: one spell from that hand, for nothing', () => {
    let g = game(['Mindleech Mass']);
    const mass = field(g, 'Mindleech Mass');
    bare(g, 'bob');
    const [giant] = holds(g, 'bob', 'Giant', 'Forest');
    g = fight(g, [[mass, player('bob')]], [], { ...yes, ...named('Giant') });
    expect(zone(g, giant!)).toBe('battlefield');
    expect(g.objects[giant!]!.controller).toBe('alice');
  });

  it('Zara: attacking beside her, and back in its owner’s hand at the end of the turn', () => {
    let g = game(['Zara, Renegade Recruiter']);
    const zara = field(g, 'Zara, Renegade Recruiter');
    bare(g, 'bob');
    const [giant] = holds(g, 'bob', 'Giant');
    g = fight(g, [[zara, player('bob')]], [], named('Giant'));
    // Zara's own power and the Giant's 5.
    expect([g.objects[giant!]!.controller, g.players.bob!.life]).toEqual(['alice', 20 - 4 - 5]);
    g = until(g, 'bob', 'main1');
    expect([zone(g, giant!), g.objects[giant!]!.owner]).toEqual(['hand', 'bob']);
  });

  it('Hypnox: the whole hand, back when it leaves', () => {
    let g = game(['Hypnox']);
    bare(g, 'bob');
    const all = holds(g, 'bob', 'Giant', 'Cat');
    mana(g);
    g = play(g, 'Hypnox', {}, to(player('bob')));
    expect(zones(g, ...all)).toEqual(['exile', 'exile']);
    g = play(g, 'Edict', {});
    expect(zones(g, ...all)).toEqual(['hand', 'hand']);
  });
});

describe('a name, a type or a color is chosen', () => {
  it('Cabal Therapy: every card with that name, none with another', () => {
    let g = game(['Cabal Therapy']);
    bare(g, 'bob');
    const all = holds(g, 'bob', 'Cat', 'Cat', 'Giant');
    mana(g);
    g = play(g, 'Cabal Therapy', aim('bob'), says('Cat'));
    expect(zones(g, ...all)).toEqual(['graveyard', 'graveyard', 'hand']);
  });

  it('Brain Pry: a card is drawn if there was none', () => {
    for (const name of ['Cat', 'Ogre']) {
      let g = game(['Brain Pry']);
      bare(g, 'alice', 'bob');
      const [cat] = holds(g, 'bob', 'Cat', 'Giant');
      mana(g);
      g = play(g, 'Brain Pry', aim('bob'), says(name));
      expect([zone(g, cat!), hand(g)]).toEqual(name === 'Cat' ? ['graveyard', 0] : ['hand', 1]);
    }
  });

  it('Addle: a card of that color only', () => {
    let g = game(['Addle']);
    bare(g, 'bob');
    const [giant, cat] = holds(g, 'bob', 'Giant', 'Cat');
    mana(g);
    g = play(g, 'Addle', aim('bob'), { ...says('W'), choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates }) as never });
    expect(zones(g, giant!, cat!)).toEqual(['hand', 'graveyard']);
  });

  it('Predict: two cards for the right name, one for a wrong one', () => {
    for (const [name, n] of [['Cat', 2], ['Giant', 1]] as const) {
      let g = game(['Predict']);
      bare(g, 'alice');
      onTop(g, 'bob', 'Cat');
      mana(g);
      g = play(g, 'Predict', aim('bob'), says(name));
      expect(hand(g)).toBe(n);
    }
  });

  it('Lammastide Weave: as much life as the milled card’s mana value', () => {
    for (const [name, n] of [['Giant', 25], ['Cat', 20]] as const) {
      let g = game(['Lammastide Weave']);
      onTop(g, 'bob', 'Giant');
      mana(g);
      g = play(g, 'Lammastide Weave', aim('bob'), says(name));
      expect(life(g, 'alice')).toEqual([n]);
    }
  });

  it('Fertile Imagination and Blood Oath: for each card of that type', () => {
    let g = game(['Fertile Imagination', 'Blood Oath']);
    bare(g, 'bob');
    holds(g, 'bob', 'Cat', 'Giant', 'Forest');
    mana(g);
    g = play(g, 'Fertile Imagination', aim('bob'), says('Creature'));
    expect(tokens(g, 'alice', 'Saproling')).toHaveLength(4);
    g = play(g, 'Blood Oath', aim('bob'), says('Land'));
    expect(life(g, 'bob')).toEqual([17]);
  });

  it('Darigaaz, the Igniter: a color, for a price', () => {
    let g = game(['Darigaaz, the Igniter']);
    const dragon = field(g, 'Darigaaz, the Igniter');
    bare(g, 'bob');
    holds(g, 'bob', 'Giant', 'Ogre', 'Cat');
    lands(g, 'alice', 3, 'Mountain');
    g = fight(g, [[dragon, player('bob')]], [], { pay: { kind: 'pay', pay: true } as never, ...yes, ...says('R') });
    expect(life(g, 'bob')).toEqual([20 - 6 - 2]);
  });

  it('Thought Hemorrhage: 3 damage for each, and then the search', () => {
    let g = game(['Thought Hemorrhage']);
    bare(g, 'bob');
    const all = [...holds(g, 'bob', 'Cat', 'Cat', 'Giant'), give(g, 'bob', 'Cat', 'graveyard'), give(g, 'bob', 'Cat', 'library')];
    mana(g);
    g = play(g, 'Thought Hemorrhage', aim('bob'), says('Cat'));
    expect(life(g, 'bob')).toEqual([14]);
    expect(zones(g, ...all)).toEqual(['exile', 'exile', 'hand', 'exile', 'exile']);
  });

  it('Creeping Renaissance: cards of a permanent type', () => {
    let g = game(['Creeping Renaissance']);
    const all = [give(g, 'alice', 'Cat', 'graveyard'), give(g, 'alice', 'Sword', 'graveyard'), give(g, 'alice', 'Pain', 'graveyard')];
    mana(g);
    let offered: string[] = [];
    g = play(g, 'Creeping Renaissance', {}, { choose_option: (p) => ((offered = (p as { options: string[] }).options), { kind: 'choose_option', choice: 'Creature' }) as never });
    expect(zones(g, ...all)).toEqual(['hand', 'graveyard', 'graveyard']);
    expect(offered).not.toContain('Instant');
  });

  it('World Queller: one permanent of that type from each player, if you choose one', () => {
    for (const choose of [true, false]) {
      let g = game(['World Queller']);
      field(g, 'World Queller', 'bob');
      const mine = field(g, 'Sword');
      const theirs = field(g, 'Sword', 'bob');
      g = until(g, 'bob', 'draw', { ...(choose ? yes : no), ...says('Artifact') });
      expect(zones(g, mine, theirs)).toEqual(choose ? ['graveyard', 'graveyard'] : ['battlefield', 'battlefield']);
    }
  });

  it('Cursed Scroll: 2 damage if the card shown at random is the one named', () => {
    for (const [name, n] of [['Cat', 18], ['Giant', 20]] as const) {
      let g = game(['Cursed Scroll']);
      const scroll = field(g, 'Cursed Scroll');
      bare(g, 'alice');
      holds(g, 'alice', 'Cat');
      mana(g);
      g = settle(use(g, 'alice', scroll, /random/, aim('bob')), says(name));
      expect([...life(g, 'bob'), hand(g)]).toEqual([n, 1]);
    }
  });

  it('Nebuchadnezzar: of the cards shown, those with the name', () => {
    let g = game(['Nebuchadnezzar']);
    const king = field(g, 'Nebuchadnezzar');
    bare(g, 'bob');
    const all = holds(g, 'bob', 'Cat', 'Cat', 'Giant');
    mana(g);
    g = settle(use(g, 'alice', king, /random/, { ...aim('bob'), x: 3 }), says('Cat'));
    expect(zones(g, ...all)).toEqual(['graveyard', 'graveyard', 'hand']);
  });

  it('Isperia the Inscrutable: a search if the name was right', () => {
    let g = game(['Isperia the Inscrutable']);
    const isperia = field(g, 'Isperia the Inscrutable');
    bare(g, 'bob');
    holds(g, 'bob', 'Cat');
    const flier = give(g, 'alice', 'Isperia the Inscrutable', 'library');
    g = fight(g, [[isperia, player('bob')]], [], { ...says('Cat'), search: { kind: 'search', objects: [flier] } as never });
    expect(zone(g, flier)).toBe('hand');
  });

  it('Tunnel Vision: down to that card, or a shuffle', () => {
    let g = game(['Tunnel Vision']);
    const [cat, giant, ogre] = onTop(g, 'bob', 'Cat', 'Giant', 'Ogre');
    mana(g);
    g = play(g, 'Tunnel Vision', aim('bob'), says('Ogre'));
    expect([...zones(g, cat!, giant!, ogre!), g.zones.library.bob![0]]).toEqual(['graveyard', 'graveyard', 'library', ogre]);
    const n = g.zones.library.bob!.length;
    g = play(g, 'Tunnel Vision', aim('bob'), says('Tunnel Vision'));
    expect(g.zones.library.bob!.length).toBe(n);
  });

  it('Wood Sage and Desperate Research: all of them with that name', () => {
    let g = game(['Wood Sage', 'Desperate Research']);
    const sage = field(g, 'Wood Sage');
    let top = onTop(g, 'alice', 'Cat', 'Giant', 'Cat', 'Forest', 'Ogre');
    g = settle(use(g, 'alice', sage, /name/), says('Cat'));
    expect(zones(g, ...top)).toEqual(['hand', 'graveyard', 'hand', 'graveyard', 'library']);
    top = onTop(g, 'alice', 'Cat', 'Giant', 'Cat', 'Forest', 'Ogre', 'Sword', 'Shrine', 'Pain');
    mana(g);
    g = play(g, 'Desperate Research', {}, says('Giant'));
    expect(zones(g, ...top)).toEqual(['exile', 'hand', 'exile', 'exile', 'exile', 'exile', 'exile', 'library']);
  });

  it('Vigean Intuition and Tamiyo, Collector of Tales: from the top four', () => {
    let g = game(['Vigean Intuition', 'Tamiyo, Collector of Tales']);
    let top = onTop(g, 'alice', 'Cat', 'Sword', 'Giant', 'Forest');
    mana(g);
    g = play(g, 'Vigean Intuition', {}, says('Creature'));
    expect(zones(g, ...top)).toEqual(['hand', 'graveyard', 'hand', 'graveyard']);
    const tamiyo = field(g, 'Tamiyo, Collector of Tales');
    g.objects[tamiyo]!.counters = { loyalty: 5 };
    top = onTop(g, 'alice', 'Cat', 'Sword', 'Giant', 'Sword');
    g = settle(use(g, 'alice', tamiyo, /Choose/), says('Sword'));
    expect(zones(g, ...top)).toEqual(['graveyard', 'hand', 'graveyard', 'hand']);
  });
});

describe('what is chosen goes on mattering', () => {
  it('Conjurer’s Ban: spells aren’t cast and lands aren’t played, by anyone, until your next turn', () => {
    let g = game(['Conjurer\'s Ban']);
    mana(g);
    g = play(g, 'Conjurer\'s Ban', {}, says('Forest'));
    const [land, other] = holds(g, 'alice', 'Forest', 'Mountain');
    expect([playable(g, land!), playable(g, other!)]).toEqual([false, true]);
    expect(apply(g, { type: 'play_land', player: 'alice', object: land! } as Action).ok).toBe(false);
    g = until(g, 'bob', 'main1');
    const [his] = holds(g, 'bob', 'Forest');
    expect(playable(g, his!, 'bob')).toBe(false);
    g = until(g, 'alice', 'main1');
    expect(playable(g, holds(g, 'alice', 'Forest')[0]!)).toBe(true);

    let h = game(['Conjurer\'s Ban']);
    mana(h);
    h = play(h, 'Conjurer\'s Ban', {}, says('Cat'));
    mana(h);
    const [cat, giant] = holds(h, 'alice', 'Cat', 'Giant');
    expect([castable(h, cat!), castable(h, giant!)]).toEqual([false, true]);
  });

  it('Academic Probation: opponents only, and only that name', () => {
    let g = game(['Academic Probation']);
    mana(g);
    g = play(g, 'Academic Probation', { modes: [0] }, says('Cat'));
    mana(g);
    expect(castable(g, holds(g, 'alice', 'Cat')[0]!)).toBe(true);
    g = until(g, 'bob', 'main1');
    mana(g, 'bob');
    const [cat, giant] = holds(g, 'bob', 'Cat', 'Giant');
    expect([castable(g, cat!, 'bob'), castable(g, giant!, 'bob')]).toEqual([false, true]);
  });

  it('Cheering Fanatic: {1} less this turn for anyone', () => {
    let g = game(['Cheering Fanatic']);
    const fan = field(g, 'Cheering Fanatic');
    g = fight(g, [[fan, player('bob')]], [], says('Costly'));
    const [costly] = holds(g, 'alice', 'Costly');
    expect(castable(g, costly!)).toBe(false);
    Object.assign(g.players.alice!.pool, { C: 2 });
    expect(castable(g, costly!)).toBe(true);
  });

  it('Kai Winn: that spell and that source’s abilities, an opponent’s', () => {
    let g = game(['Kai Winn, Faithless Leader', 'Cursed Scroll']);
    mana(g);
    g = play(g, 'Kai Winn, Faithless Leader', {}, enters('Cursed Scroll'));
    const scroll = give(g, 'bob', 'Cursed Scroll', 'battlefield');
    g = until(g, 'bob', 'main1');
    mana(g, 'bob');
    g = settle(use(g, 'bob', scroll, /random/, aim('alice')), says('Cat'));
    expect(life(g, 'bob')).toEqual([17]);
    g = play(g, 'Cursed Scroll', {}, {}, 'bob');
    expect(life(g, 'bob')).toEqual([14]);
    g = play(g, 'Cat', {}, {}, 'bob');
    expect(life(g, 'bob')).toEqual([14]);
  });

  it('Sorcerous Spyglass and Arachne: a look at a hand, and then the choice', () => {
    let g = game(['Sorcerous Spyglass', 'Arachne, Psionic Weaver', 'Cursed Scroll']);
    const scroll = field(g, 'Cursed Scroll', 'bob');
    mana(g);
    g = play(g, 'Sorcerous Spyglass', {}, enters('Cursed Scroll'));
    g = until(g, 'bob', 'main1');
    mana(g, 'bob');
    expect(legalActions(g, 'bob').some((a) => a.type === 'activate' && a.object === scroll)).toBe(false);
    g = until(g, 'alice', 'main1');
    mana(g);
    g = play(g, 'Arachne, Psionic Weaver', {}, enters('Artifact'));
    g = until(g, 'bob', 'main1');
    const [sword, shrine] = holds(g, 'bob', 'Sword', 'Shrine');
    Object.assign(g.players.bob!.pool, { W: 1, C: 1 });
    expect([castable(g, sword!, 'bob'), castable(g, shrine!, 'bob')]).toEqual([true, true]);
    Object.assign(g.players.bob!.pool, { W: 0, C: 1 });
    expect(castable(g, sword!, 'bob')).toBe(false);
  });

  it('Alhammarret: a name seen in an opponent’s hand', () => {
    let g = game(['Alhammarret, High Arbiter']);
    bare(g, 'bob');
    const [cat, giant] = holds(g, 'bob', 'Cat', 'Giant', 'Forest');
    mana(g);
    let offered: string[] = [];
    g = play(g, 'Alhammarret, High Arbiter', {}, { ...named(), choose_option: (p) => ((offered = (p as { options: string[] }).options), { kind: 'choose_option', choice: 'Cat' }) as never });
    expect(offered).toEqual(['Cat', 'Giant']);
    g = until(g, 'bob', 'main1');
    mana(g, 'bob');
    expect([castable(g, cat!, 'bob'), castable(g, giant!, 'bob')]).toEqual([false, true]);
  });

  it('Anointed Peacekeeper: {2} more for the abilities, but not for mana', () => {
    let g = game(['Anointed Peacekeeper', 'Cursed Scroll']);
    const scroll = field(g, 'Cursed Scroll', 'bob');
    mana(g);
    g = play(g, 'Anointed Peacekeeper', {}, enters('Cursed Scroll'));
    g = until(g, 'bob', 'main1');
    const able = () => legalActions(g, 'bob').some((a) => a.type === 'activate' && a.object === scroll);
    Object.assign(g.players.bob!.pool, { C: 4 });
    expect(able()).toBe(false);
    Object.assign(g.players.bob!.pool, { C: 5 });
    expect(able()).toBe(true);
  });

  it('Medomai’s Prophecy: two cards the first time that spell is cast', () => {
    let g = game(['Medomai\'s Prophecy']);
    mana(g);
    g = play(g, 'Medomai\'s Prophecy', {}, { scry: (p) => ({ kind: 'scry', top: (p as { objects: string[] }).objects, bottom: [] }) as never });
    const scry: Kinds = { ...says('Free Draw'), scry: (p) => ({ kind: 'scry', top: (p as { objects: string[] }).objects, bottom: [] }) as never };
    g = until(g, 'bob', 'main1', scry);
    g = until(g, 'alice', 'main1', scry);
    g = until(g, 'bob', 'main1', scry);
    g = until(g, 'alice', 'main1', scry);
    const n = hand(g);
    g = play(g, 'Free Draw');
    expect(hand(g)).toBe(n + 3);
    g = play(g, 'Free Draw');
    expect(hand(g)).toBe(n + 4);
  });

  it('Alpine Moon: nothing to name when no card in the game is a nonbasic land (CR 201.4)', () => {
    let g = game(['Alpine Moon']);
    for (const id of Object.keys(g.cards)) if (g.cards[id]!.faces.some((f) => f.types.includes('Land') && !f.supertypes.includes('Basic'))) delete g.cards[id];
    mana(g);
    g = play(g, 'Alpine Moon');
    expect(g.objects[g.zones.battlefield[0]!]!.chosen?.cardName).toBeUndefined();
  });
});
