import { describe, expect, it } from 'vitest';
import { createGame, legalActions, viewFor, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give, start } from './helpers.js';
import { CARD, lands, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at as at_, card, chapter, counters, dies, firsts, game, has, obj, option, owner, refused, say as say_, zones } from './saying.js';
import { attacking, SHARE, beast, declare, blocking, bob, casts, ending, every, first, free, later, mine, now, onto, pass, picks, plus, these, upkeep, useIts, uses, yard } from './turns.js';
import { calm, field, hand, life, mana, pay, pick, player, size, to, until, wear } from './scenes.js';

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

/** The most played cards that were still by hand, twelfth round: grammar/coral.ts. */
const spellOnTop = (g: GameState) => (g.stack.at(-1) as { object: string }).object;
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

/** Each player's answers, by the question (its text) or the options there are. */
type Asked = { player: string; text: string; options: string[]; candidates: string[]; min: number; max: number };
const votes = (by: Record<string, string>, more: Kinds = {}): Kinds => ({ choose_option: ((p: Asked) => ({ kind: 'choose_option', choice: p.options.find((o) => o === by[p.player]) ?? p.options[0]! })) as never, ...more });
const picksBy = (by: Record<string, string[]>): Kinds => ({ choose_objects: ((p: Asked) => ({ kind: 'choose_objects', objects: (by[p.player] ?? []).filter((x) => p.candidates.includes(x)).slice(0, p.max) })) as never });
const TOKEN = card('Muster', 'Sorcery', '{0}', 'Create a 1/1 white Soldier creature token.');
const three = (names: Parameters<typeof game>[0]) => game(names, { players: 3 });
const kept = (g: GameState, id: string) => (g.objects[id] as unknown as { chosen?: { player?: string; secret?: boolean; numbers?: number[] } }).chosen;

const ELF = card('Two', 'Creature — Elf', '{2}', '', { power: '1', toughness: '1' });
const FOREST = free('Woods', 'Basic Land — Forest', '');
const loyal = (g: GameState, name: string, n: number, who = 'alice') => { const id = field(g, name, who); plus(g, id, n, 'loyalty'); return id; };

/** Every token of a player's. */
const coins = (g: GameState, who = 'alice') => g.zones.battlefield.filter((x) => g.objects[x]!.token && g.objects[x]!.controller === who);
const TWINS = card('Twins', 'Sorcery', '{0}', 'Create two 1/1 white Soldier creature tokens.');
const WISP = card('Wisp', 'Creature — Spirit', '{0}', 'Flying\nWhen this creature enters, you gain 3 life.', { power: '2', toughness: '3' });

type P_ = { candidates: string[]; count: number };
const AURA = card('Halo', 'Enchantment — Aura', '{1}', 'Enchant creature\nEnchanted creature gets +2/+2.');
const SWORD = card('Sword', 'Artifact — Equipment', '{4}', 'Equipped creature gets +1/+1.\nEquip {0}');
const ROCK = card('Rock', 'Artifact', '{3}', '{T}: Add {C}.');
const SHOT = (n: number) => free(`Shot ${n}`, 'Instant', `Shot ${n} deals ${n} damage to any target.`);
const cardIn = (g: GameState, name: string, zoneOf: string, who = 'alice') => give(g, who, name, zoneOf as 'hand');
const poolOf = (g: GameState, x: object, who = 'alice') => { drain(g, who); Object.assign(g.players[who]!.pool, x); };

const YES_ = option((p) => p.options.find((o) => /top|library|instead/i.test(o)) ?? p.options[0]!);
const NO_ = option((p) => p.options.find((o) => /graveyard/i.test(o) && !/instead/i.test(o)) ?? p.options.at(-1)!);
const objectsAll = every;
const COPIES_: Kinds = { copy_targets: { kind: 'copy_targets' } as never };
/** The colors and amounts of mana, and nothing else in the pool. */
const has_ = (g: GameState, x: object, who = 'alice') => poolOf(g, x, who);
const special = (g: GameState, who: string) => legalActions(g, who).filter((a) => a.type === 'activate' && g.objects[a.object]?.zone === 'command');

const called = (g: GameState, name: string, zoneOf: string, who = 'alice') => {
  const l = zoneOf === 'battlefield' ? g.zones.battlefield.filter((x) => g.objects[x]!.controller === who) : (g.zones as unknown as Record<string, Record<string, string[]>>)[zoneOf]![who]!;
  return l.filter((x) => g.cards[g.objects[x]!.card]?.name === name);
};
const LAND = (name: string, type: string, text = '') => free(name, `Land — ${type}`, text);
const cycle_ = (g: GameState, id: string, replies: Kinds = {}) => useIts(g, id, {}, replies);

