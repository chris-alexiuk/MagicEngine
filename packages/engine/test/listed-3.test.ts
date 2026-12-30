import { describe, expect, it } from 'vitest';
import { chars, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle, vanilla } from './cedh.js';
import { game, no, onTop, pickNamed, tokens, use, yes, zone, type Kinds } from './printed.js';
import { calm, field, fight, hand, life, mana, pay, pick, play, player, size, to, until } from './scenes.js';

/** Cards from further down the list: what enters, what is looked at, and planeswalkers. */
const named = (...names: string[]): Kinds => ({ choose_objects: pickNamed(...names) });
const obj = (object: string) => ({ kind: 'object', object });
const aim = (...ids: string[]) => ({ targets: ids.map((object) => [obj(object)]) });
const many = (...ids: string[]) => ({ targets: [ids.map(obj)] });
const zones = (g: GameState, ...ids: string[]) => ids.map((id) => zone(g, id));
const has = (g: GameState, id: string, k: string) => chars(g, g.objects[id]!).keywords.some((x) => x.id === k);
const casts = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a): a is Extract<Action, { type: 'cast' }> => a.type === 'cast' && a.object === id);
const none = (g: GameState, who = 'alice') => void (g.players[who]!.pool = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
const pool = (g: GameState, who = 'alice') => Object.entries(g.players[who]!.pool).filter(([, n]) => n).map(([c, n]) => `${n}${c}`).join('');
const loyal = (g: GameState, name: string, n: number, who = 'alice') => {
  const id = field(g, name, who);
  g.objects[id]!.counters = { loyalty: n };
  return id;
};
const called = (g: GameState, name: string, who = 'alice') => g.zones.battlefield.filter((x) => g.objects[x]!.controller === who && g.cards[g.objects[x]!.card]!.name === name);

describe('as it enters', () => {
  it('Callidus Assassin: another creature of that name, destroyed', () => {
    let g = game(['Callidus Assassin']);
    const [ogre, cat] = [field(g, 'Ogre', 'bob'), field(g, 'Cat', 'bob')];
    mana(g);
    g = play(g, 'Callidus Assassin', {}, { as_enters: { kind: 'as_enters', copy: ogre } as never, ...to(obj(ogre)) });
    expect(zones(g, ogre, cat)).toEqual(['graveyard', 'battlefield']);
    const mine = g.zones.battlefield.find((x) => g.objects[x]!.controller === 'alice')!;
    expect([...size(g, mine), g.objects[mine]!.tapped]).toEqual([3, 3, true]);
  });

  it('Evil Twin: the one it is a copy of', () => {
    let g = game(['Evil Twin']);
    const [ogre, cat] = [field(g, 'Ogre', 'bob'), field(g, 'Cat', 'bob')];
    mana(g);
    g = play(g, 'Evil Twin', {}, { as_enters: { kind: 'as_enters', copy: ogre } as never });
    const mine = g.zones.battlefield.find((x) => g.objects[x]!.controller === 'alice')!;
    g.objects[mine]!.sick = false;
    const all = legalActions(g, 'alice').filter((a) => a.type === 'activate' && a.object === mine);
    expect(all).toHaveLength(1);
    expect(() => act(g, { ...all[0]!, ...aim(cat) } as Action)).toThrow();
    g = settle(act(g, { ...all[0]!, ...aim(ogre) } as Action));
    expect(zones(g, ogre, cat, mine)).toEqual(['graveyard', 'battlefield', 'battlefield']);
  });

  it('They Came from the Pipes: two of them, and a card for each', () => {
    let g = game(['They Came from the Pipes']);
    onTop(g, 'alice', 'Cat', 'Ogre', 'Giant', 'Shock');
    const n = hand(g);
    mana(g);
    g = play(g, 'They Came from the Pipes', {}, { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) });
    expect([g.zones.battlefield.filter((x) => g.objects[x]!.faceDown).length, hand(g) - n]).toEqual([2, 2]);
  });

  it('Thieving Amalgam: theirs, face down, and two life as it dies', () => {
    let g = game(['Thieving Amalgam']);
    field(g, 'Thieving Amalgam');
    const [top] = onTop(g, 'bob', 'Ogre');
    g = until(g, 'bob', 'draw');
    expect([zone(g, top!), g.objects[top!]!.controller, !!g.objects[top!]!.faceDown]).toEqual(['battlefield', 'alice', true]);
    g = until(g, 'bob', 'main1');
    g = play(g, 'Pain', aim(top!), {}, 'bob');
    expect([zone(g, top!), ...life(g, 'alice', 'bob')]).toEqual(['graveyard', 22, 18]);
  });

  it('Glorious Protector: away until it leaves', () => {
    let g = game(['Glorious Protector']);
    const [cat, ogre] = [field(g, 'Cat'), field(g, 'Ogre')];
    mana(g);
    g = play(g, 'Glorious Protector', {}, { ...yes, ...named('Cat', 'Ogre') });
    expect(zones(g, cat, ogre)).toEqual(['exile', 'exile']);
    mana(g);
    const [angel] = called(g, 'Glorious Protector');
    g = play(g, 'Pain', aim(angel!));
    g = play(g, 'Shock', aim(angel!));
    expect(zones(g, cat, ogre)).toEqual(['battlefield', 'battlefield']);
  });

  it('Sanctum Lurker: a Jace that stays with no loyalty, and an ability for each', () => {
    let g = game(['Sanctum Lurker']);
    mana(g);
    g = play(g, 'Sanctum Lurker');
    const [jace] = tokens(g, 'alice', 'Jace');
    expect([zone(g, jace!), g.objects[jace!]!.counters.loyalty]).toEqual(['battlefield', 1]);
    onTop(g, 'alice', 'Cat');
    g = settle(use(g, 'alice', jace!, /Surveil/i), { surveil: { kind: 'surveil', top: [], graveyard: g.zones.library.alice!.slice(0, 1) } as never });
    expect([zone(g, jace!), g.objects[jace!]!.counters.loyalty ?? 0]).toEqual(['battlefield', 0]);
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1');
    const plus = legalActions(g, 'alice').filter((a) => a.type === 'activate' && a.object === jace);
    expect(plus).toHaveLength(1);
    g = settle(act(g, plus[0]!));
    expect([g.objects[jace!]!.counters.loyalty, ...life(g, 'alice', 'bob')]).toEqual([2, 21, 19]);
  });

  it('Baron Strucker: once a turn, and only if it was done', () => {
    let g = game(['Baron Strucker, HYDRA Overlord', vanilla('Goon', 'Creature — Human Villain', '{1}{B}')]);
    field(g, 'Baron Strucker, HYDRA Overlord');
    const asked: boolean[] = [];
    const answer = (does: boolean): Kinds => ({ may: () => (asked.push(does), { kind: 'may', yes: does }), ...named(), discard: (p, x) => ({ kind: 'discard', objects: x.zones.hand[(p as { player: string }).player]!.slice(0, 1) }) });
    mana(g);
    g = play(g, 'Goon', {}, answer(false));
    g = play(g, 'Goon', {}, answer(true));
    g = play(g, 'Goon', {}, answer(true));
    expect(asked).toEqual([false, true]);
  });

  it('Extraordinary Journey: X of them, playable by their owners from exile', () => {
    let g = game(['Extraordinary Journey']);
    const [cat, ogre] = [field(g, 'Cat'), field(g, 'Ogre', 'bob')];
    mana(g);
    g = play(g, 'Extraordinary Journey', { x: 2 }, { trigger_targets: { kind: 'trigger_targets', targets: [[obj(cat), obj(ogre)]] } as never });
    expect(zones(g, cat, ogre)).toEqual(['exile', 'exile']);
    const n = hand(g);
    mana(g);
    g = settle(act(g, casts(g, cat)[0]!));
    expect([zone(g, cat), hand(g) - n]).toEqual(['battlefield', 1]);
    g = until(g, 'bob', 'main1');
    mana(g, 'bob');
    expect(casts(g, ogre, 'bob').length).toBeGreaterThan(0);
  });
});

