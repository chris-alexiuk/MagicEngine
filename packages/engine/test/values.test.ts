import { describe, expect, it } from 'vitest';
import { chars, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give, makeCard } from './helpers.js';
import { settle } from './cedh.js';
import { CARD, game, no, onTop, pickNamed, tokens, use, yes, zone, type Kinds } from './printed.js';
import { field, fight, hand, life, mana, pay, pick, play, player, size, to, until } from './scenes.js';

/** Mana, and mana values: what is worked out from a card's mana value, what a cost took, and what mana may be spent on. */
const named = (...names: string[]): Kinds => ({ choose_objects: pickNamed(...names) });
const obj = (object: string) => ({ kind: 'object', object });
const aim = (...ids: string[]) => ({ targets: ids.map((object) => [obj(object)]) });
const at = (...ps: string[]) => ({ targets: ps.map((p) => [player(p)]) });
const zones = (g: GameState, ...ids: string[]) => ids.map((id) => zone(g, id));
const bare = (g: GameState, ...who: string[]) => who.forEach((p) => (g.zones.hand[p] = []));
const pool = (g: GameState, who = 'alice') => Object.entries(g.players[who]!.pool).filter(([, n]) => n).map(([c, n]) => `${n}${c}`).join('');
const ways = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a): a is Extract<Action, { type: 'activate_mana' }> => a.type === 'activate_mana' && a.object === id);
const castable = (g: GameState, id: string, who = 'alice') => legalActions(g, who).some((a) => a.type === 'cast' && a.object === id);
const loyal = (g: GameState, name: string, n: number) => {
  const id = field(g, name);
  g.objects[id]!.counters = { loyalty: n };
  return id;
};

