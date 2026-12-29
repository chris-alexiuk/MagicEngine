import { describe, expect, it } from 'vitest';
import { chars, legalActions, manaValueOf, power, toughness, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { on, settle, vanilla } from './cedh.js';
import { cast, DISCARD, game, hit, lands, onTop, tokens, yes, zone, type Kinds } from './printed.js';

/** "Repeat this process" (CR 608.2c) and flip cards (CR 710): the cards as printed. */
const calm: Kinds = { ...DISCARD, declare_attackers: { kind: 'declare_attackers', attacks: [] }, declare_blockers: { kind: 'declare_blockers', blocks: [] } };
const until = (g: GameState, player: string, step: string, more: Kinds = {}): GameState => settle(g, { ...calm, ...more }, (x) => x.active === player && x.step === step && !x.pending && !x.stack.length);
const mana = (g: GameState, player = 'alice', n = 20) => Object.assign(g.players[player]!.pool, { W: n, U: n, B: n, R: n, G: n, C: n });
const field = (g: GameState, name: string, player = 'alice') => {
  const id = give(g, player, name, 'battlefield');
  Object.assign(g.objects[id]!, { sick: false });
  return id;
};
const play = (g: GameState, name: string, more: object = {}, replies: Kinds = {}) => settle(cast(g, 'alice', give(g, 'alice', name, 'hand'), more), replies);
const use = (g: GameState, object: string, more: object = {}, replies: Kinds = {}) => {
  const found = legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === object);
  if (!found) throw new Error('not offered');
  return settle(act(g, { ...found, ...more } as Action), replies);
};
const RED = vanilla('Red One', 'Sorcery', '{R}');
const RED2 = vanilla('Red Two', 'Sorcery', '{1}{R}');
const BLUE = vanilla('Blue One', 'Sorcery', '{U}');
const GREEN = vanilla('Green One', 'Sorcery', '{G}');
const library = (g: GameState, player: string, ...names: string[]) => {
  g.zones.library[player] = [];
  return onTop(g, player, ...names);
};
const says = (g: GameState, id: string) => {
  const c = chars(g, g.objects[id]!);
  return { name: c.name, size: [power(g, g.objects[id]!), toughness(g, g.objects[id]!)], colors: [...c.colors], legendary: c.supertypes.includes('Legendary') };
};