describe('enters, attacks, dies', () => {
  it('Vastwood Hydra: its counters among yours, none at all if you like', () => {
    for (const does of [true, false]) {
      let g = game(['Vastwood Hydra']);
      mana(g);
      const [cat, ogre] = [field(g, 'Cat'), field(g, 'Ogre')];
      g = play(g, 'Vastwood Hydra', { x: 3 });
      const [hydra] = called(g, 'Vastwood Hydra');
      g = play(g, 'Pain', aim(hydra!), { ...(does ? yes : no), choose_objects: [cat, ogre, ogre].map((x) => ({ kind: 'choose_objects', objects: [x] })) as never });
      expect([cat, ogre].map((x) => g.objects[x]!.counters['+1/+1'] ?? 0)).toEqual(does ? [1, 2] : [0, 0]);
    }
  });

  it('G’raha Tia: life for a Hero, once a turn', () => {
    let g = game(["G'raha Tia, Scion Reborn"]);
    field(g, "G'raha Tia, Scion Reborn");
    mana(g);
    g = play(g, 'Costly', {}, pay(true));
    const [hero] = tokens(g, 'alice', 'Hero');
    // Three life for three counters, and five from Costly.
    expect([g.objects[hero!]!.counters['+1/+1'], ...life(g, 'alice')]).toEqual([3, 22]);
    g = play(g, 'Costly', {}, pay(true));
    expect(tokens(g, 'alice', 'Hero')).toHaveLength(1);
  });

  it('Drana: they choose, you get it back a Vampire', () => {
    let g = game(['Drana, the Last Bloodchief']);
    const drana = field(g, 'Drana, the Last Bloodchief');
    const [cat, ogre, legend] = [give(g, 'alice', 'Cat', 'graveyard'), give(g, 'alice', 'Ogre', 'graveyard'), give(g, 'alice', 'Legend', 'graveyard')];
    let who = '';
    g = fight(g, [[drana, player('bob')]], [], {
      choose_objects: (p) => {
        who = (p as { player: string }).player;
        expect((p as { candidates: string[] }).candidates).not.toContain(legend);
        return { kind: 'choose_objects', objects: [cat] };
      },
    });
    expect([who, ...zones(g, cat, ogre), g.objects[cat]!.counters['+1/+1'], [...chars(g, g.objects[cat]!).subtypes].includes('Vampire' as never)]).toEqual(['bob', 'battlefield', 'graveyard', 1, true]);
  });

  it('Caustic Bronco: your life, or theirs with a rider', () => {
    for (const saddled of [false, true]) {
      let g = game(['Caustic Bronco']);
      const horse = field(g, 'Caustic Bronco');
      if (saddled) g.objects[horse]!.saddledTurn = g.turn;
      const [giant] = onTop(g, 'alice', 'Giant');
      g = fight(g, [[horse, player('bob')]], [], named());
      const [p] = size(g, horse);
      expect([zone(g, giant!), ...life(g, 'alice', 'bob')]).toEqual(['hand', saddled ? 20 : 15, 20 - p! - (saddled ? 5 : 0)]);
    }
  });

  it('Industrial Advancement: as deep as the creature was dear', () => {
    let g = game(['Industrial Advancement']);
    field(g, 'Industrial Advancement');
    const ogre = field(g, 'Ogre');
    const top = onTop(g, 'alice', 'Shock', 'Forest', 'Giant', 'Cat');
    let seen = 0;
    g = until(g, 'bob', 'upkeep', { ...yes, sacrifice: { kind: 'sacrifice', objects: [ogre] } as never, choose_objects: (p) => ((seen = ((p as { seen?: string[] }).seen ?? []).length || seen), { kind: 'choose_objects', objects: [top[2]!] }) });
    expect([zone(g, ogre), zone(g, top[2]!), zone(g, top[3]!)]).toEqual(['graveyard', 'battlefield', 'library']);
    expect(g.zones.library.alice![0]).toBe(top[3]);
    void seen;
  });

  it('Apothecary White: a Food for each player attacked', () => {
    let g = game(['Apothecary White'], { players: 3 });
    const white = field(g, 'Apothecary White');
    const [cat, ogre] = [field(g, 'Cat'), field(g, 'Ogre')];
    g = fight(g, [[cat, player('bob')], [ogre, player('carol')]]);
    const food = tokens(g, 'alice', 'Food');
    expect(food).toHaveLength(2);
    mana(g);
    g = settle(use(g, 'alice', white, /Tap X/, { x: 2, costs: { crew: food } }));
    expect(tokens(g, 'alice', 'Human')).toHaveLength(2);
  });

  it('Shriekwood Devourer: lands for the greatest power', () => {
    let g = game(['Shriekwood Devourer']);
    field(g, 'Shriekwood Devourer');
    const ogre = field(g, 'Ogre');
    const all = Array.from({ length: 4 }, () => field(g, 'Forest'));
    all.forEach((x) => (g.objects[x]!.tapped = true));
    g = fight(g, [[ogre, player('bob')]], [], { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[]; max: number }).candidates.slice(0, (p as { max: number }).max) }) });
    expect(all.filter((x) => !g.objects[x]!.tapped)).toHaveLength(3);
  });

  it('Mindblade Render: a card and a life for any number of Warriors', () => {
    let g = game(['Mindblade Render', vanilla('Fighter', 'Creature — Orc Warrior', '{B}')]);
    const all = [field(g, 'Mindblade Render'), field(g, 'Fighter')];
    const n = hand(g);
    g = fight(g, all.map((x) => [x, player('bob')]));
    expect([hand(g) - n, ...life(g, 'alice')]).toEqual([1, 19]);
    const cat = field(g, 'Cat');
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1');
    const m = hand(g);
    g = fight(g, [[cat, player('bob')]]);
    expect(hand(g)).toBe(m);
  });
});