const KEEPS: Kinds = { mulligan: { kind: 'mulligan', keep: true } as never };

describe('coral: the game itself', () => {
  it('Karn Liberated (CR 727)', () => {
    const PLUG = free('Plug', 'Creature — Bear', '', { power: '2', toughness: '2' });
    const g = three(['Karn Liberated', PLUG, AURA]);
    const karn = loyal(g, 'Karn Liberated', 20);
    const [theirs, aura, gone] = [field(g, 'Plug', 'bob'), wear(g, 'Halo', field(g, 'Plug', 'bob'), 'bob'), field(g, 'Plug', 'carol')];
    g.players.bob!.life = 3;
    const one = (s: GameState, id: string) => { s.objects[karn]!.counters.loyalty = 20; return activate(s, karn, /^−3/, aim(id)); };
    const s = one(mine(one(g, theirs)), aura);
    const cards = Object.values(g.objects).filter((o) => !o.token).length;
    const t = act(mine(s), uses(mine(s), karn).find((a) => (a as { ability: number }).ability === 2)!);
    const over = settle(t, {}, (x) => x.pending?.kind === 'mulligan');
    expect([over.pending?.kind, over.pending?.player, over.turn, over.started]).toEqual(['mulligan', 'alice', 0, false]);
    expect([over.zones.hand.alice!.length, over.zones.battlefield.length, over.zones.exile.length, life(over, 'bob')]).toEqual([7, 0, 1, [20]]);
    expect(Object.values(over.objects).filter((o) => !o.token).length).toBe(cards);
    const next = until(over, 'alice', 'main1', KEEPS);
    const mineNow = next.zones.battlefield.map((x) => [next.objects[x]!.card, next.objects[x]!.controller, next.objects[x]!.owner]);
    expect([next.turn, mineNow]).toEqual([1, [['Plug', 'alice', 'bob']]]);
    expect(zone(next, gone)).toBeUndefined();
    // (It has been there since before the turn began: it can attack.)
    const a = settle(next, KEEPS, (x) => x.pending?.kind === 'declare_attackers');
    expect((a.pending as { attackers?: string[] }).attackers ?? a.zones.battlefield).toContain(next.zones.battlefield[0]);
  });
});