describe('mana of what a cost took (CR 107.3)', () => {
  it('Molten Slagheap: any number of counters, in any mix of the two colors', () => {
    const g = game(['Molten Slagheap']);
    const land = field(g, 'Molten Slagheap');
    g.objects[land]!.counters = { storage: 3 };
    Object.assign(g.players.alice!.pool, { C: 1 });
    const all = ways(g, land).filter((a) => a.ability === 1);
    expect(all.map((a) => a.choice).sort()).toEqual(['B', 'BB', 'BBB', 'BBR', 'BR', 'BRR', 'R', 'RR', 'RRR']);
    const two = act(g, all.find((a) => a.choice === 'BR')!);
    expect([pool(two), two.objects[land]!.counters.storage]).toEqual(['1B1R', 1]);
    const three = act(g, all.find((a) => a.choice === 'BRR')!);
    expect([pool(three), three.objects[land]!.counters.storage ?? 0]).toEqual(['1B2R', 0]);
  });

  it('Crucible of the Spirit Dragon: for Dragons only', () => {
    let g = game(['Crucible of the Spirit Dragon', 'Darigaaz, the Igniter']);
    const land = field(g, 'Crucible of the Spirit Dragon');
    g.objects[land]!.counters = { storage: 2 };
    g = act(g, ways(g, land).find((a) => a.choice === 'WR')!);
    const [cat] = [give(g, 'alice', 'Cat', 'hand')];
    expect(castable(g, cat)).toBe(false);
    Object.assign(g.players.alice!.pool, { B: 1, G: 1, C: 3 });
    expect(castable(g, give(g, 'alice', 'Darigaaz, the Igniter', 'hand'))).toBe(true);
  });

  it('Hazel of the Rootbloom: a mana for each token tapped; and two copies of a Squirrel', () => {
    let g = game(['Hazel of the Rootbloom', 'Fertile Imagination']);
    const hazel = field(g, 'Hazel of the Rootbloom');
    bare(g, 'bob');
    give(g, 'bob', 'Cat', 'hand');
    mana(g);
    g = play(g, 'Fertile Imagination', at('bob'), { ...named(), choose_option: { kind: 'choose_option', choice: 'Creature' } as never });
    g.players.alice!.pool = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
    const all = ways(g, hazel);
    expect(all.map((a) => a.choice!.toString().length).every((n) => n === 2)).toBe(true);
    g = act(g, all.find((a) => a.choice === 'UR')!);
    expect([pool(g), ...life(g, 'alice'), tokens(g, 'alice', 'Saproling').every((x) => g.objects[x]!.tapped)]).toEqual(['1U1R', 18, true]);
    const token = tokens(g, 'alice', 'Saproling')[0]!;
    g = until(g, 'alice', 'end', to(obj(token)));
    expect(tokens(g, 'alice', 'Saproling')).toHaveLength(3);
  });

  it('Springjack Pasture: as many Goats as are chosen, and that much life', () => {
    let g = game(['Springjack Pasture', makeCard({ name: 'Billy', type_line: 'Creature — Goat', mana_cost: '{W}', power: '0', toughness: '1' })]);
    const land = field(g, 'Springjack Pasture');
    const goats = [1, 2, 3].map(() => field(g, 'Billy'));
    const way = ways(g, land).find((a) => a.choice === 'G')!;
    g = act(g, { ...way, costs: { sacrifice: goats.slice(0, 2) } } as Action);
    expect([pool(g), ...life(g, 'alice'), ...zones(g, ...goats)]).toEqual(['2G', 22, 'graveyard', 'graveyard', 'battlefield']);
  });

  it('Haruspex: +1/+1 counters for mana of one color', () => {
    let g = game(['Haruspex']);
    const id = field(g, 'Haruspex');
    g.objects[id]!.counters = { '+1/+1': 3 };
    g = act(g, ways(g, id).find((a) => a.choice === 'B')!);
    expect(pool(g)).toBe('3B');
  });

  it('Meteor Crater, Corrupted Grafstone and Katilda: a color of something', () => {
    const g = game(['Meteor Crater', 'Corrupted Grafstone', 'Katilda, Dawnhart Prime']);
    const crater = field(g, 'Meteor Crater');
    const stone = field(g, 'Corrupted Grafstone');
    expect(ways(g, crater).map((a) => a.choice)).toEqual([undefined]);
    field(g, 'Cat');
    field(g, 'Ogre');
    give(g, 'alice', 'Blue Bolt', 'graveyard');
    expect(ways(g, crater).map((a) => a.choice).sort()).toEqual(['R', 'W']);
    expect(ways(g, stone).map((a) => a.choice)).toEqual(['U']);
    const katilda = field(g, 'Katilda, Dawnhart Prime');
    expect(ways(g, katilda).map((a) => a.choice).sort()).toEqual(['G', 'W']);
  });
});

