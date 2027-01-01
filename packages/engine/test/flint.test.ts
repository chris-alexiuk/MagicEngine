import { describe, expect, it } from 'vitest';
import { legalActions, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give } from './helpers.js';
import { lands, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at as at_, card, chapter, counters, dies, firsts, game, has, obj, option, owner, refused, say as say_, zones } from './saying.js';
import { attacking, beast, blocking, bob, casts, ending, every, first, free, later, mine, now, onto, pass, picks, plus, these, upkeep, useIts, uses, yard } from './turns.js';
import { calm, field, hand, life, mana, pay, player, size, to, until, wear } from './scenes.js';

const alice = player('alice');
const carol = player('carol');
const BEAR = beast('Bear', 'Bear');
const TITAN = beast('Titan', 'Giant', '{0}', { power: '7', toughness: '7' });
const ZIP = free('Zip', 'Instant', 'You gain 1 life.');
const GROW = free('Grow', 'Instant', 'Put a +1/+1 counter on target creature.');
const deck = (g: GameState, who = 'alice') => g.zones.library[who]!;
const again = (x: string): Kinds => ({ copy_targets: { kind: 'copy_targets', targets: [[obj(x)]] } as never });
const KEEP: Kinds = { copy_targets: { kind: 'copy_targets' } as never };
const bin: Kinds = { discard: ((p: { player: string; count: number }, g: GameState) => ({ kind: 'discard', objects: g.zones.hand[p.player]!.slice(0, p.count) })) as never };
const find = (...ids: string[]): Kinds => ({ search: ((p: { candidates: string[] }) => ({ kind: 'search', objects: ids.filter((x) => p.candidates.includes(x)) })) as never });
/** With a turn or two gone by. */
const spent = (g: GameState, who = 'alice') => Object.values(g.players[who]!.pool).reduce((a, b) => a + (b as number), 0);
/** Bob attacks with these, and nobody blocks. */
const raid = (g: GameState, ids: string[], target: object = alice, replies: Kinds = {}) => {
  const t = settle(until(g, 'bob', 'main1'), {}, (x) => x.pending?.kind === 'declare_attackers');
  return settle(act(t, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: ids.map((attacker) => ({ attacker, target })) } } as never), { ...calm, ...replies }, (x) => x.step === 'main2');
};

/** The end of the list of cards by how much they're played: grammar/flint.ts. */
const SEE: Kinds = { ...yes, choose_objects: { kind: 'choose_objects', objects: [] } as never };
const NO: Kinds = { may: { kind: 'may', yes: false }, pay: { kind: 'pay', pay: false } as never };
const drain = (g: GameState, who = 'alice') => { Object.keys(g.players[who]!.pool).forEach((c) => { (g.players[who]!.pool as Record<string, number>)[c] = 0; }); g.players[who]!.restricted = []; };
const BURN = free('Burn', 'Instant', 'Burn deals 2 damage to any target.');
const COLOR = (c: string) => option((p) => (p.options.includes(c) ? c : p.options[0]!));
const enters_ = (more: object): Kinds => ({ as_enters: { kind: 'as_enters', ...more } as never });
const no_ = { ...NO, cast_free: { kind: 'cast_free', cast: false } as never };
const none_: Kinds = { choose_objects: { kind: 'choose_objects', objects: [] } as never };
const rolled = (g: GameState, go: (x: GameState) => GameState, want: (x: GameState) => boolean) => {
  for (let seed = 1; seed < 400; seed++) {
    const x = structuredClone(g);
    (x as unknown as { rng: number }).rng = seed * 7919;
    const s = go(x);
    if (want(s)) return s;
  }
  throw new Error('never');
};

const WRATH = free('Wrath', 'Sorcery', 'Destroy all creatures.');
const HILL = free('Hill', 'Land', '');
const at2 = (g: GameState, ids: string[], replies: Kinds = {}, target: object = bob) => until(attacking(g, ids, replies, target), 'alice', 'main2', replies);

const NINE = card('Nine', 'Sorcery', '{9}', 'You gain 9 life.');
/** Crewed by that one. */
const crew = (g: GameState, cart: string, by: string) => settle(act(g, { ...uses(g, cart)[0]!, costs: { crew: [by] } } as never));
/** Bob's declaration of attackers, with whatever he has. */
const facing = (g: GameState) => settle(until(g, 'bob', 'main1'), {}, (x) => x.pending?.kind === 'declare_attackers');
const attacks = (g: GameState, list: [string, object][], who = 'bob') => act(g, { type: 'choose', player: who, answer: { kind: 'declare_attackers', attacks: list.map(([attacker, target]) => ({ attacker, target })) } } as never);
const seconds = (g: GameState, who = 'bob') => { let s = g; while (s.priority !== who) s = pass(s); return s; };