describe('coral: spells', () => {
  it('Selective Adaptation', () => {
    const K = (name: string, text: string, type = 'Creature — Bird') => free(name, type, text, { power: '1', toughness: '1' });
    const g = game(['Selective Adaptation', K('Fly', 'Flying'), K('Fast', 'Haste'), K('Both', 'Flying, haste'), K('Link', 'Lifelink'), BEAR]);
    const [fly, fast, both, link, b1, b2, b3, rest] = onTop(g, 'alice', 'Fly', 'Fast', 'Both', 'Link', 'Bear', 'Bear', 'Bear', 'Bear');
    const s = say(g, 'Selective Adaptation', {}, these(both!, link!)).g;
    expect(zones(s, both!, link!, fly!, fast!, b1!, b2!, b3!, rest!)).toEqual(['battlefield', 'hand', 'graveyard', 'graveyard', 'graveyard', 'graveyard', 'graveyard', 'library']);
    const t = say(g, 'Selective Adaptation', {}, these(fly!, fast!, link!)).g;
    expect(zones(t, fly!, fast!, link!, both!)).toEqual(['battlefield', 'hand', 'hand', 'graveyard']);
  });

  it("Winter's Chill", () => {
    const SNOW = free('Peak', 'Snow Land', '');
    const g = three(["Winter's Chill", SNOW, BEAR, TITAN]);
    const [a, b, c] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob')];
    [1, 2, 3].forEach(() => field(g, 'Peak'));
    lands(g, 'bob', 3);
    const f = facing(g);
    const s = attacks(f, [[a, alice], [b, alice], [c, alice]]);
    mana(s);
    const at = seconds(s, 'alice');
    mana(at);
    const chill = give(at, 'alice', "Winter's Chill", 'hand');
    refused(() => act(at, { type: 'cast', player: 'alice', object: chill, autoTap: true, x: 4, targets: [[obj(a), obj(b), obj(c), obj(a)]] } as never));
    // Two for the first; one for the second; nothing for the third.
    const left = [true, false, true, false, false];
    const replies: Kinds = { ...calm, pay: (() => ({ kind: 'pay', pay: left.shift() ?? false })) as never };
    const t = until(settle(act(at, { type: 'cast', player: 'alice', object: chill, autoTap: true, x: 3, targets: [[obj(a), obj(b), obj(c)]] } as never), replies), 'bob', 'main2', replies);
    expect([life(t, 'alice'), zones(t, a, b, c)]).toEqual([[20 - 2 - 7], ['battlefield', 'battlefield', 'graveyard']]);
  });

  it('Drain Power; Pygmy Hippo', () => {
    const DUAL = LAND('Dual', 'Plains Mountain');
    const g = game(['Drain Power', DUAL, 'Pygmy Hippo']);
    const [dual, tapped] = [field(g, 'Dual', 'bob'), field(g, 'Dual', 'bob')];
    const forest = lands(g, 'bob', 1)[0]!;
    g.objects[tapped]!.tapped = true;
    const s = say(g, 'Drain Power', at_('bob'), option((p) => p.options.find((o) => o.includes('{R}')) ?? p.options[0]!));
    expect([s.g.objects[dual]!.tapped, s.g.objects[forest]!.tapped, s.g.players.bob!.pool]).toMatchObject([true, true, { R: 0, G: 0 }]);
    expect([s.g.players.alice!.pool.R, s.g.players.alice!.pool.G]).toEqual([21, 21]);
    const hippo = field(g, 'Pygmy Hippo');
    const sure = { ...yes, ...option((p) => p.options[0]!) };
    const t = until(attacking(g, [hippo], sure), 'alice', 'main2', sure);
    expect([life(t, 'bob'), t.players.alice!.pool.C, t.objects[dual]!.tapped]).toEqual([[20], 2, true]);
    const u = until(attacking(g, [hippo], NO), 'alice', 'main2', NO);
    expect([life(u, 'bob'), u.players.alice!.pool.C]).toEqual([[18], 0]);
  });

  it("Don't Blink", () => {
    const BLINK = free('Blink', 'Instant', 'Exile target creature, then return it to the battlefield under its owner\'s control.');
    const RAISE = free('Raise', 'Sorcery', 'Return target creature card from your graveyard to the battlefield.');
    const g = game(["Don't Blink", BEAR, BLINK, RAISE]);
    const [bear, dead] = [field(g, 'Bear', 'bob'), yard(g, 'Bear')];
    const s = say(g, "Don't Blink").g;
    expect(zone(say(s, 'Blink', aim(bear)).g, bear)).toBe('library');
    expect(zone(say(s, 'Raise', aim(dead)).g, dead)).toBe('battlefield');
    const held = give(s, 'alice', 'Bear', 'hand');
    expect(zone(settle(act(s, casts(s, held)[0]!)), held)).toBe('battlefield');
    const out = give(s, 'alice', 'Bear', 'exile');
    (s as unknown as { mayPlay: object[] }).mayPlay = [{ object: { id: out, zcc: s.objects[out]!.zcc }, player: 'alice', mode: 'play', lastTurn: s.turn }];
    expect(zone(settle(act(s, casts(s, out)[0]!)), out)).toBe('library');
  });

  it('Lava Burst', () => {
    const SHIELD = free('Shield', 'Instant', 'Prevent all damage that would be dealt this turn.');
    const g = game(['Lava Burst', SHIELD, BEAR]);
    const bear = field(g, 'Bear', 'bob');
    const s = say(g, 'Shield').g;
    expect(zone(say(s, 'Lava Burst', { x: 3, ...aim(bear) }).g, bear)).toBe('graveyard');
    expect(life(say(s, 'Lava Burst', { x: 3, ...at_('bob') }).g, 'bob')).toEqual([20]);
    expect(life(say(g, 'Lava Burst', { x: 3, ...at_('bob') }).g, 'bob')).toEqual([17]);
  });

  it('Library of Lat-Nam; Misfortune (CR 700.2e)', () => {
    const g = three(['Library of Lat-Nam', 'Misfortune', BEAR]);
    const asked: string[] = [];
    const as = (who: string, word: RegExp): Kinds => ({
      as_enters: ((p: { player: string; choice: string; options: string[] }) => {
        asked.push(`${p.player}:${p.choice}`);
        return { kind: 'as_enters', choice: p.choice === 'player' ? who : p.options.find((o) => word.test(o))! };
      }) as never,
    });
    emptied(g, 'alice');
    const s = say(g, 'Library of Lat-Nam', {}, as('carol', /draw/)).g;
    expect(asked).toEqual(['alice:player', 'carol:word']);
    const n = hand(s);
    expect(hand(until(s, 'bob', 'main1'))).toBe(n + 3);
    const [top] = onTop(g, 'alice', 'Bear');
    expect(zone(say(g, 'Library of Lat-Nam', {}, { ...as('bob', /search/), ...find(top!) }).g, top!)).toBe('hand');
    const [my, hers, his] = [field(g, 'Bear'), field(g, 'Bear', 'carol'), field(g, 'Bear', 'bob')];
    const t = say(g, 'Misfortune', {}, as('carol', /-1/)).g;
    expect([life(t, 'alice', 'bob', 'carol'), counters(t, hers, '-1/-1'), counters(t, his, '-1/-1')]).toEqual([[20, 20, 16], 1, 0]);
    const u = say(g, 'Misfortune', {}, as('bob', /\+1/)).g;
    expect([life(u, 'alice', 'bob', 'carol'), counters(u, my), counters(u, his)]).toEqual([[24, 20, 20], 1, 0]);
  });

  it('Spoils of War', () => {
    const g = three(['Spoils of War', BEAR, ZIP]);
    ['Bear', 'Bear', 'Zip'].forEach((x) => yard(g, x, 'bob'));
    ['Bear', 'Bear', 'Bear'].forEach((x) => yard(g, x, 'carol'));
    const bear = field(g, 'Bear');
    mana(g);
    const spoils = give(g, 'alice', 'Spoils of War', 'hand');
    const go = (x: number) => settle(act(g, { type: 'cast', player: 'alice', object: spoils, autoTap: true, x, ...aim(bear), divide: [x] } as never));
    expect(counters(go(2), bear)).toBe(2);
    expect(counters(go(3), bear)).toBe(3);
    refused(() => go(1));
    refused(() => go(4));
  });
});