describe('repeat this process', () => {
  it('Grindstone: until the two cards of one time round share no color', () => {
    let g = game(['Grindstone', RED, RED2, BLUE, GREEN]);
    mana(g);
    const stone = field(g, 'Grindstone');
    const ids = library(g, 'bob', 'Red One', 'Red Two', 'Red One', 'Red Two', 'Red One', 'Blue One', 'Red One', 'Red Two');
    g = use(g, stone, { targets: [[{ kind: 'player', player: 'bob' }]] });
    // (Red cards of the rounds before don't count for the third.)
    expect(ids.map((x) => zone(g, x))).toEqual([...Array(6).fill('graveyard'), 'library', 'library']);
  });

  it("Sphinx's Tutelage doesn't count lands, and ends when the library does", () => {
    let g = game(["Sphinx's Tutelage", RED, RED2]);
    field(g, "Sphinx's Tutelage");
    const at = { trigger_targets: { kind: 'trigger_targets', targets: [[{ kind: 'player', player: 'bob' }]] } as never };
    const kept = library(g, 'bob', 'Red One', 'Red Two', 'Red One', 'Red Two');
    g = play(g, 'Free Draw', {}, at);
    expect(kept.map((x) => zone(g, x))).toEqual(Array(4).fill('graveyard'));
    const more = library(g, 'bob', 'Forest', 'Forest', 'Red One', 'Red Two');
    g = play(g, 'Free Draw', {}, at);
    expect(more.map((x) => zone(g, x))).toEqual(['graveyard', 'graveyard', 'library', 'library']);
  });

  it('Primal Surge: permanents one after another, up to the first card that is none', () => {
    let g = game(['Primal Surge', RED]);
    mana(g);
    const ids = library(g, 'alice', 'Ogre', 'Forest', 'Red One', 'Cat');
    const spell = give(g, 'alice', 'Primal Surge', 'hand');
    g = settle(cast(g, 'alice', spell), yes);
    expect(ids.map((x) => zone(g, x))).toEqual(['battlefield', 'battlefield', 'exile', 'library']);
  });

  it('Countryside Crusher grows by each land it throws away', () => {
    let g = game(['Countryside Crusher', RED]);
    const giant = field(g, 'Countryside Crusher');
    g = until(g, 'bob', 'main1');
    const ids = library(g, 'alice', 'Forest', 'Forest', 'Red One', 'Forest');
    g = until(g, 'alice', 'upkeep');
    expect([ids.map((x) => zone(g, x)), g.objects[giant]!.counters['+1/+1']]).toEqual([['graveyard', 'graveyard', 'library', 'library'], 2]);
  });

  it('Zimone and Dina: a second time with eight lands, and never a third', () => {
    for (const [n, cards] of [[8, 2], [4, 1]] as const) {
      let g = game(['Zimone and Dina']);
      const [both, cat] = [field(g, 'Zimone and Dina'), field(g, 'Cat')];
      lands(g, 'alice', n);
      const start = g.zones.hand.alice!.length;
      g = use(g, both, {}, { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.includes(cat) ? [cat] : [] }) as never, may: { kind: 'may', yes: false } });
      expect(g.zones.hand.alice!.length - start).toBe(cards);
    }
  });

  it('Rally the Horde counts all of them at the end', () => {
    let g = game(['Rally the Horde', RED]);
    mana(g);
    library(g, 'alice', 'Red One', 'Forest', 'Red One', 'Red One', 'Red One', 'Forest', 'Red One');
    g = play(g, 'Rally the Horde');
    expect([tokens(g, 'alice', 'Warrior').length, g.zones.library.alice!.length]).toEqual([4, 1]);
  });

  it('Invoke Despair: a creature, an enchantment and a planeswalker, or 2 life and a card each', () => {
    let g = game(['Invoke Despair']);
    mana(g);
    const [ogre, shrine] = [field(g, 'Ogre', 'bob'), field(g, 'Shrine', 'bob')];
    const [life, cards] = [g.players.bob!.life, g.zones.hand.alice!.length];
    g = play(g, 'Invoke Despair', { targets: [[{ kind: 'player', player: 'bob' }]] });
    expect([zone(g, ogre), zone(g, shrine), g.players.bob!.life - life, g.zones.hand.alice!.length - cards]).toEqual(['graveyard', 'graveyard', -2, 1]);
  });

  it('Grist: one Insect is one more time, not the whole library', () => {
    const bug = vanilla('Bug', 'Creature — Insect', '{G}', '', { power: '1', toughness: '1' });
    let g = game(['Grist, the Hunger Tide', bug, RED]);
    const grist = field(g, 'Grist, the Hunger Tide');
    g.objects[grist]!.counters = { loyalty: 3 };
    const ids = library(g, 'alice', 'Bug', 'Red One', 'Red One', 'Red One');
    g = use(g, grist);
    expect([ids.map((x) => zone(g, x)), tokens(g, 'alice', 'Insect').length, g.objects[grist]!.counters.loyalty]).toEqual([['graveyard', 'graveyard', 'library', 'library'], 2, 5]);
  });
});