describe('what mana may be spent on (CR 106.6)', () => {
  it('Heartwood Crafter: not for spells from the hand', () => {
    let g = game(['Heartwood Crafter // Soul Tether']);
    const elf = field(g, 'Heartwood Crafter // Soul Tether');
    g = act(g, ways(g, elf)[0]!);
    expect(castable(g, give(g, 'alice', 'Sword', 'hand'))).toBe(false);
    const sword = field(g, 'Sword');
    expect(legalActions(g, 'alice').some((a) => a.type === 'activate' && a.object === sword)).toBe(true);
  });

  it('Thran Turbine: for no spell at all', () => {
    let g = game(['Thran Turbine']);
    field(g, 'Thran Turbine');
    g = until(g, 'bob', 'end');
    g = until(g, 'alice', 'upkeep', { ...yes, ...pick(/2|C/) });
    expect(g.players.alice!.restricted?.reduce((n, r) => n + r.amount, 0)).toBe(2);
    expect(castable(g, give(g, 'alice', 'Rock', 'hand'))).toBe(false);
  });

  it('Queen’s Diamond: for a commander only', () => {
    let g = game(['Queen\'s Diamond']);
    const id = field(g, 'Queen\'s Diamond');
    g.objects[id]!.counters = { charge: 3 };
    g = act(g, ways(g, id).find((a) => a.choice === 'W')!);
    expect(castable(g, give(g, 'alice', 'Cat', 'hand'))).toBe(false);
  });

  it('Gallifrey Council Chamber: Time Lord is one creature type (CR 205.3m)', () => {
    let g = game(['Gallifrey Council Chamber', makeCard({ name: 'The Meddler', type_line: 'Creature — Time Lord Rogue', mana_cost: '{U}', power: '2', toughness: '2' })]);
    const land = field(g, 'Gallifrey Council Chamber');
    const lord = give(g, 'alice', 'The Meddler', 'hand');
    expect([...chars(g, g.objects[lord]!).subtypes]).toEqual(['Time Lord', 'Rogue']);
    const all = ways(g, land).filter((a) => a.choice === 'U');
    g = act(g, all.at(-1)!);
    expect([castable(g, lord), castable(g, give(g, 'alice', 'Blue Bolt', 'hand'))]).toEqual([true, false]);
  });

  it('Jade Orb of Dragonkind and Forger’s Foundry: something happens to the spell it is spent on', () => {
    let g = game(['Jade Orb of Dragonkind', makeCard({ name: 'Whelp', type_line: 'Creature — Dragon', mana_cost: '{G}', power: '1', toughness: '1' }), 'Forger\'s Foundry']);
    const orb = field(g, 'Jade Orb of Dragonkind');
    g = act(g, ways(g, orb)[0]!);
    const whelp = give(g, 'alice', 'Whelp', 'hand');
    g = settle(act(g, { type: 'cast', player: 'alice', object: whelp } as Action));
    expect([...size(g, whelp), chars(g, g.objects[whelp]!).keywords.some((k) => k.id === 'hexproof')]).toEqual([2, 2, true]);
    g = until(g, 'alice', 'main2');
    const foundry = field(g, 'Forger\'s Foundry');
    g = act(g, ways(g, foundry)[0]!);
    const bolt = give(g, 'alice', 'Blue Bolt', 'hand');
    g = settle(act(g, { type: 'cast', player: 'alice', object: bolt, ...at('bob') } as Action), yes);
    expect(zone(g, bolt)).toBe('exile');
  });
});

describe('odd or even', () => {
  it('Extinction Event and Mutinous Massacre', () => {
    let g = game(['Extinction Event', 'Mutinous Massacre']);
    const [cat, ogre, elf] = [field(g, 'Cat'), field(g, 'Ogre', 'bob'), field(g, 'Bear', 'bob')];
    mana(g);
    g = play(g, 'Extinction Event', {}, pick(/odd/));
    expect(zones(g, cat, ogre, elf)).toEqual(['exile', 'exile', 'battlefield']);
    const [giant, more] = [field(g, 'Giant', 'bob'), field(g, 'Bear', 'bob')];
    mana(g);
    g = play(g, 'Mutinous Massacre', {}, pick(/even/));
    expect(zones(g, elf, giant, more)).toEqual(['graveyard', 'battlefield', 'graveyard']);
    expect(g.objects[giant]!.controller).toBe('alice');
  });
});