/** With mana for it, unless there is some already. */
const say: typeof say_ = (g, name, more = {}, replies = {}, from = 'hand', who = 'alice') => {
  if (!spent(g, who)) mana(g, who);
  return say_(g, name, more, replies, from, who);
};
/** Their hand, under their library. */
const emptied = (g: GameState, who: string) => {
  g.zones.hand[who]!.forEach((x) => (g.objects[x]!.zone = 'library'));
  g.zones.library[who]!.push(...g.zones.hand[who]!.splice(0));
};
/** Answers each question about an option in turn. */
const says = (...words: (string | RegExp)[]): Kinds => {
  const left = [...words];
  return option((p) => {
    const w = left[0];
    const hit = p.options.find((o) => (typeof w === 'string' ? o === w : w?.test(o)));
    if (hit !== undefined) left.shift();
    return hit ?? p.options[0]!;
  });
};
const WALL = card('Wall', 'Creature — Wall', '{0}', '', { power: '0', toughness: '9' });
const HILLS = free('Hills', 'Basic Land — Mountain', '');
const block = (g: GameState, ids: string[], list: [string, string][], replies: Kinds = {}) => blocking(g, ids, list, replies);

const drop = (g: GameState, name: string, who = 'alice') => {
  const id = give(g, who, name, 'hand');
  return { g: act(g, { type: 'play_land', player: who, object: id } as never), id };
};
const PLAIN = card('Plains', 'Basic Land — Plains', '', '');

describe('what is played too well for Commander', () => {
  it('Fastbond: any number of lands, for 1 damage each after the first', () => {
    let g = game(['Fastbond', HILL]);
    field(g, 'Fastbond');
    for (let i = 0; i < 4; i++) g = settle(drop(g, 'Hill').g);
    expect(life(g, 'alice', 'bob')).toEqual([17, 20]);
  });

  it('Flash: its cost reduced by {2}, or it is sacrificed', () => {
    const g = game(['Flash', card('Brute', 'Creature — Brute', '{4}{G}', 'When this creature dies, you gain 5 life.', { power: '5', toughness: '5' })]);
    const brute = give(g, 'alice', 'Brute', 'hand');
    const s = say(structuredClone(g), 'Flash', {}, { ...these(brute), ...pay(true) }).g;
    expect([zone(s, brute), 120 - spent(s)]).toEqual(['battlefield', 2 + 3]);
    const t = say(structuredClone(g), 'Flash', {}, { ...these(brute), ...pay(false) }).g;
    expect([zone(t, brute), life(t, 'alice')]).toEqual(['graveyard', [25]]);
    expect(zone(say(g, 'Flash', {}, none_).g, brute)).toBe('hand');
  });

  it('Nadu: twice each turn for each creature', () => {
    let g = game(['Nadu, Winged Wisdom', BEAR, GROW, HILL, ZIP]);
    field(g, 'Nadu, Winged Wisdom');
    const [bear, two] = [field(g, 'Bear'), field(g, 'Bear')];
    const top = onTop(g, 'alice', 'Hill', 'Zip', 'Zip', 'Zip', 'Hill', 'Zip');
    for (let i = 0; i < 3; i++) g = say(g, 'Grow', aim(bear)).g;
    expect(zones(g, ...top)).toEqual(['battlefield', 'hand', 'library', 'library', 'library', 'library']);
    g = say(g, 'Grow', aim(two)).g;
    expect(zones(g, ...top).slice(0, 4)).toEqual(['battlefield', 'hand', 'hand', 'library']);
    g = say(mine(g), 'Grow', aim(bear)).g;
    expect(counters(g, bear)).toBe(4);
    expect(zones(g, ...top)[4]).toBe('battlefield');
  });

  it('Sundering Titan: one of each type, whose ever they are, and one for two types', () => {
    const g = game(['Sundering Titan', PLAIN, card('Tomb', 'Land — Island Swamp', '', '')]);
    const [f1] = lands(g, 'alice', 2);
    const [p] = lands(g, 'bob', 1, 'Plains');
    const tomb = field(g, 'Tomb', 'bob');
    const s = say(g, 'Sundering Titan', {}, these(f1!)).g;
    expect([zone(s, f1!), zone(s, p!), zone(s, tomb), s.zones.battlefield.length]).toEqual(['graveyard', 'graveyard', 'graveyard', 2]);
    const more = lands(s, 'bob', 1);
    const t = say(s, 'Slay', aim(s.zones.battlefield.find((x) => s.cards[s.objects[x]!.card]!.name === 'Sundering Titan')!), these(...more)).g;
    expect(zone(t, more[0]!)).toBe('graveyard');
  });

  it('Limited Resources: no lands while there are ten', () => {
    const g = game(['Limited Resources', HILL]);
    lands(g, 'alice', 9);
    field(g, 'Limited Resources');
    const hill = give(g, 'alice', 'Hill', 'hand');
    expect(casts(g, hill).length).toBe(1);
    lands(g, 'bob', 1);
    expect(casts(g, hill).length).toBe(0);
  });

  it("Erayo flips for the fourth spell of a turn; its essence counters an opponent's first", () => {
    let g = game(["Erayo, Soratami Ascendant // Erayo's Essence", ZIP]);
    const erayo = field(g, "Erayo, Soratami Ascendant // Erayo's Essence");
    g = say(g, 'Zip').g;
    g = say(seconds(g), 'Zip', {}, {}, 'hand', 'bob').g;
    g = say(seconds(g, 'alice'), 'Zip').g;
    expect(now(g, erayo).types).toContain('Creature');
    g = say(g, 'Zip').g;
    expect(now(g, erayo).types).toEqual(['Enchantment']);
    const t = later(g);
    const before = life(t, 'bob')[0]!;
    const one = say(t, 'Zip', {}, {}, 'hand', 'bob').g;
    expect(life(one, 'bob')).toEqual([before]);
    expect(life(say(one, 'Zip', {}, {}, 'hand', 'bob').g, 'bob')).toEqual([before + 1]);
  });

  it('Trade Secrets: as long as they like', () => {
    const g = game(['Trade Secrets', ZIP]);
    onTop(g, 'alice', ...Array.from({ length: 12 }, () => 'Zip'));
    onTop(g, 'bob', ...Array.from({ length: 12 }, () => 'Zip'));
    const [a, b] = [hand(g), hand(g, 'bob')];
    let left = 2;
    const s = say(g, 'Trade Secrets', at_('bob'), { may: (() => ({ kind: 'may', yes: left-- > 0 })) as never, ...option((p) => p.options.at(-1)!) }).g;
    expect([hand(s) - a, hand(s, 'bob') - b]).toEqual([12, 6]);
  });

  it('Search the City: a turn for the last one', () => {
    const g = game(['Search the City', ZIP, GROW, HILL]);
    const five = onTop(g, 'alice', 'Zip', 'Hill', 'Zip', 'Zip', 'Zip', 'Grow');
    let { g: s, id } = say(g, 'Search the City');
    expect(zones(s, ...five)).toEqual([...Array(5).fill('exile'), 'library']);
    s = settle(drop(s, 'Hill').g, { choose_objects: every.choose_objects! });
    expect(zone(s, five[1]!)).toBe('hand');
    for (let i = 0; i < 4; i++) {
      expect(zone(s, id)).toBe('battlefield');
      s = say(s, 'Zip', {}, { choose_objects: every.choose_objects! }).g;
    }
    expect([zone(s, id), s.zones.exile.length]).toEqual(['graveyard', 0]);
    const t = until(until(s, 'alice', 'end'), 'alice', 'upkeep');
    expect([t.active, t.turn]).toEqual(['alice', s.turn + 1]);
  });

  it('Timesifter: an extra turn for the greatest mana value, ties again', () => {
    const g = game(['Timesifter', NINE, ZIP, TITAN]);
    field(g, 'Timesifter');
    onTop(g, 'alice', 'Zip', 'Nine');
    onTop(g, 'bob', 'Zip', 'Zip');
    const t = until(g, 'bob', 'draw');
    expect(t.zones.exile.length).toBe(4);
    const after = until(until(t, 'bob', 'end'), 'alice', 'upkeep');
    expect([after.active, after.turn]).toEqual(['alice', t.turn + 1]);
  });

  it('Cast Through Time: an instant has rebound', () => {
    const g = game(['Cast Through Time', ZIP]);
    field(g, 'Cast Through Time');
    const { g: s, id } = say(g, 'Zip');
    expect([zone(s, id), life(s, 'alice')]).toEqual(['exile', [21]]);
    const t = upkeep(s, yes);
    expect([zone(t, id), life(t, 'alice')]).toEqual(['graveyard', [22]]);
  });
});