describe('coral: cards from elsewhere', () => {
  it('Magar of the Magic Strings', () => {
    const g = game(['Magar of the Magic Strings', ZIP]);
    const [magar, zip] = [field(g, 'Magar of the Magic Strings'), yard(g, 'Zip')];
    mana(g);
    const s = useIts(g, magar, aim(zip));
    expect([zone(s, zip), size(s, zip), now(s, zip).name]).toEqual(['battlefield', [3, 3], '']);
    const t = until(attacking(mine(s), [zip], yes), 'alice', 'main2', yes);
    expect(life(t, 'alice', 'bob')).toEqual([21, 17]);
    expect(zone(dies(s, zip), zip)).toBe('exile');
  });

  it('Panglacial Wurm', () => {
    const SEEK = free('Seek', 'Sorcery', 'Search your library for a basic land card, put it into your hand, then shuffle.');
    const g = game(['Panglacial Wurm', SEEK]);
    const [wurm, forest] = onTop(g, 'alice', 'Panglacial Wurm', 'Forest');
    lands(g, 'alice', 7);
    const go = (x: GameState, replies: Kinds) => settle(act(x, { type: 'cast', player: 'alice', object: give(x, 'alice', 'Seek', 'hand'), autoTap: true } as never), { ...find(forest!), ...replies });
    const s = go(structuredClone(g), yes);
    expect(zones(s, wurm!, forest!)).toEqual(['battlefield', 'hand']);
    const t = go(structuredClone(g), no_);
    expect(zones(t, wurm!, forest!)).toEqual(['library', 'hand']);
    g.objects[g.zones.battlefield.find((x) => g.objects[x]!.card === 'Forest')!]!.tapped = true;
    const u = go(structuredClone(g), yes);
    expect(zones(u, wurm!, forest!)).toEqual(['library', 'hand']);
  });

  it('Alaundo the Seer', () => {
    const TWO = card('Two', 'Creature — Bear', '{2}', '', { power: '2', toughness: '2' });
    const g = game(['Alaundo the Seer', TWO]);
    const alaundo = field(g, 'Alaundo the Seer');
    emptied(g, 'alice');
    const two = give(g, 'alice', 'Two', 'hand');
    const s = useIts(g, alaundo, {}, these(two));
    expect([zone(s, two), counters(s, two, 'time')]).toEqual(['exile', 2]);
    const again_ = (x: GameState, replies: Kinds = {}) => useIts(mine(x), alaundo, {}, { ...picks((p) => p.candidates.filter((id) => x.objects[id]?.card !== 'Two').slice(0, 1)), ...replies });
    const t = again_(s);
    expect([zone(t, two), counters(t, two, 'time')]).toEqual(['exile', 1]);
    const u = again_(t, yes);
    expect([zone(u, two), has(u, two, 'haste')]).toEqual(['battlefield', true]);
    const v = again_(t, no_);
    expect(zone(v, two)).toBe('exile');
    expect(casts(v, two)).toEqual([]);
  });

  it('Uvilda, Dean of Perfection', () => {
    const SIX = card('Six', 'Sorcery', '{5}{U}', 'You gain 6 life.');
    const g = game(['Uvilda, Dean of Perfection // Nassari, Dean of Expression', SIX]);
    const [uvilda, six] = [field(g, 'Uvilda, Dean of Perfection // Nassari, Dean of Expression'), give(g, 'alice', 'Six', 'hand')];
    lands(g, 'alice', 2, 'Island');
    const s = useIts(g, uvilda, {}, these(six));
    expect([zone(s, six), counters(s, six, 'refine')]).toEqual(['exile', 3]);
    const t = mine(mine(s));
    expect(counters(t, six, 'refine')).toBe(1);
    const u = until(later(t), 'alice', 'main1', yes);
    expect([life(u, 'alice'), zone(u, six), u.zones.battlefield.filter((x) => u.objects[x]!.card === 'Island' && u.objects[x]!.tapped).length]).toEqual([[26], 'graveyard', 2]);
    expect(zone(until(later(t), 'alice', 'main1', no_), six)).toBe('exile');
  });

  it('Hama, the Bloodbender (CR 701.67a)', () => {
    const FIVE = card('Five', 'Instant', '{4}{W}', 'You gain 5 life.');
    const g = game(['Hama, the Bloodbender', FIVE, BEAR]);
    const five = yard(g, 'Five', 'bob');
    const s = say(g, 'Hama, the Bloodbender', {}, { ...to(player('bob')), ...these(five) });
    drain(s.g);
    expect([zone(s.g, five), casts(s.g, five)]).toEqual(['exile', []]);
    lands(s.g, 'alice', 2);
    [1, 2].forEach(() => field(s.g, 'Bear'));
    const c = casts(s.g, five);
    expect(c.length).toBe(1);
    const t = settle(act(s.g, c[0]!));
    expect(life(t, 'alice')).toEqual([25]);
    const his = later(s.g);
    mana(his);
    expect(casts(seconds(his, 'alice'), five)).toEqual([]);
    const gone = dies(s.g, s.id);
    mana(gone);
    expect(casts(gone, five)).toEqual([]);
  });

  it('Q, Stacking the Deck', () => {
    const g = game(['Q, Stacking the Deck', BURN, BEAR]);
    g.zones.library.alice!.splice(0).forEach((x) => delete g.objects[x]);
    const [burn] = onTop(g, 'alice', 'Burn');
    emptied(g, 'alice');
    g.zones.library.alice!.splice(1).forEach((x) => delete g.objects[x]);
    const s = say(g, 'Q, Stacking the Deck').g;
    expect(zone(s, burn!)).toBe('exile');
    expect(uses(s, burn!)).toEqual([]);
    const cost = give(s, 'alice', 'Bear', 'hand');
    const t = useIts(s, burn!, { costs: { exile: [cost] } }, { ...yes, cast_free: { kind: 'cast_free', cast: true, targets: [[bob]] } as never });
    expect([life(t, 'bob'), zone(t, cost), zone(t, burn!)]).toEqual([[18], 'exile', 'exile']);
    const his = later(s);
    expect(uses(seconds(his, 'alice'), burn!)).toEqual([]);
  });

  it('The Face of Boe (CR 702.62a)', () => {
    const SLOW = card('Slow', 'Sorcery', '{7}', 'You gain 7 life.\nSuspend 4—{W}');
    const g = game(['The Face of Boe', SLOW, NINE, PLAIN]);
    const [boe, slow] = [field(g, 'The Face of Boe'), give(g, 'alice', 'Slow', 'hand')];
    give(g, 'alice', 'Nine', 'hand');
    lands(g, 'alice', 1, 'Plains');
    const s = useIts(g, boe, {}, { ...these(slow), ...yes });
    expect([life(s, 'alice'), zone(s, slow)]).toEqual([[27], 'graveyard']);
    expect(zone(useIts(g, boe, {}, { ...these(slow), ...no_ }), slow)).toBe('hand');
  });

  it('Sanar, Innovative First-Year', () => {
    const RED = card('Red', 'Sorcery', '{R}', 'You gain 1 life.');
    const BLUE = card('Blue', 'Sorcery', '{U}', 'You gain 2 life.');
    const GREEN = card('Green', 'Sorcery', '{G}', 'You gain 3 life.');
    const g = game(['Sanar, Innovative First-Year', RED, BLUE, GREEN]);
    field(g, 'Sanar, Innovative First-Year');
    const s = later(g);
    const [forest, red, green, blue] = onTop(s, 'alice', 'Forest', 'Red', 'Green', 'Blue');
    // The card drawn first isn't revealed.
    const [drawn] = onTop(s, 'alice', 'Forest');
    const t = settle(until(s, 'alice', 'main1', every), every);
    expect(zones(t, drawn!, red!, green!, blue!, forest!)).toEqual(['hand', 'exile', 'library', 'library', 'library']);
    mana(t);
    expect(casts(t, red!).length).toBe(1);
    expect(casts(until(until(t, 'bob', 'main1'), 'alice', 'main1', every), red!)).toEqual([]);
  });

  it('Ogre Battlecaster', () => {
    const THREE = card('Three', 'Instant', '{3}', 'You gain 3 life.');
    const g = game(['Ogre Battlecaster', THREE]);
    const [ogre, three_] = [field(g, 'Ogre Battlecaster'), yard(g, 'Three')];
    lands(g, 'alice', 5, 'Mountain');
    const s = until(attacking(g, [ogre], { ...onto(three_), ...yes }), 'alice', 'main2', yes);
    expect([life(s, 'alice', 'bob'), zone(s, three_)]).toEqual([[23, 20 - 6], 'exile']);
    expect(s.zones.battlefield.filter((x) => s.objects[x]!.card === 'Mountain' && s.objects[x]!.tapped).length).toBe(5);
    const t = until(attacking(g, [ogre], { ...onto(three_), ...no_ }), 'alice', 'main2', no_);
    expect([life(t, 'alice', 'bob'), zone(t, three_)]).toEqual([[20, 17], 'graveyard']);
  });
});

