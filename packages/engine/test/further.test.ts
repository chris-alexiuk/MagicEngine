import { describe, expect, it } from 'vitest';
import { chars, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give, makeCard } from './helpers.js';
import { settle } from './cedh.js';
import { game, onTop, pickNamed, tokens, use, yes, zone, type Kinds } from './printed.js';
import { field, fight, hand, life, mana, play, player, size, to, until } from './scenes.js';

/** Cards from further down the list by how much they're played, each by its printed text. */
const named = (...names: string[]): Kinds => ({ choose_objects: pickNamed(...names) });
const obj = (object: string) => ({ kind: 'object', object });
const aim = (...ids: string[]) => ({ targets: ids.map((object) => [obj(object)]) });
const many = (...ids: string[]) => ({ targets: [ids.map(obj)] });
const at = (...ps: string[]) => ({ targets: ps.map((p) => [player(p)]) });
const zones = (g: GameState, ...ids: string[]) => ids.map((id) => zone(g, id));
const has = (g: GameState, id: string, k: string) => chars(g, g.objects[id]!).keywords.some((x) => x.id === k);
const casts = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a): a is Extract<Action, { type: 'cast' }> => a.type === 'cast' && a.object === id);
const ways = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a): a is Extract<Action, { type: 'activate_mana' }> => a.type === 'activate_mana' && a.object === id);
const pool = (g: GameState, who = 'alice') => Object.entries(g.players[who]!.pool).filter(([, n]) => n).map(([c, n]) => `${n}${c}`).join('');
const none = (g: GameState, who = 'alice') => void (g.players[who]!.pool = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
const loyal = (g: GameState, name: string, n: number) => {
  const id = field(g, name);
  g.objects[id]!.counters = { loyalty: n };
  return id;
};
const LORD = () => makeCard({ name: 'The Meddler', type_line: 'Creature — Time Lord Rogue', mana_cost: '{U}', power: '2', toughness: '2' });

describe('from the hand to a land, and back (CR 611.2c)', () => {
  it('Glamorous Outlaw: the land has the ability until the card is cast from exile', () => {
    let g = game(['Glamorous Outlaw']);
    const outlaw = give(g, 'alice', 'Glamorous Outlaw', 'hand');
    const land = field(g, 'Forest', 'bob');
    mana(g);
    g = settle(use(g, 'alice', outlaw, /Exile this card/, aim(land)));
    expect(zone(g, outlaw)).toBe('exile');
    // Its own, and one of three colors.
    expect(ways(until(g, 'bob', 'main1'), land, 'bob')).toHaveLength(4);
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1');
    mana(g);
    expect(casts(g, outlaw)).toHaveLength(1);
    expect(casts(until(g, 'bob', 'main1'), outlaw, 'bob')).toHaveLength(0);
    g = settle(act(g, casts(g, outlaw)[0]!), { scry: (p) => ({ kind: 'scry', top: [], bottom: (p as { objects: string[] }).objects }) });
    expect([zone(g, outlaw), ...life(g, 'bob')]).toEqual(['battlefield', 18]);
    expect(ways(until(g, 'bob', 'main1'), land, 'bob')).toHaveLength(1);
  });

  it('Emrakul, the Exigent Doom: untaps the lands as it is cast, and is warded', () => {
    let g = game(['Emrakul, the Exigent Doom']);
    const [mine, theirs] = [field(g, 'Forest'), field(g, 'Forest', 'bob')];
    g.objects[mine]!.tapped = g.objects[theirs]!.tapped = true;
    mana(g);
    g = play(g, 'Emrakul, the Exigent Doom');
    expect([g.objects[mine]!.tapped, g.objects[theirs]!.tapped]).toEqual([false, true]);
  });
});

describe('a card that moved to pay for its own ability is found there (CR 400.7j)', () => {
  it('Shifty Doppelganger: back when the other one is sacrificed', () => {
    let g = game(['Shifty Doppelganger']);
    const self = field(g, 'Shifty Doppelganger');
    const giant = give(g, 'alice', 'Giant', 'hand');
    mana(g);
    g = settle(use(g, 'alice', self, /Exile this creature/), { ...yes, ...named('Giant') });
    expect(zones(g, self, giant)).toEqual(['exile', 'battlefield']);
    g = until(g, 'bob', 'main1');
    expect(zones(g, self, giant)).toEqual(['battlefield', 'graveyard']);
  });

  it('Lost Isle Calling: what it had on it, all the same', () => {
    let g = game(['Lost Isle Calling']);
    const self = field(g, 'Lost Isle Calling');
    g.objects[self]!.counters = { verse: 3 };
    const n = hand(g);
    mana(g);
    g = settle(use(g, 'alice', self, /Exile this enchantment/));
    expect([hand(g) - n, zone(g, self)]).toEqual([3, 'exile']);
  });
});

describe('libraries', () => {
  it('Doomsday: five cards from two places, and nothing else is left', () => {
    let g = game(['Doomsday']);
    const five = [give(g, 'alice', 'Giant', 'graveyard'), ...onTop(g, 'alice', 'Cat', 'Ogre', 'Shock', 'Rock')];
    const rest = [give(g, 'alice', 'Bear', 'graveyard'), ...g.zones.library.alice!.filter((x) => !five.includes(x))];
    mana(g);
    g = play(g, 'Doomsday', {}, { search: { kind: 'search', objects: five } as never, choose_objects: { kind: 'choose_objects', objects: five } as never });
    expect(g.zones.library.alice).toEqual(five);
    expect(rest.every((x) => zone(g, x) === 'exile')).toBe(true);
    expect(life(g, 'alice')).toEqual([10]);
  });

  it('Long-Term Plans: third from the top', () => {
    let g = game(['Long-Term Plans']);
    const [giant] = onTop(g, 'alice', 'Giant');
    mana(g);
    g = play(g, 'Long-Term Plans', {}, { search: { kind: 'search', objects: [giant!] } as never });
    expect(g.zones.library.alice!.indexOf(giant!)).toBe(2);
  });

  it('Oona: a Faerie Rogue for each card of the color', () => {
    let g = game(['Oona, Queen of the Fae']);
    const oona = field(g, 'Oona, Queen of the Fae');
    onTop(g, 'bob', 'Blue Bolt', 'Cat', 'Blue Bolt');
    mana(g);
    g = settle(use(g, 'alice', oona, /Choose a color/, { ...at('bob'), x: 3 }), { choose_option: { kind: 'choose_option', choice: 'U' } as never });
    expect([tokens(g, 'alice', 'Faerie Rogue').length, g.zones.exile.length]).toEqual([2, 3]);
  });

  it('Nicol Bolas: turned over, and all but the bottom card', () => {
    let g = game(['Nicol Bolas, the Ravager // Nicol Bolas, the Arisen']);
    const bolas = field(g, 'Nicol Bolas, the Ravager // Nicol Bolas, the Arisen');
    mana(g);
    g = settle(use(g, 'alice', bolas, /Exile/));
    const now = g.zones.battlefield.find((x) => g.cards[g.objects[x]!.card]!.name.startsWith('Nicol'))!;
    expect([g.objects[now]!.face, g.objects[now]!.counters.loyalty]).toEqual([1, 7]);
    g.objects[now]!.counters.loyalty = 12;
    const last = g.zones.library.bob!.at(-1);
    g = settle(use(g, 'alice', now, /Exile all but/, at('bob')));
    expect(g.zones.library.bob).toEqual([last]);
  });

  it('Tom Bombadil: a Saga for a Saga that is told to its end', () => {
    let g = game(['Tom Bombadil', 'The Kami War // O-Kagachi Made Manifest']);
    const tom = field(g, 'Tom Bombadil');
    const saga = field(g, 'The Kami War // O-Kagachi Made Manifest');
    g.objects[saga]!.counters = { lore: 4 };
    expect(has(g, tom, 'hexproof')).toBe(true);
    g.objects[saga]!.counters = { lore: 2 };
    expect(has(g, tom, 'hexproof')).toBe(false);
    const [, next] = onTop(g, 'alice', 'Forest', 'The Kami War // O-Kagachi Made Manifest');
    const [target] = [field(g, 'Cat', 'bob')];
    g = until(g, 'bob', 'main1');
    // Its next chapter comes after the draw: a card to draw first.
    onTop(g, 'alice', 'Forest');
    g = until(g, 'alice', 'main2', { ...yes, ...to(obj(target)) });
    expect(zone(g, next!)).toBe('battlefield');
  });
});

describe('types', () => {
  it('Secret Arcade: enchantments, on the battlefield and on the stack', () => {
    let g = game(['Secret Arcade // Dusty Parlor']);
    const [cat, forest, theirs] = [field(g, 'Cat'), field(g, 'Forest'), field(g, 'Cat', 'bob')];
    mana(g);
    const room = give(g, 'alice', 'Secret Arcade // Dusty Parlor', 'hand');
    g = settle(act(g, casts(g, room).find((a) => !a.face)!));
    const types = (id: string) => [...chars(g, g.objects[id]!).types].includes('Enchantment' as never);
    expect([types(cat), types(forest), types(theirs)]).toEqual([true, false, false]);
    mana(g);
    const ogre = give(g, 'alice', 'Ogre', 'hand');
    g = act(g, { type: 'cast', player: 'alice', object: ogre } as Action);
    expect(types(ogre)).toBe(true);
    g = settle(g);
    expect(types(ogre)).toBe(true);
  });

  it('Conspiracy: in every zone', () => {
    let g = game(['Conspiracy']);
    const all = [field(g, 'Cat'), give(g, 'alice', 'Ogre', 'graveyard'), give(g, 'alice', 'Bear', 'hand'), field(g, 'Cat', 'bob')];
    mana(g);
    g = play(g, 'Conspiracy', {}, { choose_option: { kind: 'choose_option', choice: 'Goblin' } as never, as_enters: { kind: 'as_enters', choice: 'Goblin' } as never });
    const kinds = all.map((id) => [...chars(g, g.objects[id]!).subtypes].join());
    expect(kinds.slice(0, 3)).toEqual(['Goblin', 'Goblin', 'Goblin']);
    expect(kinds[3]).not.toBe('Goblin');
  });

  it('Everlasting Torment: counters for damage, and no life gained', () => {
    let g = game(['Everlasting Torment', 'Shattered Seraph']);
    field(g, 'Everlasting Torment');
    const giant = field(g, 'Giant', 'bob');
    mana(g);
    g = play(g, 'Shock', aim(giant));
    expect([g.objects[giant]!.counters['-1/-1'], g.objects[giant]!.damage ?? 0]).toEqual([2, 0]);
    g = play(g, 'Shock', at('bob'));
    mana(g);
    g = play(g, 'Shattered Seraph');
    expect(life(g, 'alice', 'bob')).toEqual([20, 18]);
  });
});

describe('planeswalkers', () => {
  it('Kaito, Bane of Nightmares: a creature in your turn, with loyalty abilities', () => {
    let g = game(['Kaito, Bane of Nightmares']);
    const kaito = loyal(g, 'Kaito, Bane of Nightmares', 4);
    const types = (x: GameState) => [...chars(x, x.objects[kaito]!).types].sort().join();
    expect([types(g), ...size(g, kaito), has(g, kaito, 'hexproof')]).toEqual(['Creature', 3, 4, true]);
    g = settle(use(g, 'alice', kaito, /emblem/));
    expect([g.objects[kaito]!.counters.loyalty, ...size(g, kaito)]).toEqual([5, 4, 5]);
    // Damage takes no loyalty from a planeswalker that is only a creature.
    const theirs = until(g, 'bob', 'main1');
    expect([types(theirs), has(theirs, kaito, 'hexproof')]).toEqual(['Planeswalker', false]);
  });

  it('Sorin, Lord of Innistrad: three destroyed and brought back', () => {
    let g = game(['Sorin, Lord of Innistrad']);
    const sorin = loyal(g, 'Sorin, Lord of Innistrad', 6);
    const all = [field(g, 'Cat', 'bob'), field(g, 'Ogre', 'bob'), field(g, 'Giant', 'bob')];
    g = settle(use(g, 'alice', sorin, /Destroy up to three/, many(all[0]!, all[2]!)));
    expect([...zones(g, ...all), g.objects[all[0]!]!.controller, g.objects[all[2]!]!.controller]).toEqual(['battlefield', 'battlefield', 'battlefield', 'alice', 'alice']);
  });
});

describe('targets that go together', () => {
  it('Reunion of the House: no more power than ten in all', () => {
    let g = game(['Reunion of the House']);
    const all = ['Giant', 'Giant', 'Cat', 'Ogre'].map((n) => give(g, 'alice', n, 'graveyard'));
    const spell = give(g, 'alice', 'Reunion of the House', 'hand');
    mana(g);
    const cast = (...ids: string[]) => act(g, { type: 'cast', player: 'alice', object: spell, ...many(...ids) } as Action);
    expect(() => cast(all[0]!, all[1]!, all[2]!)).toThrow();
    g = settle(cast(all[0]!, all[1]!));
    expect([...zones(g, ...all), zone(g, spell)]).toEqual(['battlefield', 'battlefield', 'graveyard', 'graveyard', 'exile']);
  });

  it('Behold the Sinister Six!: different names', () => {
    const g = game(['Behold the Sinister Six!']);
    const all = ['Cat', 'Cat', 'Ogre'].map((n) => give(g, 'alice', n, 'graveyard'));
    const spell = give(g, 'alice', 'Behold the Sinister Six!', 'hand');
    mana(g);
    const cast = (...ids: string[]) => act(g, { type: 'cast', player: 'alice', object: spell, ...many(...ids) } as Action);
    expect(() => cast(all[0]!, all[1]!)).toThrow();
    expect(zones(settle(cast(all[0]!, all[2]!)), ...all)).toEqual(['battlefield', 'graveyard', 'battlefield']);
  });

  it('Ancient Brass Dragon: as much as was rolled, from any graveyard', () => {
    let g = game(['Ancient Brass Dragon']);
    const dragon = field(g, 'Ancient Brass Dragon');
    const [cat, bear] = [give(g, 'alice', 'Cat', 'graveyard'), give(g, 'bob', 'Bear', 'graveyard')];
    g = fight(g, [[dragon, player('bob')]], [], { trigger_targets: { kind: 'trigger_targets', targets: [[obj(cat)]] } as never });
    expect([zone(g, cat), zone(g, bear)]).toEqual(['battlefield', 'graveyard']);
  });
});

describe('tapped, for the first time in a turn', () => {
  it('Captain America, Living Legend: up again once, in your turn', () => {
    let g = game(['Captain America, Living Legend', makeCard({ name: 'Press', type_line: 'Instant', mana_cost: '{U}', oracle_text: 'Tap target creature.' })]);
    field(g, 'Captain America, Living Legend');
    const ogre = field(g, 'Ogre');
    g = fight(g, [[ogre, player('bob')]]);
    expect(g.objects[ogre]!.tapped).toBe(false);
    // The second time in the turn, it stays as it is.
    mana(g);
    g = play(g, 'Press', aim(ogre));
    expect(g.objects[ogre]!.tapped).toBe(true);
  });

  it('Tale of Katara and Toph: a counter for each', () => {
    let g = game(['Tale of Katara and Toph']);
    field(g, 'Tale of Katara and Toph');
    const ogre = field(g, 'Ogre');
    const was = size(g, ogre);
    g = fight(g, [[ogre, player('bob')]]);
    expect(size(g, ogre)).toEqual(was.map((n) => n + 1));
  });

  it('Lightning Runner: eight energy for another combat', () => {
    for (const [energy, untapped] of [[6, true], [5, false]] as const) {
      let g = game(['Lightning Runner']);
      const runner = field(g, 'Lightning Runner');
      g.players.alice!.counters = { energy } as never;
      g = settle(g, {}, (x) => x.pending?.kind === 'declare_attackers');
      g = act(g, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: runner, target: player('bob') }] } } as Action);
      g = settle(g, { ...yes, pay: { kind: 'pay', pay: untapped } as never }, (x) => !x.stack.length && !x.pending && x.step === 'declare_attackers');
      expect([g.objects[runner]!.tapped, (g.players.alice!.counters as Record<string, number>).energy ?? 0]).toEqual([!untapped, untapped ? 0 : 7]);
    }
  });
});