describe('what it costs', () => {
  it("Invoke Prejudice: a color of yours, or its mana value", () => {
    const g = game(['Invoke Prejudice', beast('Moss', 'Moss', '{2}{G}'), beast('Fish', 'Fish', '{2}{U}'), beast('Vine', 'Vine', '{G}')]);
    field(g, 'Invoke Prejudice');
    field(g, 'Vine');
    const t = later(g);
    const moss = say(structuredClone(t), 'Moss', {}, pay(false), 'hand', 'bob');
    expect(zone(moss.g, moss.id)).toBe('battlefield');
    const no1 = say(structuredClone(t), 'Fish', {}, pay(false), 'hand', 'bob');
    expect(zone(no1.g, no1.id)).toBe('graveyard');
    const paid = say(t, 'Fish', {}, pay(true), 'hand', 'bob');
    expect([zone(paid.g, paid.id), 120 - spent(paid.g, 'bob')]).toEqual(['battlefield', 6]);
  });

  it("Jandor's Ring: the last card drawn, and only that", () => {
    const g = game(["Jandor's Ring", ZIP, HILL, card('Look', 'Sorcery', '{0}', 'Draw two cards.')]);
    const ring = field(g, "Jandor's Ring");
    mana(g);
    expect(uses(g, ring).length).toBe(0);
    const [one, two] = onTop(g, 'alice', 'Zip', 'Hill', 'Zip');
    const s = say(g, 'Look').g;
    refused(() => useIts(s, ring, { costs: { discard: [one!] } }));
    const t = useIts(s, ring, { costs: { discard: [two!] } });
    expect([zone(t, one!), zone(t, two!), hand(t) - hand(s)]).toEqual(['hand', 'graveyard', 0]);
  });

  it('Taste of Paradise', () => {
    const g = game(['Taste of Paradise']);
    mana(g);
    const id = give(g, 'alice', 'Taste of Paradise', 'hand');
    expect(casts(g, id).length).toBeGreaterThan(0);
    expect(life(say(g, 'Taste of Paradise').g, 'alice')).toEqual([23]);
    expect(life(say(g, 'Taste of Paradise', { extras: ['alt', 'alt', 'alt'] }).g, 'alice')).toEqual([32]);
  });

  it("Brutal Suppression: a land for a Rebel's ability", () => {
    const g = game(['Brutal Suppression', beast('Scout', 'Rebel', '{0}', { oracle_text: '{0}: You gain 1 life.' })]);
    field(g, 'Brutal Suppression', 'bob');
    const scout = field(g, 'Scout');
    expect(uses(g, scout).length).toBe(0);
    const [land] = lands(g, 'alice', 1);
    const s = useIts(g, scout, { costs: { sacrifice: [land!] } });
    expect([zone(s, land!), life(s, 'alice')]).toEqual(['graveyard', [21]]);
  });

  it('Thick-Skinned Goblin: no echo', () => {
    const g = game(['Thick-Skinned Goblin', card('Loud', 'Creature — Loud', '{0}', 'Echo {5}', { power: '1', toughness: '1' })]);
    const s = say(structuredClone(g), 'Loud');
    drain(s.g);
    expect(zone(upkeep(s.g, pay(false)), s.id)).toBe('graveyard');
    const t = say(g, 'Loud');
    field(t.g, 'Thick-Skinned Goblin');
    drain(t.g);
    expect(zone(upkeep(t.g, pay(true)), t.id)).toBe('battlefield');
  });

  it("Dralnu's Pet: a counter for each mana of the card discarded", () => {
    const g = game(["Dralnu's Pet", beast('Moss', 'Moss', '{2}{G}')]);
    const moss = give(g, 'alice', 'Moss', 'hand');
    const s = say(structuredClone(g), "Dralnu's Pet", { extras: ['kicker'], costs: { discard: [moss] } });
    expect([size(s.g, s.id), has(s.g, s.id, 'flying')]).toEqual([[5, 5], true]);
    const t = say(g, "Dralnu's Pet");
    expect([size(t.g, t.id), has(t.g, t.id, 'flying')]).toEqual([[2, 2], false]);
  });

  it('Wood Elemental: as big as the Forests given up', () => {
    const g = game(['Wood Elemental']);
    const five = lands(g, 'alice', 5);
    const s = say(g, 'Wood Elemental', {}, these(...five.slice(0, 3)));
    expect([size(s.g, s.id), zones(s.g, ...five)]).toEqual([[3, 3], ['graveyard', 'graveyard', 'graveyard', 'battlefield', 'battlefield']]);
    const t = say(g, 'Wood Elemental', {}, none_);
    expect(zone(t.g, t.id)).toBe('graveyard');
  });

  it("Personal Incarnation: its owner takes it, a point at a time", () => {
    const g = game(['Personal Incarnation', BURN]);
    const it_ = field(g, 'Personal Incarnation');
    const s = useIts(g, it_);
    const t = say(s, 'Burn', aim(it_)).g;
    expect([t.objects[it_]!.damage, life(t, 'alice')]).toEqual([1, [19]]);
    t.objects[it_]!.controller = 'bob';
    expect(uses(seconds(t), it_, 'bob').length).toBe(0);
    expect(uses(t, it_, 'alice').length).toBe(1);
    expect(life(dies(t, it_), 'alice')).toEqual([9]);
  });

  it('Desolation: a land of those who tapped one, and 2 damage for a Plains', () => {
    const g = game(['Desolation', PLAIN]);
    field(g, 'Desolation');
    const [mine_] = lands(g, 'alice', 1, 'Plains');
    const [his] = lands(g, 'bob', 1, 'Plains');
    const s = act(g, { type: 'activate_mana', player: 'alice', object: mine_, ability: 0 } as never);
    const t = later(s);
    expect([zones(t, mine_!, his!), life(t, 'alice', 'bob')]).toEqual([['graveyard', 'battlefield'], [18, 20]]);
  });

  it('Wonderscape Sage: a nonbasic land type saves a card', () => {
    const g = game(['Wonderscape Sage', card('Cave', 'Land — Cave', '', ''), ZIP]);
    const sage = field(g, 'Wonderscape Sage');
    const cave = field(g, 'Cave');
    const [wood] = lands(g, 'alice', 1);
    onTop(g, 'alice', 'Zip', 'Zip');
    const n = hand(g);
    const s = useIts(g, sage, { costs: { returned: [cave] } }, bin);
    expect([zone(s, cave), hand(s) - n]).toEqual(['hand', 2]);
    const t = useIts(g, sage, { costs: { returned: [wood!] } }, bin);
    expect(hand(t) - n).toBe(1);
  });
});