describe('“When you … this way”, for that card’s mana value (CR 603.12)', () => {
  it('The Ancient One: mills as many as the discarded card’s mana value', () => {
    let g = game(['The Ancient One']);
    const old = field(g, 'The Ancient One');
    bare(g, 'alice');
    const giant = give(g, 'alice', 'Giant', 'hand');
    const n = g.zones.library.bob!.length;
    mana(g);
    g = settle(use(g, 'alice', old, /Draw/), { discard: (p) => ({ kind: 'discard', objects: [giant] }) as never, ...named('Giant'), ...to(player('bob')) });
    expect(n - g.zones.library.bob!.length).toBe(5);
  });

  it('Argentum Masticore: destroys something no dearer than what was discarded, or goes itself', () => {
    let g = game(['Argentum Masticore']);
    const cat = field(g, 'Argentum Masticore', 'bob');
    const [sword, giant] = [field(g, 'Sword'), field(g, 'Giant')];
    g = until(g, 'alice', 'end');
    bare(g, 'bob');
    give(g, 'bob', 'Ogre', 'hand');
    let offered: string[] = [];
    g = until(g, 'bob', 'draw', { ...yes, ...pay(true), ...named('Ogre'), trigger_targets: (p) => ((offered = ((p as { choices?: { candidates: { object: string }[] }[]; prompts?: { candidates: { object: string }[] }[] }).prompts ?? []).flatMap((x) => x.candidates.map((c) => c.object))), { kind: 'trigger_targets', targets: [[obj(sword)]] }) as never });
    expect([zone(g, sword), zone(g, giant), zone(g, cat)]).toEqual(['graveyard', 'battlefield', 'battlefield']);
    expect(offered.includes(giant)).toBe(false);
  });

  it('Hidetsugu, Devouring Chaos: the exiled card’s, and a land is nothing', () => {
    for (const [top, n] of [['Giant', 15], ['Forest', 20]] as const) {
      let g = game(['Hidetsugu, Devouring Chaos']);
      const ogre = field(g, 'Hidetsugu, Devouring Chaos');
      const [card] = onTop(g, 'alice', top);
      mana(g);
      g = settle(use(g, 'alice', ogre, /Exile the top/), to(player('bob')));
      expect([...life(g, 'bob'), zone(g, card!)]).toEqual([n, 'exile']);
    }
  });

  it('Calibrated Blast: the nonland card found, though it is back in the library', () => {
    let g = game(['Calibrated Blast']);
    onTop(g, 'alice', 'Forest', 'Forest', 'Giant');
    mana(g);
    g = play(g, 'Calibrated Blast', {}, to(player('bob')));
    expect(life(g, 'bob')).toEqual([15]);
  });

  it('Yuna’s Whistle: into the hand, and that many counters', () => {
    let g = game(['Yuna\'s Whistle']);
    const cat = field(g, 'Cat');
    const [, giant] = onTop(g, 'alice', 'Forest', 'Giant');
    mana(g);
    g = play(g, 'Yuna\'s Whistle', {}, to(obj(cat)));
    expect([zone(g, giant!), ...size(g, cat)]).toEqual(['hand', 6, 6]);
  });

  it('Augusta, Order Returned: as many counters as nonland cards were exiled', () => {
    let g = game(['Augusta, Order Returned']);
    const augusta = field(g, 'Augusta, Order Returned');
    give(g, 'alice', 'Cat', 'graveyard');
    give(g, 'bob', 'Cat', 'graveyard');
    const before = size(g, augusta);
    g = fight(g, [[augusta, player('bob')]], [], { ...to(obj(augusta)), choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) as never });
    expect(size(g, augusta)).toEqual(before.map((n) => n + 2));
  });
});