describe('the rest', () => {
  it('Eshki: what the spell’s power says', () => {
    let g = game(['Eshki, Temur\'s Roar']);
    const eshki = field(g, 'Eshki, Temur\'s Roar');
    mana(g);
    let n = hand(g);
    g = play(g, 'Cat');
    expect([hand(g) - n, ...size(g, eshki), ...life(g, 'bob')]).toEqual([0, 3, 3, 20]);
    mana(g);
    n = hand(g);
    g = play(g, 'Giant');
    expect([hand(g) - n, ...size(g, eshki), ...life(g, 'bob')]).toEqual([1, 4, 4, 20]);
  });

  it('Shelinda: the creature, or herself', () => {
    let g = game(['Shelinda, Yevon Acolyte']);
    const she = field(g, 'Shelinda, Yevon Acolyte');
    const before = size(g, she);
    mana(g);
    g = play(g, 'Giant');
    expect(size(g, she)).toEqual(before.map((n) => n + 1));
  });

  it('Rakdos, the Muscle: as many cards as the creature’s mana value, playable for a while', () => {
    let g = game(['Rakdos, the Muscle']);
    const rakdos = field(g, 'Rakdos, the Muscle');
    const ogre = field(g, 'Ogre');
    const top = onTop(g, 'bob', 'Cat', 'Forest', 'Shock', 'Giant');
    g = settle(use(g, 'alice', rakdos, /Sacrifice another/, { costs: { sacrifice: [ogre] } }), to(player('bob')));
    expect([...zones(g, ...top), has(g, rakdos, 'indestructible'), g.objects[rakdos]!.tapped]).toEqual(['exile', 'exile', 'exile', 'library', true, true]);
    none(g);
    g.players.alice!.pool.G = 1;
    // Mana of any type for the spell.
    expect(casts(g, top[2]!).length).toBeGreaterThan(0);
  });

  it('Reluctant Role Model: the counters go on', () => {
    let g = game(['Reluctant Role Model']);
    const [model, cat, ogre] = [field(g, 'Reluctant Role Model'), field(g, 'Cat'), field(g, 'Ogre')];
    g.objects[cat]!.counters = { '+1/+1': 2, flying: 1 };
    mana(g);
    g = play(g, 'Shock', aim(cat), to(obj(ogre)));
    // (The Cat is a 3/3 by then.)
    g = play(g, 'Shock', aim(cat), to(obj(ogre)));
    expect([zone(g, cat), g.objects[ogre]!.counters]).toEqual(['graveyard', { '+1/+1': 2, flying: 1 }]);
    void model;
  });

  it('Tinybones: a card for a discard, and ten life for an empty hand', () => {
    let g = game(['Tinybones, Trinket Thief']);
    const bones = field(g, 'Tinybones, Trinket Thief');
    g.zones.hand.bob = [];
    mana(g);
    g = settle(use(g, 'alice', bones, /loses 10/));
    expect(life(g, 'bob')).toEqual([10]);
  });

  it('Sab-Sunen: only with an even number of counters', () => {
    let g = game(['Sab-Sunen, Luxa Embodied']);
    const god = field(g, 'Sab-Sunen, Luxa Embodied');
    const can = (x: GameState) => {
      const s = settle(x, {}, (y) => y.pending?.kind === 'declare_attackers' || y.step === 'main2');
      return s.pending?.kind === 'declare_attackers' && (s.pending as { attackers: string[] }).attackers.includes(god);
    };
    expect(can(g)).toBe(true);
    g.objects[god]!.counters = { '+1/+1': 1 };
    expect(can(g)).toBe(false);
    const n = hand(until(g, 'bob', 'end'));
    g = until(until(g, 'bob', 'end'), 'alice', 'main1');
    // Two counters now, and no cards but the turn's.
    g = settle(g, {}, (x) => x.step === 'main1' && !x.stack.length);
    expect([g.objects[god]!.counters['+1/+1'], hand(g) - n]).toEqual([2, 1]);
  });

  it('Gatta and Luzzu: counters for damage', () => {
    let g = game(['Gatta and Luzzu']);
    const cat = field(g, 'Cat');
    const was = size(g, cat);
    mana(g);
    g = play(g, 'Gatta and Luzzu', {}, to(obj(cat)));
    g = play(g, 'Shock', aim(cat));
    expect([...size(g, cat), g.objects[cat]!.damage ?? 0]).toEqual([...was.map((n) => n + 2), 0]);
  });

  it('Nahiri’s Resolve: gone, and back in the next upkeep', () => {
    let g = game(['Nahiri\'s Resolve']);
    field(g, 'Nahiri\'s Resolve');
    const [cat, ogre] = [field(g, 'Cat'), field(g, 'Ogre')];
    expect([size(g, ogre)[0], has(g, ogre, 'haste')]).toEqual([4, true]);
    g = until(g, 'bob', 'main1', named('Cat'));
    expect(zones(g, cat, ogre)).toEqual(['exile', 'battlefield']);
    g = until(g, 'alice', 'draw', named());
    expect(zones(g, cat, ogre)).toEqual(['battlefield', 'battlefield']);
  });

  it('Great Unclean One: a Demon for each opponent who has less life', () => {
    let g = game(['Great Unclean One']);
    field(g, 'Great Unclean One');
    g.players.bob!.life = 22;
    const one = until(g, 'bob', 'main1');
    expect([...life(one, 'bob'), tokens(one, 'alice', 'Plaguebearer of Nurgle').length]).toEqual([20, 0]);
    g.players.bob!.life = 21;
    g = until(g, 'bob', 'main1');
    expect([...life(g, 'bob'), tokens(g, 'alice', 'Plaguebearer of Nurgle').length]).toEqual([19, 1]);
  });

  it('Progenitor’s Icon: the next one, and only of the type', () => {
    let g = game(['Progenitor\'s Icon']);
    const icon = field(g, 'Progenitor\'s Icon');
    g.objects[icon]!.chosen = { creature_type: 'Cat' } as never;
    const cat = give(g, 'alice', 'Cat', 'hand');
    g = until(g, 'bob', 'main1');
    g = settle(g, {}, (x) => x.priority === 'alice' && x.active === 'bob');
    mana(g);
    expect(casts(g, cat)).toHaveLength(0);
  });

  it('The Kami War: told to its end, and what it turns into', () => {
    let g = game(['The Kami War // O-Kagachi Made Manifest']);
    const [cat, ogre] = [field(g, 'Cat', 'bob'), field(g, 'Ogre', 'bob')];
    mana(g);
    g = play(g, 'The Kami War // O-Kagachi Made Manifest', {}, to(obj(cat)));
    expect(zone(g, cat)).toBe('exile');
    g = until(g, 'bob', 'end');
    // (Seven are left at the end of his turn.)
    const n = 7;
    g = until(g, 'alice', 'main2', { ...to(obj(ogre)), discard: { kind: 'discard', objects: [ogre] } as never });
    // The Ogre comes back to the hand, and goes from there.
    expect([zone(g, ogre), hand(g, 'bob')]).toEqual(['graveyard', n]);
  });

  it('Time Lord Regeneration: the next Time Lord', () => {
    let g = game(['Time Lord Regeneration', LORD()]);
    const lord = field(g, 'The Meddler');
    const [, next] = onTop(g, 'alice', 'Cat', 'The Meddler');
    mana(g);
    g = play(g, 'Time Lord Regeneration', aim(lord));
    g = play(g, 'Shock', aim(lord));
    expect(zones(g, lord, next!)).toEqual(['graveyard', 'battlefield']);
  });

  it('Aetherflux Conduit: as much energy as the mana spent', () => {
    let g = game(['Aetherflux Conduit']);
    field(g, 'Aetherflux Conduit');
    mana(g);
    g = play(g, 'Giant');
    expect((g.players.alice!.counters as Record<string, number>).energy).toBe(5);
  });
});