describe('fights', () => {
  it('Jihad: while they have a permanent of that color', () => {
    const g = game(['Jihad', beast('Knight', 'Knight', '{W}'), beast('Moss', 'Moss', '{G}')]);
    const knight = field(g, 'Knight');
    const moss = field(g, 'Moss', 'bob');
    const s = say(g, 'Jihad', {}, { as_enters: ((p: { choices?: string[]; options?: string[] }) => ({ kind: 'as_enters', choice: JSON.stringify(p).includes('bob') ? 'bob' : 'G' })) as never });
    expect([zone(s.g, s.id), size(s.g, knight)]).toEqual(['battlefield', [4, 3]]);
    const t = dies(s.g, moss);
    expect([zone(t, s.id), size(t, knight)]).toEqual(['graveyard', [2, 2]]);
  });

  it('Splintering Wind: a Splinter that hurts as it goes', () => {
    const g = game(['Splintering Wind', TITAN]);
    const wind = field(g, 'Splintering Wind');
    const titan = field(g, 'Titan');
    mana(g);
    const s = useIts(g, wind, aim(titan));
    const [splinter] = tokens(s, 'alice', 'Splinter');
    expect([s.objects[titan]!.damage, size(s, splinter!), has(s, splinter!, 'flying')]).toEqual([1, [1, 1], true]);
    drain(s);
    const t = upkeep(s, pay(false));
    expect([tokens(t, 'alice', 'Splinter').length, life(t, 'alice'), t.objects[titan]!.damage]).toEqual([0, [19], 1]);
  });

  it('Pardic Firecat: a Flame Burst in a graveyard', () => {
    const g = game(['Pardic Firecat', 'Flame Burst', card('Namer', 'Sorcery', '{0}', 'You gain X life, where X is the number of cards named Flame Burst in all graveyards.')]);
    yard(g, 'Pardic Firecat');
    yard(g, 'Pardic Firecat', 'bob');
    expect(life(say(g, 'Flame Burst', at_('bob')).g, 'bob')).toEqual([16]);
    expect(life(say(g, 'Namer').g, 'alice')).toEqual([20]);
  });

  it('Diligent Farmhand: the same for Muscle Burst', () => {
    const g = game(['Diligent Farmhand', 'Muscle Burst', BEAR]);
    const bear = field(g, 'Bear');
    yard(g, 'Diligent Farmhand', 'bob');
    expect(size(say(g, 'Muscle Burst', aim(bear)).g, bear)).toEqual([6, 6]);
  });

  it('Ogre Enforcer: only one source can deal it lethal damage', () => {
    const g = game(['Ogre Enforcer', BURN, card('Sear', 'Instant', '{0}', 'Sear deals 4 damage to target creature.')]);
    const ogre = field(g, 'Ogre Enforcer');
    let s = g;
    for (let i = 0; i < 3; i++) s = say(s, 'Burn', aim(ogre)).g;
    expect([zone(s, ogre), s.objects[ogre]!.damage]).toEqual(['battlefield', 6]);
    expect(zone(say(s, 'Sear', aim(ogre)).g, ogre)).toBe('graveyard');
  });

  it('Infinite Authority: destroyed at end of combat, and a counter for it', () => {
    const g = game(['Infinite Authority', BEAR, WALL]);
    const bear = field(g, 'Bear');
    wear(g, 'Infinite Authority', bear);
    const small = field(g, 'Bear', 'bob');
    const s = until(block(g, [bear], [[small, bear]], {}), 'alice', 'end');
    expect(zone(s, small)).toBe('graveyard');
    const wall = field(g, 'Wall', 'bob');
    const t = until(block(g, [bear], [[wall, bear]]), 'bob', 'upkeep');
    expect([zone(t, wall), counters(t, bear)]).toEqual(['battlefield', 0]);
  });

  it('Stromgald Spy: their hand for its damage', () => {
    const g = game(['Stromgald Spy']);
    const spy = field(g, 'Stromgald Spy');
    const s = at2(g, [spy], yes);
    expect(life(s, 'bob')).toEqual([20]);
    expect(life(at2(g, [spy], NO), 'bob')).toEqual([18]);
  });

  it('Street Savvy: landwalk is no help', () => {
    const g = game(['Street Savvy', beast('Walker', 'Walker', '{0}', { oracle_text: 'Forestwalk' }), BEAR]);
    const walker = field(g, 'Walker');
    const [bear, two] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    lands(g, 'bob', 1);
    wear(g, 'Street Savvy', bear, 'bob');
    expect(size(g, bear)).toEqual([2, 4]);
    expect(zone(until(block(g, [walker], [[bear, walker]]), 'alice', 'main2'), walker)).toBe('graveyard');
    refused(() => block(g, [walker], [[two, walker]]));
  });

  it('Goblin Flotilla: {R}, or its foes strike first', () => {
    const g = game(['Goblin Flotilla', BEAR, HILLS]);
    const boat = field(g, 'Goblin Flotilla');
    const bear = field(g, 'Bear', 'bob');
    const s = until(block(g, [boat], [[bear, boat]], pay(false)), 'alice', 'main2');
    expect(zones(s, boat, bear)).toEqual(['graveyard', 'battlefield']);
    field(g, 'Hills');
    const t = until(block(g, [boat], [[bear, boat]], pay(true)), 'alice', 'main2');
    expect(zones(t, boat, bear)).toEqual(['graveyard', 'graveyard']);
  });

  it('Zygon Infiltrator: as long as that creature stays tapped', () => {
    const g = game(['Zygon Infiltrator', TITAN]);
    const zygon = field(g, 'Zygon Infiltrator');
    const titan = field(g, 'Titan', 'bob');
    mana(g);
    const s = useIts(g, zygon, aim(titan));
    expect([size(s, zygon), counters(s, titan, 'stun')]).toEqual([[7, 7], 1]);
    const t = mine(s);
    expect([size(t, zygon), counters(t, titan, 'stun')]).toEqual([[7, 7], 0]);
    expect(size(mine(t), zygon)).toEqual(size(g, zygon));
  });

  it('Invasion Plans: the attacker says who blocks what, and all must', () => {
    const g = game(['Invasion Plans', BEAR, TITAN]);
    field(g, 'Invasion Plans', 'bob');
    const [bear, titan] = [field(g, 'Bear'), field(g, 'Titan')];
    const his = field(g, 'Bear', 'bob');
    const s = settle(attacking(g, [bear, titan]), {}, (x) => x.pending?.kind === 'declare_blockers');
    expect((s.pending as unknown as { player: string }).player).toBe('alice');
    const answer = (blocks: object[]) => act(s, { type: 'choose', player: 'alice', answer: { kind: 'declare_blockers', blocks } } as never);
    refused(() => answer([]));
    const t = until(answer([{ blocker: his, attacker: titan }]), 'alice', 'main2');
    expect([zone(t, his), life(t, 'bob')]).toEqual(['graveyard', [18]]);
  });

  it('Rowdy Crew: two that share a card type', () => {
    const g = game(['Rowdy Crew', ZIP, HILL, BEAR]);
    emptied(g, 'alice');
    onTop(g, 'alice', 'Zip', 'Zip', 'Zip');
    const s = say(g, 'Rowdy Crew');
    expect([counters(s.g, s.id), hand(s.g)]).toEqual([2, 1]);
    const h = game(['Rowdy Crew', ZIP, HILL, BEAR]);
    emptied(h, 'alice');
    onTop(h, 'alice', 'Zip', 'Hill', 'Bear');
    const t = say(h, 'Rowdy Crew');
    expect(counters(t.g, t.id)).toBe(0);
  });

  it('Zurgo and Ojutai: one of the Dragons that dealt it goes back', () => {
    const g = game(['Zurgo and Ojutai', beast('Drake', 'Dragon'), beast('Wyrm', 'Dragon'), ZIP]);
    const zurgo = field(g, 'Zurgo and Ojutai');
    const drake = field(g, 'Drake');
    const wyrm = field(g, 'Wyrm');
    onTop(g, 'alice', 'Zip', 'Zip', 'Zip', 'Zip');
    let asked: string[] = [];
    const s = at2(g, [zurgo, drake], { choose_objects: ((p: { candidates: string[]; min: number }) => {
      if (p.candidates.includes(drake)) { asked = p.candidates; return { kind: 'choose_objects', objects: [drake] }; }
      return { kind: 'choose_objects', objects: p.candidates.slice(0, p.min) };
    }) as never });
    expect([zone(s, drake), asked.includes(wyrm), asked.includes(zurgo)]).toEqual(['hand', false, true]);
  });

  it("Mysterious Limousine: the last one comes back as the next goes", () => {
    const g = game(['Mysterious Limousine', BEAR, TITAN]);
    const [bear, titan] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob')];
    const pilot = field(g, 'Titan');
    const { g: s, id } = say(g, 'Mysterious Limousine', {}, onto(bear));
    expect(zones(s, bear, titan)).toEqual(['exile', 'battlefield']);
    s.objects[id]!.sick = false;
    const t = at2(crew(s, id, pilot), [id], onto(titan));
    expect(zones(t, bear, titan)).toEqual(['battlefield', 'exile']);
    const u = say(t, 'Smash', aim(id)).g;
    expect(zones(u, bear, titan)).toEqual(['battlefield', 'battlefield']);
  });
});