describe('flip cards (CR 710)', () => {
  it('Akki Lavarunner becomes Tok-Tok, still red and still four mana', () => {
    let g = game(['Akki Lavarunner // Tok-Tok, Volcano Born']);
    const akki = field(g, 'Akki Lavarunner // Tok-Tok, Volcano Born');
    expect(says(g, akki)).toEqual({ name: 'Akki Lavarunner', size: [1, 1], colors: ['R'], legendary: false });
    g = hit(g, 'bob', [akki]);
    expect(says(g, akki)).toEqual({ name: 'Tok-Tok, Volcano Born', size: [2, 2], colors: ['R'], legendary: true });
    expect(manaValueOf(g, g.objects[akki]!)).toBe(4);
  });

  it('is its top half again anywhere else, and can only be cast as that', () => {
    let g = game(['Jushi Apprentice // Tomoya the Revealer', vanilla('Bounce', 'Instant', '{0}', "Return target creature to its owner's hand."), vanilla('Copy It', 'Creature — Shapeshifter', '{0}', 'You may have this creature enter as a copy of any creature on the battlefield.', { power: '0', toughness: '0' })]);
    mana(g);
    const jushi = field(g, 'Jushi Apprentice // Tomoya the Revealer');
    for (let i = 0; i < 9; i++) give(g, 'alice', 'Forest', 'hand');
    g = use(g, jushi);
    expect(says(g, jushi).name).toBe('Tomoya the Revealer');
    // CR 707.2, 110.5: that it is flipped is no part of what a copy is.
    const copied = play(g, 'Copy It', {}, { ...yes, as_enters: { kind: 'as_enters', object: jushi } as never });
    const copy = copied.zones.battlefield.find((x) => copied.objects[x]!.card === 'Copy It');
    if (copy) expect(says(copied, copy).name).toBe('Jushi Apprentice');
    g = play(g, 'Bounce', { targets: [[on(jushi)]] });
    expect(zone(g, jushi)).toBe('hand');
    expect(chars(g, g.objects[jushi]!).name).toBe('Jushi Apprentice');
    expect(legalActions(g, 'alice').filter((a) => a.type === 'cast' && a.object === jushi)).toHaveLength(1);
  });

  it('Nezumi Graverobber: only when that graveyard is empty', () => {
    let g = game(['Nezumi Graverobber // Nighteyes the Desecrator']);
    mana(g);
    const rat = field(g, 'Nezumi Graverobber // Nighteyes the Desecrator');
    g.zones.graveyard.bob = [];
    const [a, b] = [give(g, 'bob', 'Cat', 'graveyard'), give(g, 'bob', 'Ogre', 'graveyard')];
    g = use(g, rat, { targets: [[on(a)]] });
    expect([zone(g, a), says(g, rat).name]).toEqual(['exile', 'Nezumi Graverobber']);
    g = use(g, rat, { targets: [[on(b)]] });
    expect(says(g, rat)).toMatchObject({ name: 'Nighteyes the Desecrator', size: [4, 2], colors: ['B'] });
  });

  it('Homura comes back flipped, an enchantment that lifts your creatures', () => {
    let g = game(["Homura, Human Ascendant // Homura's Essence", vanilla('Blast', 'Instant', '{0}', 'Blast deals 5 damage to any target.')]);
    const [homura, cat] = [field(g, "Homura, Human Ascendant // Homura's Essence"), field(g, 'Cat')];
    g = play(g, 'Blast', { targets: [[on(homura)]] });
    expect(zone(g, homura)).toBe('battlefield');
    expect(chars(g, g.objects[homura]!).types).toEqual(['Enchantment']);
    expect(says(g, cat).size).toEqual([3, 3]);
  });

  it('Rune-Tail flips at 30 life, Student of Elements when it flies', () => {
    let g = game(["Rune-Tail, Kitsune Ascendant // Rune-Tail's Essence", 'Student of Elements // Tobita, Master of Winds', vanilla('Wings', 'Instant', '{0}', 'Target creature gains flying until end of turn.')]);
    g.players.alice!.life = 29;
    const [fox, student] = [field(g, "Rune-Tail, Kitsune Ascendant // Rune-Tail's Essence"), field(g, 'Student of Elements // Tobita, Master of Winds')];
    g = play(g, 'Wings', { targets: [[on(student)]] });
    expect([says(g, fox).name, says(g, student).name]).toEqual(['Rune-Tail, Kitsune Ascendant', 'Tobita, Master of Winds']);
    g.players.alice!.life = 30;
    g = until(play(g, 'Free Draw'), 'alice', 'main1');
    expect(says(g, fox)).toMatchObject({ name: "Rune-Tail's Essence", colors: ['W'] });
  });
});