describe('coral: permanents', () => {
  it('Tahngarth, First Mate', () => {
    const g = three(['Tahngarth, First Mate', BEAR]);
    const [tahn, bear, other] = [field(g, 'Tahngarth, First Mate'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    const go = (tapped: boolean) => {
      const f = facing(structuredClone(g));
      f.objects[tahn]!.tapped = tapped;
      return until(attacks(f, [[bear, carol], [other, alice]]), 'bob', 'main2', { ...calm, ...yes, ...option((p) => p.options.find((o) => /carol/i.test(o)) ?? p.options[0]!) });
    };
    const s = go(true);
    expect([life(s, 'alice', 'carol'), owner(s, tahn)]).toEqual([[18, 20 - 2 - 5], ['alice']]);
    expect(life(go(false), 'alice', 'carol')).toEqual([18, 18]);
  });

  it('Mana Cache', () => {
    const g = game(['Mana Cache']);
    const cache = field(g, 'Mana Cache');
    lands(g, 'bob', 2);
    g.objects[cache]!.counters.charge = 2;
    const makes = (x: GameState, who: string) => legalActions(x, who).filter((a) => a.type === 'activate_mana' && a.object === cache).length;
    expect([makes(g, 'alice'), makes(ending(g), 'alice')]).toEqual([1, 0]);
    const s = later(g);
    expect(makes(s, 'bob')).toBe(1);
    const t = act(s, legalActions(s, 'bob').find((a) => a.type === 'activate_mana' && a.object === cache)!);
    expect([t.players.bob!.pool.C, counters(t, cache, 'charge')]).toEqual([1, 1]);
    expect(makes(seconds(s, 'alice'), 'alice')).toBe(0);
    expect(counters(until(s, 'alice', 'main1'), cache, 'charge')).toBe(4);
  });

  it("Olag, Ludevic's Hubris", () => {
    const FLY = beast('Hawk', 'Bird', '{1}{W}', { oracle_text: 'Flying' });
    const g = game(["Ludevic, Necrogenius // Olag, Ludevic's Hubris", FLY, BEAR]);
    const ludevic = field(g, "Ludevic, Necrogenius // Olag, Ludevic's Hubris");
    const [hawk, bear] = [yard(g, 'Hawk'), yard(g, 'Bear')];
    mana(g);
    const s = useIts(g, ludevic, { x: 2, costs: { exile: [hawk, bear] } }, these(hawk));
    const c = now(s, ludevic);
    expect([c.name, size(s, ludevic), counters(s, ludevic), [...c.colors].sort(), c.supertypes.includes('Legendary'), c.subtypes]).toEqual(["Olag, Ludevic's Hubris", [6, 6], 2, ['B', 'U', 'W'], true, expect.arrayContaining(['Bird', 'Zombie'])]);
  });

  it('Charmed Pendant', () => {
    const MIX = card('Mix', 'Instant', '{3}{U}{U}{B/R}', '');
    const g = game(['Charmed Pendant', MIX]);
    const pendant = field(g, 'Charmed Pendant');
    const [mix, forest] = onTop(g, 'alice', 'Mix', 'Forest');
    drain(g);
    const s = useIts(g, pendant, {}, option((p) => p.options.find((o) => /R/.test(o))!));
    expect([zones(s, mix!, forest!), s.players.alice!.pool]).toMatchObject([['graveyard', 'library'], { U: 2, R: 1, B: 0 }]);
    const t = mine(s);
    expect(t.players.alice!.pool.U).toBe(0);
    onTop(t, 'alice', 'Forest');
    const u = useIts(t, pendant);
    expect(Object.values(u.players.alice!.pool).every((n) => n === 0)).toBe(true);
  });

  it('Oracle en-Vec', () => {
    const g = three(['Oracle en-Vec', BEAR, TITAN]);
    const [oracle, a, b, c] = [field(g, 'Oracle en-Vec'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob')];
    const s = useIts(g, oracle, at_('bob'), these(a, b));
    const f = facing(s);
    refused(() => attacks(f, [[a, alice], [b, alice], [c, alice]]));
    refused(() => attacks(f, [[a, alice]]));
    const t = until(attacks(f, [[a, alice], [b, alice]]), 'carol', 'main1');
    expect(zones(t, a, b, c)).toEqual(['battlefield', 'battlefield', 'battlefield']);
    // One that couldn't is destroyed all the same; the others are let go after that turn.
    f.objects[a]!.tapped = true;
    const v = until(attacks(f, [[b, alice]]), 'carol', 'main1');
    expect(zones(v, a, b, c)).toEqual(['graveyard', 'battlefield', 'battlefield']);
    const w = facing(until(v, 'alice', 'main1'));
    expect(zone(until(attacks(w, [[c, alice]]), 'bob', 'main2'), c)).toBe('battlefield');
  });

  it('Wall of Dust', () => {
    const g = game(['Wall of Dust', TITAN]);
    const [wall, titan] = [field(g, 'Wall of Dust'), field(g, 'Titan', 'bob')];
    const s = until(attacks(facing(g), [[titan, alice]]), 'bob', 'main2', { ...calm, declare_blockers: { kind: 'declare_blockers', blocks: [{ blocker: wall, attacker: titan }] } as never });
    const t = until(s, 'alice', 'main1');
    const u = settle(until(t, 'bob', 'main1'), {}, (x) => x.pending?.kind === 'declare_attackers' || x.step === 'main2');
    expect(u.pending).toBeFalsy();
    const v = facing(until(u, 'alice', 'main1'));
    expect(v.pending?.kind).toBe('declare_attackers');
  });

  it('Pulse of Llanowar; Harvest Mage', () => {
    const TEMPLE = free('Temple', 'Land', '{T}: Add {C}{C}.');
    const g = game(['Pulse of Llanowar', 'Harvest Mage', TEMPLE]);
    const makes = (x: GameState, id: string, who = 'alice') => legalActions(x, who).filter((a) => a.type === 'activate_mana' && a.object === id).map((a) => { const y = structuredClone(x); drain(y, who); return JSON.stringify(act(y, a).players[who]!.pool); });
    const [forest, temple, his] = [lands(g, 'alice', 1)[0]!, field(g, 'Temple'), lands(g, 'bob', 1)[0]!];
    field(g, 'Pulse of Llanowar');
    expect([makes(g, forest).length, makes(g, temple).length, new Set(makes(g, forest)).size]).toEqual([5, 1, 5]);
    expect(makes(later(g), his, 'bob').length).toBe(1);
    const h = game(['Harvest Mage', TEMPLE, BEAR]);
    const [mage, t2, cost] = [field(h, 'Harvest Mage'), field(h, 'Temple'), give(h, 'alice', 'Bear', 'hand')];
    mana(h);
    const s = useIts(h, mage, { costs: { discard: [cost] } });
    expect(makes(s, t2).sort()).toEqual(['B', 'G', 'R', 'U', 'W'].map((c) => JSON.stringify({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0, [c]: 1 })).sort());
  });

  it('Fasting; a skipped draw step (CR 614.10)', () => {
    const SKIP = free('Pause', 'Enchantment', 'Skip your draw step.');
    const BELL = free('Bell', 'Enchantment', 'At the beginning of your draw step, you gain 1 life.');
    const g = game(['Fasting', SKIP, BELL]);
    const fasting = field(g, 'Fasting');
    field(g, 'Bell');
    const n = hand(g);
    const s = mine(g, yes);
    expect([life(s, 'alice'), hand(s), zone(s, fasting), counters(s, fasting, 'hunger')]).toEqual([[22], n, 'battlefield', 1]);
    const t = mine(g, NO);
    expect([life(t, 'alice'), hand(t), zone(t, fasting)]).toEqual([[21], n + 1, 'graveyard']);
    const h = game([SKIP, BELL]);
    field(h, 'Pause');
    field(h, 'Bell');
    const u = mine(h);
    expect([life(u, 'alice'), hand(u)]).toEqual([[20], hand(h)]);
  });

  it('Cunning Giant; Butcher Orgg (CR 510.1)', () => {
    const g = game(['Cunning Giant', 'Butcher Orgg', BEAR, TITAN]);
    const [giant, orgg, bear, titan] = [field(g, 'Cunning Giant'), field(g, 'Butcher Orgg'), field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob')];
    const perm = (object: string) => ({ kind: 'permanent', object });
    const assign = (x: Record<string, [object, number][]>): Kinds => ({
      assign_combat_damage: { kind: 'assign_combat_damage', assignments: Object.fromEntries(Object.entries(x).map(([id, l]) => [id, l.map(([to_, amount]) => ({ to: to_, amount }))])) } as never,
    });
    const go = (id: string, x: [object, number][], blocks: [string, string][] = []) => until(blocking(g, [id], blocks, assign({ [id]: x })), 'alice', 'main2', assign({ [id]: x }));
    const a = go(giant, [[perm(titan), 4]]);
    expect([a.objects[titan]!.damage, life(a, 'bob')]).toEqual([4, [20]]);
    expect(life(go(giant, [[bob, 4]]), 'bob')).toEqual([16]);
    refused(() => go(giant, [[perm(titan), 2], [bob, 2]]));
    const c = go(giant, [[perm(bear), 4]], [[titan, giant]]);
    expect([zone(c, bear), zone(c, giant)]).toEqual(['battlefield', 'graveyard']);
    const b = go(orgg, [[perm(bear), 2], [bob, 4]], [[titan, orgg]]);
    expect([zone(b, bear), life(b, 'bob')]).toEqual(['graveyard', [16]]);
  });
});

describe('coral: before the game', () => {
  it('Serum Powder (CR 103.5)', () => {
    const PLUG = card('Plug', 'Creature — Bear', '{1}', '', { power: '2', toughness: '2' });
    const deck_ = [...Array(40).fill('Serum Powder'), ...Array(20).fill('Plug')];
    const begin = () => createGame({ players: ['alice', 'bob'].map((id) => ({ id, name: id, deck: deck_ })), cards: { 'Serum Powder': CARD['Serum Powder']!, Plug: PLUG }, seed: 'powder' } as never);
    const g = begin().state;
    const ask = (x: GameState) => x.pending as unknown as { kind: string; player: string; powders?: string[] };
    const who = ask(g).player;
    const choose_ = (x: GameState, answer: object) => act(x, { type: 'choose', player: ask(x).player, answer: { kind: 'mulligan', ...answer } } as never);
    const [powder] = ask(g).powders!;
    const s = choose_(g, { keep: false, powder });
    expect([ask(s).kind, ask(s).player, s.zones.hand[who]!.length, s.zones.exile.length, s.players[who]!.mulligans]).toEqual(['mulligan', who, 7, 7, 0]);
    refused(() => choose_(g, { keep: false, powder: g.zones.library[who]![0] }));
    // After a mulligan: one card goes to the bottom, six are exiled, six drawn, and keeping costs nothing more.
    let t = choose_(s, { keep: false });
    if (ask(t).player !== who) t = choose_(t, { keep: true });
    const next = ask(t).powders![0]!;
    const u = choose_(t, { keep: false, powder: next });
    expect(ask(u).kind).toBe('bottom_cards');
    const other = u.zones.hand[who]!.find((x) => x !== next)!;
    const v = act(u, { type: 'choose', player: who, answer: { kind: 'bottom_cards', objects: [other] } } as never);
    expect([v.zones.hand[who]!.length, v.zones.exile.length, zone(v, other)]).toEqual([6, 13, 'library']);
    const w = choose_(v, { keep: true });
    expect([w.started, w.zones.hand[who]!.length]).toEqual([true, 6]);
  });
});