describe('compared with a number', () => {
  it('Squirming Emergence: as many permanent cards as are in the graveyard, itself not counted', () => {
    let g = game(['Squirming Emergence']);
    const ogre = give(g, 'alice', 'Ogre', 'graveyard');
    const reach = () => legalActions(g, 'alice').some((a) => a.type === 'cast' && g.cards[g.objects[a.object]!.card]!.name === 'Squirming Emergence');
    give(g, 'alice', 'Squirming Emergence', 'hand');
    mana(g);
    expect(reach()).toBe(false);
    give(g, 'alice', 'Cat', 'graveyard');
    give(g, 'alice', 'Forest', 'graveyard');
    expect(reach()).toBe(true);
    g = play(g, 'Squirming Emergence', aim(ogre));
    expect(zone(g, ogre)).toBe('battlefield');
  });

  it('Mists of Lórien: everything with that mana value', () => {
    let g = game(['Mists of Lórien']);
    const all = [field(g, 'Ogre', 'bob'), field(g, 'Ogre'), field(g, 'Cat', 'bob'), field(g, 'Forest', 'bob')];
    mana(g);
    g = play(g, 'Mists of Lórien', aim(all[0]!));
    expect(zones(g, ...all)).toEqual(['hand', 'hand', 'battlefield', 'battlefield']);
  });

  it('Quag Feast, Glissa Sunseeker and Viashino Heretic', () => {
    let g = game(['Quag Feast', 'Glissa Sunseeker', 'Viashino Heretic']);
    const [ogre, giant] = [field(g, 'Ogre', 'bob'), field(g, 'Giant', 'bob')];
    mana(g);
    give(g, 'alice', 'Cat', 'graveyard');
    // Two milled and one there: 3.
    g = play(g, 'Quag Feast', aim(giant));
    expect(zone(g, giant)).toBe('battlefield');
    g.zones.graveyard.alice = g.zones.graveyard.alice!.slice(0, 1);
    g = play(g, 'Quag Feast', aim(ogre));
    expect(zone(g, ogre)).toBe('graveyard');
    const sword = field(g, 'Sword', 'bob');
    const glissa = field(g, 'Glissa Sunseeker');
    g.players.alice!.pool = { W: 0, U: 0, B: 0, R: 0, G: 2, C: 0 };
    let h = settle(use(g, 'alice', glissa, /Destroy/, aim(sword)));
    expect(zone(h, sword)).toBe('battlefield');
    g.players.alice!.pool = { W: 0, U: 0, B: 0, R: 0, G: 1, C: 0 };
    h = settle(use(g, 'alice', glissa, /Destroy/, aim(sword)));
    expect(zone(h, sword)).toBe('graveyard');
    const heretic = field(g, 'Viashino Heretic');
    mana(g);
    const rock = field(g, 'Big Rock', 'bob');
    g = settle(use(g, 'alice', heretic, /Destroy/, aim(rock)));
    expect([zone(g, rock), ...life(g, 'bob')]).toEqual(['graveyard', 15]);
  });

  it('Webstrike Elite: the X it was cycled for', () => {
    let g = game(['Webstrike Elite']);
    const [sword, rock] = [field(g, 'Sword', 'bob'), field(g, 'Rock', 'bob')];
    const elite = give(g, 'alice', 'Webstrike Elite', 'hand');
    mana(g);
    const way = legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === elite)!;
    g = settle(act(g, { ...way, x: 2 } as Action), to(obj(rock)));
    expect(zones(g, sword, rock)).toEqual(['battlefield', 'graveyard']);
  });

  it('Angrath: given back, or sacrificed if it is cheap', () => {
    let g = game(['Angrath, the Flame-Chained']);
    const angrath = loyal(g, 'Angrath, the Flame-Chained', 7);
    const [cat, giant] = [field(g, 'Cat', 'bob'), field(g, 'Giant', 'bob')];
    const steal = (x: GameState, id: string) => until(settle(use(x, 'alice', angrath, /Gain control/, aim(id))), 'bob', 'main1');
    expect(zone(steal(g, cat), cat)).toBe('graveyard');
    g = steal(g, giant);
    expect([zone(g, giant), g.objects[giant]!.controller]).toEqual(['battlefield', 'bob']);
  });

  it('Enchanter’s Bane: pay with the enchantment or with life', () => {
    for (const give_ of [true, false]) {
      let g = game(['Enchanter\'s Bane']);
      field(g, 'Enchanter\'s Bane');
      const shrine = field(g, 'Shrine', 'bob');
      g = until(g, 'bob', 'main1', { ...to(obj(shrine)), ...(give_ ? yes : no) });
      expect([zone(g, shrine), ...life(g, 'bob')]).toEqual(give_ ? ['graveyard', 20] : ['battlefield', 18]);
    }
  });
});