describe('for everyone', () => {
  it('Blinding Beam: their creatures stay tapped, their lands do not', () => {
    const g = game(['Blinding Beam', BEAR]);
    const bear = field(g, 'Bear', 'bob');
    const [land] = lands(g, 'bob', 1);
    g.objects[bear]!.tapped = g.objects[land!]!.tapped = true;
    const s = later(say(g, 'Blinding Beam', { modes: [1], ...at_('bob') }).g);
    expect([s.objects[bear]!.tapped, s.objects[land!]!.tapped]).toEqual([true, false]);
    expect(later(mine(s)).objects[bear]!.tapped).toBe(false);
  });

  it('Travel Through Caradhras', () => {
    const g = game(['Travel Through Caradhras', ZIP]);
    const zip = yard(g, 'Zip');
    const [w] = onTop(g, 'alice', 'Forest');
    const s = say(g, 'Travel Through Caradhras', {}, { ...option((p) => ((p as unknown as { player: string }).player === 'alice' ? 'Redhorn Pass' : 'Mines of Moria')), ...find(w!), ...these(zip) }).g;
    expect([zone(s, w!), zone(s, zip)]).toEqual(['battlefield', 'hand']);
  });

  it('Guinan: a card for two counters', () => {
    const g = game(['Guinan, Ancient Advisor', BEAR]);
    const guinan = field(g, 'Guinan, Ancient Advisor');
    mana(g);
    const one = say(g, 'Bear');
    const s = useIts(one.g, guinan);
    expect([counters(s, one.id), hand(s) - hand(one.g)]).toEqual([1, 0]);
    const two = say(one.g, 'Bear');
    const t = useIts(two.g, guinan);
    expect([counters(t, one.id), counters(t, two.id), hand(t) - hand(two.g)]).toEqual([1, 1, 1]);
  });

  it('Noble Benefactor: each may', () => {
    const g = game(['Noble Benefactor', ZIP]);
    const it_ = field(g, 'Noble Benefactor');
    const [a] = onTop(g, 'alice', 'Zip');
    const [b] = onTop(g, 'bob', 'Zip');
    const s = dies(g, it_, { ...find(a!, b!), may: ((p: { player: string }) => ({ kind: 'may', yes: p.player === 'bob' })) as never });
    expect(zones(s, a!, b!)).toEqual(['library', 'hand']);
  });

  it('Tizerus Charger: a counter of either kind', () => {
    const g = game(['Tizerus Charger', ZIP]);
    const id = yard(g, 'Tizerus Charger');
    const fuel = Array.from({ length: 5 }, () => yard(g, 'Zip'));
    mana(g);
    const go = (kind: string) => settle(act(structuredClone(g), { ...casts(g, id)[0]!, costs: { exile: fuel } } as never), { as_enters: { kind: 'as_enters', choice: kind } as never });
    const [s, t] = [go('+1/+1'), go('flying')];
    expect([counters(s, id), counters(t, id, 'flying'), has(t, id, 'flying')]).toEqual([1, 1, true]);
    const plain = say(g, 'Tizerus Charger');
    expect(counters(plain.g, plain.id)).toBe(0);
  });
});