describe('looked at, and chosen', () => {
  it('Crystalline Giant: a kind it hasn’t got', () => {
    let g = game(['Crystalline Giant']);
    const giant = field(g, 'Crystalline Giant');
    g.objects[giant]!.counters = { flying: 1, 'first strike': 1, deathtouch: 1, hexproof: 1, lifelink: 1, menace: 1, reach: 1, trample: 1, '+1/+1': 1 };
    g = until(g, 'alice', 'main2');
    expect(g.objects[giant]!.counters.vigilance).toBe(1);
  });

  it('Elven Passage: untapped if an Elf is beheld', () => {
    for (const elf of [true, false]) {
      let g = game(['Elven Passage']);
      const passage = field(g, 'Elven Passage');
      if (elf) give(g, 'alice', 'Elf', 'hand');
      const [land] = onTop(g, 'alice', 'Forest');
      g = settle(use(g, 'alice', passage, /Search/), { search: { kind: 'search', objects: [land!] } as never, ...named('Elf') });
      expect([zone(g, land!), g.objects[land!]!.tapped]).toEqual(['battlefield', !elf]);
    }
  });

  it('Campfire: commanders from both places, the rest into the library', () => {
    let g = game(['Campfire']);
    const fire = field(g, 'Campfire');
    const [one, two, cat] = [give(g, 'alice', 'Legend', 'command'), give(g, 'alice', 'Ogre', 'graveyard'), give(g, 'alice', 'Cat', 'graveyard')];
    g.objects[one]!.commander = g.objects[two]!.commander = true;
    mana(g);
    g = settle(use(g, 'alice', fire, /Put all commanders/), pick(/Let it go/));
    expect(zones(g, fire, one, two, cat)).toEqual(['exile', 'hand', 'hand', 'library']);
  });

  it('Reconstruct History: one of each kind', () => {
    let g = game(['Reconstruct History']);
    const all = ['Rock', 'Shrine', 'Shock', 'Costly', 'Cat'].map((n) => give(g, 'alice', n, 'graveyard'));
    mana(g);
    const spell = give(g, 'alice', 'Reconstruct History', 'hand');
    expect(() => act(g, { type: 'cast', player: 'alice', object: spell, targets: [[obj(all[4]!)], [], [], [], []] } as Action)).toThrow();
    g = settle(act(g, { type: 'cast', player: 'alice', object: spell, targets: [[obj(all[0]!)], [obj(all[1]!)], [obj(all[2]!)], [obj(all[3]!)], []] } as Action));
    expect(zones(g, ...all, spell)).toEqual(['hand', 'hand', 'hand', 'hand', 'graveyard', 'exile']);
  });

  it('Jolted Awake: energy for its mana value', () => {
    for (const energy of [0, 1]) {
      let g = game(['Jolted Awake']);
      const ogre = give(g, 'alice', 'Ogre', 'graveyard');
      g.players.alice!.counters = { energy } as never;
      mana(g);
      g = play(g, 'Jolted Awake', aim(ogre), pay(true));
      expect([zone(g, ogre), (g.players.alice!.counters as Record<string, number>).energy ?? 0]).toEqual(energy ? ['battlefield', 0] : ['graveyard', 2]);
    }
  });

  it('Kaervek: a copy to cast, for two life', () => {
    let g = game(['Kaervek, the Punisher', vanilla('Doom', 'Sorcery', '{B}', 'Doom deals 2 damage to target player.')]);
    field(g, 'Kaervek, the Punisher');
    const doom = give(g, 'alice', 'Doom', 'graveyard');
    mana(g);
    g = play(g, 'Shock', { targets: [[player('bob')]] }, { ...to(obj(doom)), cast_free: { kind: 'cast_free', cast: true, targets: [[player('bob')]] } as never });
    // (It is a crime of its own, with no card left to copy.)
    expect([zone(g, doom), ...life(g, 'alice', 'bob')]).toEqual(['exile', 18, 16]);
  });
});