describe('spells cast from among some cards, for nothing', () => {
  it('Kaya the Inexorable: a legendary spell from three places', () => {
    let g = game(['Kaya the Inexorable']);
    const kaya = loyal(g, 'Kaya the Inexorable', 7);
    const all = [give(g, 'alice', 'Legend', 'graveyard'), give(g, 'alice', 'Cat', 'graveyard')];
    g = settle(use(g, 'alice', kaya, /emblem/));
    let offered: string[] = [];
    g = until(g, 'alice', 'draw', { ...yes, choose_objects: (p) => ((offered = (p as { candidates: string[] }).candidates), { kind: 'choose_objects', objects: offered.slice(0, 1) }) as never });
    expect(zones(g, ...all)).toEqual(['battlefield', 'graveyard']);
  });

  it('Chandra Ablaze and Izzet Chemister', () => {
    let g = game(['Chandra Ablaze', 'Izzet Chemister']);
    const chandra = loyal(g, 'Chandra Ablaze', 7);
    const all = [give(g, 'alice', 'Shock', 'graveyard'), give(g, 'alice', 'Blue Bolt', 'graveyard')];
    const every: Kinds = { cast_free: { kind: 'cast_free', cast: true, ...at('bob') } as never, choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) as never };
    g = settle(use(g, 'alice', chandra, /Cast any number/), every);
    expect([...life(g, 'bob'), zone(g, all[1]!)]).toEqual([18, 'graveyard']);
  });

  it('Author of Shadows: one nonland card, for as long as it stays exiled', () => {
    let g = game(['Author of Shadows']);
    const all = [give(g, 'bob', 'Cat', 'graveyard'), give(g, 'bob', 'Ogre', 'graveyard'), give(g, 'bob', 'Forest', 'graveyard')];
    mana(g);
    g = play(g, 'Author of Shadows', {}, named('Ogre'));
    expect(zones(g, ...all)).toEqual(['exile', 'exile', 'exile']);
    expect([castable(g, all[0]!), castable(g, all[1]!)]).toEqual([false, true]);
  });

  it('Galvanoth and Knowledge Exploitation', () => {
    let g = game(['Galvanoth', 'Knowledge Exploitation']);
    field(g, 'Galvanoth');
    g = until(g, 'bob', 'end');
    const [draw] = onTop(g, 'alice', 'Free Draw');
    g = until(g, 'alice', 'main1', { ...yes, ...named('Free Draw') });
    expect(zone(g, draw!)).toBe('graveyard');
    const theirs = give(g, 'bob', 'Free Draw', 'library');
    const n = hand(g);
    mana(g);
    g = play(g, 'Knowledge Exploitation', at('bob'), { ...yes, search: { kind: 'search', objects: [theirs] } as never, ...named('Free Draw') });
    expect([zone(g, theirs), g.objects[theirs]!.owner, hand(g)]).toEqual(['graveyard', 'bob', n + 1]);
  });
});

describe('the top of a library', () => {
  it('Demonlord Belzenlok: again after a dear one, and a point of damage for each', () => {
    let g = game(['Demonlord Belzenlok']);
    bare(g, 'alice');
    const top = onTop(g, 'alice', 'Forest', 'Giant', 'Forest', 'Cat', 'Ogre');
    mana(g);
    g = play(g, 'Demonlord Belzenlok');
    expect([...zones(g, ...top), ...life(g, 'alice')]).toEqual(['exile', 'hand', 'exile', 'hand', 'library', 18]);
  });

  it('Duskmantle Seer: every player’s own card', () => {
    let g = game(['Duskmantle Seer']);
    field(g, 'Duskmantle Seer');
    g = until(g, 'bob', 'end');
    const [giant] = onTop(g, 'alice', 'Giant');
    const [cat] = onTop(g, 'bob', 'Cat');
    g = until(g, 'alice', 'draw');
    expect([...life(g, 'alice', 'bob'), ...zones(g, giant!, cat!)]).toEqual([15, 19, 'hand', 'hand']);
  });

  it('Delver of Secrets and Runo Stromkirk: turned over by a card you show', () => {
    for (const [name, card, turns] of [['Delver of Secrets // Insectile Aberration', 'Shock', true], ['Delver of Secrets // Insectile Aberration', 'Cat', false], ['Runo Stromkirk // Krothuss, Lord of the Deep', 'Giant', false]] as const) {
      let g = game([name]);
      const id = field(g, name);
      g = until(g, 'bob', 'end');
      const [top] = onTop(g, 'alice', card);
      g = until(g, 'alice', 'draw', { ...yes, ...named() });
      expect([g.objects[id]!.face === 1, zone(g, top!)]).toEqual([turns, 'hand']);
    }
  });

  it('Sorin the Mirthless: the card for its mana value in life', () => {
    let g = game(['Sorin the Mirthless']);
    const sorin = loyal(g, 'Sorin the Mirthless', 4);
    const [ogre] = onTop(g, 'alice', 'Ogre');
    g = settle(use(g, 'alice', sorin, /Look at the top/), { ...yes, ...named() });
    expect([zone(g, ogre!), ...life(g, 'alice')]).toEqual(['hand', 17]);
  });
});
void CARD;