describe('changing words', () => {
  const HACK = (...words: string[]): Kinds => says(...words);
  const KNIGHT = beast('Black Knight', 'Knight', '{B}{B}', { oracle_text: 'First strike\nProtection from white' });
  const LORD = beast('Tide Lord', 'Merfolk', '{U}', { oracle_text: 'Other Merfolk get +1/+1 and have islandwalk.' });
  const FISH = beast('Fishman', 'Merfolk', '{U}');
  const DOOM = card('Doom', 'Instant', '{0}', 'Destroy target nonblack creature.');

  it('Sleight of Mind: a permanent, for good; the name and the mana cost stay', () => {
    const g = game(['Sleight of Mind', KNIGHT, beast('Moss', 'Moss', '{G}')]);
    const it_ = field(g, 'Black Knight');
    const s = say(g, 'Sleight of Mind', aim(it_), HACK('white', 'green')).g;
    expect(now(s, it_).keywords.find((x) => x.id === 'protection')).toMatchObject({ text: 'green' });
    expect([now(s, it_).name, now(s, it_).colors]).toEqual(['Black Knight', ['B']]);
    const t = mine(s);
    expect(now(t, it_).keywords.find((x) => x.id === 'protection')).toMatchObject({ text: 'green' });
    const moss = field(t, 'Moss', 'bob');
    refused(() => block(t, [it_], [[moss, it_]]));
    expect(size(t, it_)).toEqual([2, 2]);
  });

  it('Sleight of Mind on a spell: what it can no longer target it does nothing to (CR 608.2b)', () => {
    const g = game(['Sleight of Mind', DOOM, beast('Moss', 'Moss', '{G}'), 'Twincast']);
    const moss = field(g, 'Moss', 'bob');
    const doom = give(g, 'alice', 'Doom', 'hand');
    mana(g);
    const s = act(g, { type: 'cast', player: 'alice', object: doom, ...aim(moss) } as never);
    expect(zone(settle(s), moss)).toBe('graveyard');
    const change = act(s, { type: 'cast', player: 'alice', object: give(s, 'alice', 'Sleight of Mind', 'hand'), ...aim(doom) } as never);
    const t = settle(change, HACK('black', 'green'), (x) => x.stack.length === 1 && !x.pending);
    expect(zone(settle(t), moss)).toBe('battlefield');
    // CR 707.2: a copy says what the card says.
    const copy = settle(act(t, { type: 'cast', player: 'alice', object: give(t, 'alice', 'Twincast', 'hand'), ...aim(doom) } as never), KEEP);
    expect(zone(copy, moss)).toBe('graveyard');
  });

  it('a creature spell keeps its changed text on the battlefield (CR 400.7a)', () => {
    const g = game(['Magical Hack', LORD, FISH]);
    const fish = field(g, 'Fishman');
    const lord = give(g, 'alice', 'Tide Lord', 'hand');
    mana(g);
    const s = act(g, { type: 'cast', player: 'alice', object: lord } as never);
    const t = settle(act(s, { type: 'cast', player: 'alice', object: give(s, 'alice', 'Magical Hack', 'hand'), ...aim(lord) } as never), HACK('Island', 'Swamp'));
    expect(now(t, fish).keywords.map((x) => JSON.stringify(x)).join()).toContain('swamp');
    expect(size(t, fish)).toEqual([3, 3]);
  });

  it('Magical Hack on a land: another type, and its mana', () => {
    const g = game(['Magical Hack']);
    const [wood] = lands(g, 'alice', 1);
    const s = say(g, 'Magical Hack', aim(wood!), HACK('Forest', 'Mountain')).g;
    expect([now(s, wood!).subtypes, now(s, wood!).name]).toEqual([['Mountain'], 'Forest']);
    drain(s);
    const t = act(s, { type: 'activate_mana', player: 'alice', object: wood, ability: 0 } as never);
    expect(t.players.alice!.pool).toMatchObject({ R: 1, G: 0 });
  });

  it('Whim of Volrath, Trait Doctoring, Crystal Spray: until end of turn', () => {
    const g = game(['Whim of Volrath', 'Trait Doctoring', 'Crystal Spray', KNIGHT, ZIP]);
    const it_ = field(g, 'Black Knight');
    const from = (x: GameState) => now(x, it_).keywords.find((k) => k.id === 'protection');
    for (const name of ['Whim of Volrath', 'Trait Doctoring', 'Crystal Spray']) {
      const s = say(g, name, aim(it_), { ...HACK('white', 'red'), ...none_ }).g;
      expect(from(s)).toMatchObject({ text: 'red' });
      expect(from(later(s))).toMatchObject({ text: 'white' });
    }
  });

  it('one change after another, and what was changed last (CR 613.7)', () => {
    const g = game(['Alter Reality', 'Glamerdye', KNIGHT]);
    const it_ = field(g, 'Black Knight');
    const from = (x: GameState) => (now(x, it_).keywords.find((k) => k.id === 'protection') as unknown as { text: string }).text;
    let s = say(g, 'Alter Reality', aim(it_), HACK('white', 'red')).g;
    s = say(s, 'Glamerdye', aim(it_), HACK('white', 'blue')).g;
    expect(from(s)).toBe('red');
    s = say(s, 'Glamerdye', aim(it_), HACK('red', 'blue')).g;
    expect(from(s)).toBe('blue');
  });

  it('Spectral Shift, entwined; Mind Bend', () => {
    const g = game(['Spectral Shift', 'Mind Bend', beast('Walker', 'Walker', '{0}', { oracle_text: 'Forestwalk\nProtection from white' })]);
    const it_ = field(g, 'Walker');
    const s = say(g, 'Spectral Shift', { modes: [0, 1], targets: [[obj(it_)], [obj(it_)]], extras: ['entwine'] }, HACK('Forest', 'Island', 'white', 'black')).g;
    expect(JSON.stringify(now(s, it_).keywords)).toMatch(/island.*black/);
    expect(JSON.stringify(now(say(g, 'Mind Bend', aim(it_), HACK('Forest', 'Plains')).g, it_).keywords)).toContain('plains');
  });

  it('Artificial Evolution: types and text, but no Walls', () => {
    const g = game(['Artificial Evolution', LORD, FISH, BEAR]);
    const [lord, fish, bear] = [field(g, 'Tide Lord'), field(g, 'Fishman'), field(g, 'Bear')];
    const s = say(g, 'Artificial Evolution', aim(lord), HACK('Merfolk', 'Bear')).g;
    expect([now(s, lord).subtypes, size(s, fish), size(s, bear)]).toEqual([['Bear'], [2, 2], [3, 3]]);
    let asked: string[] = [];
    say(g, 'Artificial Evolution', aim(lord), option((p) => (p.options.includes('Wall') ? 'Merfolk' : ((asked = p.options), 'Bear'))));
    expect([asked.length > 100, asked.includes('Wall'), asked.includes('Merfolk')]).toEqual([true, false, false]);
  });

  it('New Blood: stolen, and a Vampire', () => {
    const g = game(['New Blood', LORD, FISH, beast('Bat', 'Vampire')]);
    const [bat, lord] = [field(g, 'Bat'), field(g, 'Tide Lord', 'bob')];
    const s = say(g, 'New Blood', { ...aim(lord), costs: { crew: [bat] } }, HACK('Merfolk')).g;
    expect([owner(s, lord), now(s, lord).subtypes, size(s, bat)]).toEqual([['alice'], ['Vampire'], [3, 3]]);
  });

  it('Balduvian Shaman: an enchantment of yours, once', () => {
    const g = game(['Balduvian Shaman', card('Bane', 'Enchantment', '{W}', 'Black creatures get -1/-1.'), KNIGHT, beast('Moss', 'Moss', '{G}')]);
    const [shaman, bane, knight, moss] = [field(g, 'Balduvian Shaman'), field(g, 'Bane'), field(g, 'Black Knight'), field(g, 'Moss')];
    const s = useIts(g, shaman, aim(bane), HACK('black', 'green'));
    expect([size(s, knight), size(s, moss), has(s, bane, 'cumulative_upkeep')]).toEqual([[2, 2], [1, 1], true]);
    s.objects[shaman]!.tapped = false;
    expect(uses(s, shaman).length).toBe(0);
  });

  it('Vision Charm: every land of a type', () => {
    const g = game(['Vision Charm']);
    const [a, b] = lands(g, 'alice', 2);
    const [c] = lands(g, 'bob', 1);
    const s = say(g, 'Vision Charm', { modes: [1] }, HACK('Forest', 'Island')).g;
    expect([a!, b!, c!].map((x) => now(s, x).subtypes)).toEqual([['Island'], ['Island'], ['Island']]);
    expect(now(later(s), a!).subtypes).toEqual(['Forest']);
  });

  it('Exchange of Words: as long as it is there', () => {
    const g = game(['Exchange of Words', KNIGHT, LORD, FISH, free('Quiet', 'Instant', 'Destroy target enchantment.')]);
    const [knight, lord, fish] = [field(g, 'Black Knight'), field(g, 'Tide Lord'), field(g, 'Fishman')];
    const { g: s, id } = say(g, 'Exchange of Words', {}, to(obj(knight), obj(lord)));
    expect([has(s, lord, 'first_strike'), has(s, knight, 'first_strike'), size(s, fish), size(s, lord)]).toEqual([true, false, [3, 3], [3, 3]]);
    const u = say(s, 'Quiet', aim(id)).g;
    expect([has(u, lord, 'first_strike'), has(u, knight, 'first_strike')]).toEqual([false, true]);
  });
});