describe('planeswalkers', () => {
  it('Chandra, Legacy of Fire: loyalty for cards', () => {
    let g = game(['Chandra, Legacy of Fire']);
    const [chandra, jace] = [loyal(g, 'Chandra, Legacy of Fire', 5), loyal(g, 'Walker', 3)];
    const top = onTop(g, 'alice', 'Shock', 'Cat', 'Ogre');
    g = settle(use(g, 'alice', chandra, /Remove a loyalty/), named('Walker', 'Chandra, Legacy of Fire'));
    expect([g.objects[chandra]!.counters.loyalty, g.objects[jace]!.counters.loyalty, ...zones(g, ...top)]).toEqual([4, 2, 'exile', 'exile', 'library']);
    mana(g);
    expect(casts(g, top[0]!).length).toBeGreaterThan(0);
    g = until(g, 'bob', 'main1');
    expect(life(g, 'bob')).toEqual([18]);
  });

  it('Chandra, Dressed to Kill: red cards only', () => {
    for (const [name, can] of [['Shock', true], ['Cat', false]] as const) {
      let g = game(['Chandra, Dressed to Kill']);
      const chandra = loyal(g, 'Chandra, Dressed to Kill', 3);
      const [top] = onTop(g, 'alice', name);
      g = settle(use(g, 'alice', chandra, /Exile the top card/));
      mana(g);
      expect([zone(g, top!), casts(g, top!).length > 0]).toEqual(['exile', can]);
    }
    let g = game(['Chandra, Dressed to Kill']);
    const chandra = loyal(g, 'Chandra, Dressed to Kill', 7);
    onTop(g, 'alice', 'Shock', 'Cat', 'Ogre', 'Forest', 'Giant');
    g = settle(use(g, 'alice', chandra, /Exile the top five/));
    none(g);
    g.players.alice!.pool.R = 5;
    g = play(g, 'Giant', {}, to(player('bob')));
    expect(life(g, 'bob')).toEqual([15]);
  });

  it('Chandra, Chill of Compliance: the card back, if it is of the kind', () => {
    for (const [name, back] of [['Shock', 'hand'], ['Cat', 'graveyard']] as const) {
      let g = game(['Chandra, Chill of Compliance']);
      const chandra = loyal(g, 'Chandra, Chill of Compliance', 3);
      const [top] = onTop(g, 'alice', name);
      g = settle(use(g, 'alice', chandra, /Surveil/), { surveil: { kind: 'surveil', top: [], graveyard: [top!] } as never });
      expect(zone(g, top!)).toBe(back);
    }
    let g = game(['Chandra, Chill of Compliance']);
    const chandra = loyal(g, 'Chandra, Chill of Compliance', 3);
    const ogre = field(g, 'Ogre', 'bob');
    g = settle(use(g, 'alice', chandra, /stun/, { ...aim(ogre), x: 2 }));
    expect([g.objects[chandra]!.counters.loyalty, g.objects[ogre]!.tapped, g.objects[ogre]!.counters.stun]).toEqual([1, true, 2]);
  });

  it('Zariel: an emblem for a second combat', () => {
    let g = game(['Zariel, Archduke of Avernus']);
    const zariel = loyal(g, 'Zariel, Archduke of Avernus', 6);
    const ogre = field(g, 'Ogre');
    g = settle(use(g, 'alice', zariel, /emblem/));
    let n = 0;
    g = settle(g, {
      ...to(obj(ogre)),
      declare_attackers: () => (n++, { kind: 'declare_attackers', attacks: [{ attacker: ogre, target: player('bob') }] }) as never,
      declare_blockers: { kind: 'declare_blockers', blocks: [] },
    }, (x) => x.step === 'main2' && !x.stack.length && !x.pending);
    expect([n, ...life(g, 'bob')]).toEqual([2, 14]);
  });

  it('Earthshape: the land it was, and those no stronger', () => {
    let g = game(['Earthshape']);
    const [land, cat, giant] = [field(g, 'Forest'), field(g, 'Cat'), field(g, 'Giant')];
    mana(g);
    g = play(g, 'Earthshape', aim(land));
    expect([...size(g, land), has(g, land, 'hexproof'), has(g, cat, 'hexproof'), has(g, giant, 'hexproof')]).toEqual([3, 3, true, true, false]);
    g = play(g, 'Edict', {}, { sacrifice: { kind: 'sacrifice', objects: [land] } as never });
    expect([zone(g, land), g.objects[land]!.tapped]).toEqual(['battlefield', true]);
  });

  it('Gemcutter Buccaneer: Treasures to wear', () => {
    let g = game(['Gemcutter Buccaneer']);
    const pirate = field(g, 'Gemcutter Buccaneer');
    g = play(g, 'Treasure Maker');
    const [treasure] = tokens(g, 'alice', 'Treasure');
    none(g);
    g.players.alice!.pool.C = 1;
    const was = size(g, pirate);
    const equip = legalActions(g, 'alice').filter((a) => a.type === 'activate' && a.object === treasure);
    expect(equip.length).toBeGreaterThan(0);
    g = settle(act(g, { ...equip[0]!, ...aim(pirate) } as Action));
    expect([size(g, pirate), pool(g)]).toEqual([[was[0]! + 2, was[1]], '']);
  });

  it('Radiant Destiny: vigilance with the city’s blessing', () => {
    let g = game(['Radiant Destiny']);
    const [cat, ogre] = [field(g, 'Cat'), field(g, 'Ogre')];
    mana(g);
    g = play(g, 'Radiant Destiny', {}, { as_enters: { kind: 'as_enters', choice: 'Cat' } as never });
    expect([...size(g, cat), ...size(g, ogre), has(g, cat, 'vigilance')]).toEqual([2, 2, 3, 3, false]);
    for (let i = 0; i < 8; i++) field(g, 'Forest');
    g = settle(act(g, { type: 'pass', player: 'alice' } as Action), calm, (x) => x.step !== 'main1');
    expect([has(g, cat, 'vigilance'), has(g, ogre, 'vigilance')]).toEqual([true, false]);
  });

  it('Red Death: goaded, a card for its controller, and mana for its power', () => {
    let g = game(['Red Death, Shipwrecker']);
    const red = field(g, 'Red Death, Shipwrecker');
    const ogre = field(g, 'Ogre', 'bob');
    const n = hand(g, 'bob');
    g = settle(use(g, 'alice', red, /Goad/i, aim(ogre)));
    expect(hand(g, 'bob') - n).toBe(1);
    expect([pool(g), chars(g, g.objects[ogre]!) && g.objects[ogre]!.goadedBy?.length]).toEqual(['1R', 1]);
  });
});

void [pick, many];
