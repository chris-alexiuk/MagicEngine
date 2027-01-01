import { describe, expect, it } from 'vitest';
import { linkNamed } from '@mtg/compiler';
import { legalActions, viewFor, type GameState } from '../src/index.js';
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

/** The most played cards that were still by hand, eleventh round: grammar/jasper.ts. */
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

/** What makes cards by name carries them, as in the pool. */
linkNamed(Object.values(CARD));
const called = (g: GameState, name: string, zoneOf: string, who = 'alice') => {
  const l = zoneOf === 'battlefield' ? g.zones.battlefield.filter((x) => g.objects[x]!.controller === who) : (g.zones as unknown as Record<string, Record<string, string[]>>)[zoneOf]![who]!;
  return l.filter((x) => g.cards[g.objects[x]!.card]?.name === name);
};
const LAND = (name: string, type: string, text = '') => free(name, `Land — ${type}`, text);
const cycle_ = (g: GameState, id: string, replies: Kinds = {}) => useIts(g, id, {}, replies);

describe('jasper: cards made by name', () => {
  it("Rusko, Clockmaker; Sanguine Brushstroke; Toralf's Disciple; Case of the Lost Witness", () => {
    const g = game(['Rusko, Clockmaker', 'Sanguine Brushstroke', "Toralf's Disciple", 'Case of the Lost Witness', BEAR]);
    const s = say(g, 'Rusko, Clockmaker').g;
    const [clock] = called(s, 'Midnight Clock', 'battlefield');
    expect([!!clock, s.objects[clock!]!.token ?? false, s.objects[clock!]!.owner]).toEqual([true, false, 'alice']);
    // It is a card: back to the hand, and it can be cast.
    const t = say(g, 'Sanguine Brushstroke').g;
    expect([called(t, 'Blood Artist', 'battlefield').length, tokens(t, 'alice', 'Blood').length]).toEqual([1, 1]);
    const disciple = field(g, "Toralf's Disciple");
    const n = deck(g).length;
    const u = attacking(g, [disciple]);
    expect([deck(u).length - n, called(u, 'Lightning Bolt', 'library').length]).toEqual([4, 4]);
    const h = hand(g);
    const v = say(structuredClone(g), 'Case of the Lost Witness').g;
    expect([called(v, 'Fblthp, the Lost', 'library').length + called(v, 'Fblthp, the Lost', 'hand').length, hand(v) - h]).toEqual([4, 1]);
  });

  it('Oracle of the Alpha; the Collectors', () => {
    const g = game(['Oracle of the Alpha', 'Emerald Collector', 'Jet Collector', 'Ruby Collector', 'Sapphire Collector', BEAR, ZIP, free('Look', 'Sorcery', 'Draw three cards.')]);
    const n = deck(g).length;
    const s = say(g, 'Oracle of the Alpha').g;
    expect([deck(s).length - n, called(s, 'Black Lotus', 'library').length, called(s, 'Time Walk', 'library').length]).toEqual([9, 1, 1]);
    field(g, 'Emerald Collector');
    const t = say(say(g, 'Look').g, 'Look').g;
    expect(called(t, 'Mox Emerald', 'hand').length).toBe(1);
    const again_ = say(mine(t), 'Look').g;
    expect(called(again_, 'Mox Emerald', 'hand').length).toBe(1);
    const h = game(['Ruby Collector', 'Sapphire Collector', 'Jet Collector', BEAR, ZIP]);
    const bears = [1, 2, 3].map(() => field(h, 'Bear'));
    ['Ruby Collector', 'Sapphire Collector', 'Jet Collector'].forEach((x) => field(h, x));
    expect(called(attacking(h, bears.slice(0, 2)), 'Mox Ruby', 'hand').length).toBe(0);
    expect(called(attacking(h, bears), 'Mox Ruby', 'hand').length).toBe(1);
    const u = say(say(h, 'Zip').g, 'Zip').g;
    expect(called(u, 'Mox Sapphire', 'hand').length).toBe(1);
    [1, 2].forEach(() => yard(u, 'Bear'));
    const v = until(u, 'alice', 'end');
    expect([v.zones.graveyard.alice!.length, called(v, 'Mox Jet', 'hand').length]).toEqual([4, 1]);
  });

  it('Euru, Acorn Scrounger; Overcooked; Perforator Crocodile', () => {
    const g = game(['Euru, Acorn Scrounger', 'Overcooked', 'Perforator Crocodile', BEAR]);
    const dead = [1, 2, 3].map(() => yard(g, 'Bear'));
    const s = say(g, 'Euru, Acorn Scrounger', {}, { ...yes, ...every, ...SHARE }).g;
    expect([called(s, 'Chitterspitter', 'battlefield').length, zones(s, ...dead)]).toEqual([1, ['exile', 'exile', 'exile']]);
    expect(called(say(g, 'Euru, Acorn Scrounger', {}, NO).g, 'Chitterspitter', 'battlefield').length).toBe(0);
    const h = game(['Overcooked', BEAR]);
    field(h, 'Overcooked');
    const one = until(say(structuredClone(h), 'Bear').g, 'bob', 'upkeep');
    expect([called(one, 'Food Fight', 'battlefield').length, tokens(one, 'alice', 'Food').length]).toEqual([0, 1]);
    const two = until(say(say(h, 'Bear').g, 'Bear').g, 'bob', 'upkeep');
    expect([called(two, 'Food Fight', 'battlefield').length, tokens(two, 'alice', 'Food').length]).toEqual([1, 0]);
    const k = game(['Perforator Crocodile', TITAN]);
    const [a, b, own] = [field(k, 'Titan', 'bob'), field(k, 'Titan', 'bob'), field(k, 'Titan')];
    const t = say(k, 'Perforator Crocodile').g;
    expect([size(t, a), size(t, b), size(t, own), called(t, 'Stab Wound', 'battlefield').length]).toEqual([[5, 5], [5, 5], [7, 7], 2]);
    expect(life(until(t, 'bob', 'main1'), 'bob')).toEqual([16]);
  });

  it('Sigardian Evangel; Pinchy McStingbutt', () => {
    const g = game(['Sigardian Evangel', 'Pinchy McStingbutt', BEAR]);
    const his = field(g, 'Bear', 'bob');
    const s = say(g, 'Sigardian Evangel', {}, onto(his)).g;
    expect([called(s, 'Sigardian Evangel', 'hand').length, s.objects[his]!.tapped]).toEqual([1, true]);
    const t = until(s, 'bob', 'upkeep');
    expect([called(t, 'Sigardian Evangel', 'hand').length, called(t, 'Sigardian Evangel', 'graveyard').length]).toEqual([0, 1]);
    const pinchy = field(g, 'Pinchy McStingbutt');
    const got = (x: GameState) => ['Death of a Thousand Stings', 'Lethal Sting', 'Stinging Shot'].map((n) => called(x, n, 'hand').length);
    expect(got(at2(g, [pinchy])).reduce((x, y) => x + y)).toBe(1);
    expect(rolled(g, (x) => at2(x, [pinchy]), (x) => got(x)[2] === 1)).toBeTruthy();
  });

  it('Garth One-Eye', () => {
    const g = game(['Garth One-Eye', free('Charm', 'Enchantment', ''), BEAR]);
    const garth = field(g, 'Garth One-Eye');
    const charm = field(g, 'Charm', 'bob');
    mana(g);
    const choose_ = (name: string, more: Kinds = {}): Kinds => ({ ...option((p) => p.options.find((o) => o === name) ?? p.options[0]!), ...more });
    const s = useIts(g, garth, {}, { ...choose_('Disenchant'), cast_free: { kind: 'cast_free', cast: true, targets: [[obj(charm)]], autoTap: true } as never });
    expect([zone(s, charm), spent(g) - spent(s), called(s, 'Disenchant', 'graveyard').length]).toEqual(['graveyard', 2, 0]);
    // A permanent's copy is a token; and no name twice.
    const t = mine(s);
    mana(t);
    const seen: string[][] = [];
    const u = useIts(t, garth, {}, { choose_option: ((p: Asked) => { seen.push(p.options); return { kind: 'choose_option', choice: 'Shivan Dragon' }; }) as never, cast_free: { kind: 'cast_free', cast: true, autoTap: true } as never });
    expect(seen[0]).toEqual(['Braingeyser', 'Terror', 'Shivan Dragon', 'Regrowth', 'Black Lotus']);
    expect([coins(u).map((x) => size(u, x)), spent(t) - spent(u)]).toEqual([[[5, 5]], 6]);
    // Nothing is paid for a copy that isn't cast.
    const v = useIts(t, garth, {}, { ...choose_('Black Lotus'), ...no_ });
    expect([coins(v).length, v.zones.exile.length]).toEqual([0, 0]);
  });
});

describe('jasper: permanents', () => {
  it('The Fallen', () => {
    const WALKER = card('Walker', 'Planeswalker — Jace', '{0}', '+1: You gain 1 life.', { loyalty: '5' });
    const g = three(['The Fallen', WALKER]);
    const [fallen, hers, other] = [field(g, 'The Fallen'), loyal(g, 'Walker', 5, 'carol'), loyal(g, 'Walker', 5, 'bob')];
    const s = until(attacking(g, [fallen]), 'alice', 'main2');
    const t = until(s, 'alice', 'draw');
    expect([life(t, 'bob', 'carol'), counters(t, hers, 'loyalty')]).toEqual([[17, 20], 5]);
    const u = until(attacking(t, [fallen], {}, { kind: 'planeswalker', object: hers }), 'alice', 'main2');
    const v = until(until(u, 'carol', 'main1'), 'alice', 'draw');
    expect([life(v, 'bob', 'carol'), counters(v, hers, 'loyalty'), counters(v, other, 'loyalty')]).toEqual([[16, 20], 2, 5]);
  });

  it('Bell Borca, Spectral Sergeant', () => {
    const g = game(['Bell Borca, Spectral Sergeant', NINE, ELF, BEAR, free('Banish', 'Instant', 'Exile target creature.')]);
    const bell = field(g, 'Bell Borca, Spectral Sergeant');
    const elf = field(g, 'Two', 'bob');
    expect(size(g, bell)).toEqual([0, 5]);
    const s = say(g, 'Banish', aim(elf)).g;
    expect(size(s, bell)).toEqual([2, 5]);
    onTop(s, 'alice', 'Nine');
    const t = until(later(s), 'alice', 'main1');
    expect([size(later(s), bell)[0], size(t, bell)[0]]).toEqual([0, expect.any(Number)]);
    expect(size(t, bell)[0]).toBe(9);
  });

  it('Damping Engine', () => {
    const g = game(['Damping Engine', BEAR, ZIP, HILL]);
    field(g, 'Damping Engine');
    const [bear, zip, hill] = [cardIn(g, 'Bear', 'hand'), cardIn(g, 'Zip', 'hand'), cardIn(g, 'Hill', 'hand')];
    const his = [1, 2].map(() => field(g, 'Bear', 'bob'));
    expect([casts(g, bear).length, casts(g, hill).length]).toEqual([1, 1]);
    const h = structuredClone(g);
    const more_ = [field(h, 'Bear'), field(h, 'Bear')];
    expect([casts(h, bear), casts(h, hill), casts(h, zip).length]).toEqual([[], [], 1]);
    const ways = legalActions(h, 'alice').filter((a) => a.type === 'activate');
    expect(ways.length).toBe(1);
    const s = act(h, { ...ways[0]!, costs: { sacrifice: [more_[0]!] } } as never);
    field(s, 'Bear');
    const t = structuredClone(s);
    expect([zone(t, more_[0]!), t.stack.length, casts(t, bear).length]).toEqual(['graveyard', 0, 1]);
    // Bob may too, once he has the most.
    his.push(field(g, 'Bear', 'bob'));
    const b = structuredClone(g);
    expect(legalActions(pass(b), 'bob').filter((a) => a.type === 'activate').length).toBe(1);
  });

  it('Unpredictable Cyclone', () => {
    const CYC = card('Roller', 'Sorcery', '{9}', 'You gain 1 life.\nCycling {0}');
    const CYCLAND = free('Tract', 'Land', 'Cycling {0}');
    const g = game(['Unpredictable Cyclone', CYC, CYCLAND, NINE, BEAR]);
    field(g, 'Unpredictable Cyclone');
    const top = onTop(g, 'alice', 'Bear', 'Bear', 'Nine', 'Bear');
    const [roller, tract] = [cardIn(g, 'Roller', 'hand'), cardIn(g, 'Tract', 'hand')];
    const n = hand(g);
    const s = cycle_(g, roller, yes);
    expect([life(s, 'alice'), hand(s) - n, zones(s, ...top)]).toEqual([[29], -1, ['library', 'library', 'graveyard', 'library']]);
    expect(deck(s).slice(-2).sort()).toEqual([top[0]!, top[1]!].sort());
    const t = cycle_(g, tract, yes);
    expect([life(t, 'alice'), hand(t) - n]).toEqual([[20], 0]);
  });

  it('Shape of the Wiitigo; Wiitigo', () => {
    const g = game(['Shape of the Wiitigo', 'Wiitigo', BEAR]);
    const bear = field(g, 'Bear');
    const s = say(g, 'Shape of the Wiitigo', aim(bear)).g;
    expect(counters(s, bear)).toBe(6);
    const idle = mine(s);
    expect(counters(idle, bear)).toBe(5);
    const t = mine(until(attacking(idle, [bear]), 'alice', 'main2'));
    expect(counters(t, bear)).toBe(6);
    expect(counters(mine(t), bear)).toBe(5);
    const h = game(['Wiitigo', BEAR]);
    const w = say(h, 'Wiitigo');
    const his = field(w.g, 'Bear', 'bob');
    const mid = structuredClone(w.g);
    expect(counters(mine(mid), w.id)).toBe(5);
    const f = facing(mid);
    const blocked = until(attacks(f, [[his, alice]]), 'alice', 'main1', { ...calm, declare_blockers: { kind: 'declare_blockers', blocks: [{ blocker: w.id, attacker: his }] } as never });
    expect(counters(blocked, w.id)).toBe(7);
  });

  it('Vodalian War Machine', () => {
    const FISH = beast('Fish', 'Merfolk');
    const g = game(['Vodalian War Machine', FISH]);
    const [machine, a, b, c] = [field(g, 'Vodalian War Machine'), field(g, 'Fish'), field(g, 'Fish'), field(g, 'Fish', 'bob')];
    const pump = uses(g, machine).at(-1)!;
    const s = settle(act(g, { ...pump, costs: { crew: [a] } } as never));
    expect(size(s, machine)).toEqual([2, 5]);
    s.objects[c]!.tapped = true;
    expect(zones(dies(structuredClone(s), machine), a, b, c)).toEqual(['graveyard', 'battlefield', 'battlefield']);
    expect(zone(dies(later(s), machine), a)).toBe('battlefield');
  });

  it('Mirror-Shield Hoplite', () => {
    const BACK = card('Helper', 'Creature — Human', '{0}', 'Backup 1\nFlying', { power: '1', toughness: '1' });
    const g = game(['Mirror-Shield Hoplite', BACK, BEAR]);
    field(g, 'Mirror-Shield Hoplite');
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear')];
    const s = say(g, 'Helper', {}, { ...onto(a), ...again(b) }).g;
    expect([counters(s, a), counters(s, b), has(s, a, 'flying'), has(s, b, 'flying')]).toEqual([1, 1, true, true]);
    const t = say(s, 'Helper', {}, { ...onto(a), ...again(b) }).g;
    expect([counters(t, a), counters(t, b)]).toEqual([2, 1]);
  });

  it('Heart of Bogardan', () => {
    const g = game(['Heart of Bogardan', TITAN]);
    const heart = field(g, 'Heart of Bogardan');
    const his = field(g, 'Titan', 'bob');
    plus(g, heart, 2, 'age');
    const s = until(later(g), 'alice', 'main1', { ...calm, ...pay(false), ...to(bob) });
    expect([zone(s, heart), life(s, 'bob'), s.objects[his]!.damage]).toEqual(['graveyard', [16], 4]);
  });

  it('Security Rhox', () => {
    const GOLD = free('Trove', 'Sorcery', 'Create two Treasure tokens.');
    const g = game(['Security Rhox', GOLD]);
    const id = cardIn(g, 'Security Rhox', 'hand');
    poolOf(g, { R: 1, G: 1 });
    expect(casts(g, id)).toEqual([]);
    const s = say(g, 'Trove').g;
    drain(s);
    const way = casts(structuredClone(s), id);
    expect(way.length).toBe(1);
    const t = settle(act(s, way[0]!));
    expect([zone(t, id), coins(t).length]).toEqual(['battlefield', 0]);
  });

  it('Quarum Trench Gnomes', () => {
    const DUAL = LAND('Dual', 'Plains Mountain');
    const g = game(['Quarum Trench Gnomes', DUAL]);
    const [gnomes, land] = [field(g, 'Quarum Trench Gnomes'), field(g, 'Dual', 'bob')];
    const s = mine(useIts(g, gnomes, aim(land)));
    const t = later(s);
    const makes = legalActions(t, 'bob').filter((a) => a.type === 'activate_mana' && a.object === land);
    const made = makes.map((a) => { const x = act(t, a); return (['W', 'R', 'C'] as const).filter((c) => x.players.bob!.pool[c]); }).flat();
    expect(made.sort()).toEqual(['C', 'R']);
  });

  it('Temporal Aperture; Bösium Strip', () => {
    const g = game(['Temporal Aperture', 'Bösium Strip', NINE, ZIP, BEAR]);
    const [hole, strip] = [field(g, 'Temporal Aperture'), field(g, 'Bösium Strip')];
    g.zones.library.alice!.splice(0).forEach((x) => delete g.objects[x]);
    const [nine] = onTop(g, 'alice', 'Nine');
    mana(g);
    const s = useIts(structuredClone(g), hole);
    drain(s);
    expect(casts(s, nine!).length).toBe(1);
    expect(life(settle(act(s, casts(s, nine!)[0]!)), 'alice')).toEqual([29]);
    const moved = structuredClone(s);
    onTop(moved, 'alice', 'Bear');
    expect(casts(moved, nine!)).toEqual([]);
    const [low, high] = [yard(g, 'Zip'), yard(g, 'Nine')];
    const t = useIts(g, strip);
    expect([casts(t, low), casts(t, high).length]).toEqual([[], 1]);
    const u = settle(act(t, { ...casts(t, high)[0]!, autoTap: true } as never));
    expect([zone(u, high), casts(u, low).length]).toEqual(['exile', 1]);
  });

  it('Metamorphic Alteration', () => {
    const g = game(['Metamorphic Alteration', BEAR, TITAN, WALL, free('Shift', 'Sorcery', 'Attach target Aura to target creature.')]);
    const [bear, titan, third] = [field(g, 'Bear'), field(g, 'Titan', 'bob'), field(g, 'Wall')];
    const { g: s, id } = say(g, 'Metamorphic Alteration', aim(bear), these(titan));
    expect([size(s, bear), now(s, bear).name]).toEqual([[7, 7], 'Titan']);
    // What was chosen may leave, and the Aura may go to another creature.
    const t = dies(s, titan);
    expect(size(t, bear)).toEqual([7, 7]);
    const u = say(t, 'Shift', aim(id, third)).g;
    expect([size(u, bear), size(u, third), (u.objects[id]!.attachedTo as { id: string }).id]).toEqual([[2, 2], [7, 7], third]);
  });

  it("Paleontologist's Pick-Axe // Dinosaur Headdress", () => {
    const g = game(["Paleontologist's Pick-Axe // Dinosaur Headdress", BEAR, TITAN, WALL]);
    const axe = field(g, "Paleontologist's Pick-Axe // Dinosaur Headdress");
    const [bear, other, titan, wall] = [field(g, 'Bear'), field(g, 'Bear'), yard(g, 'Titan'), yard(g, 'Wall')];
    mana(g);
    const craft = uses(g, axe).at(-1)!;
    const s = settle(act(g, { ...craft, costs: { exile: [titan, wall] }, autoTap: true } as never), { ...onto(bear), ...these(titan) });
    expect([size(s, bear), now(s, bear).name]).toEqual([[7, 7], 'Titan']);
    const t = useIts(s, axe, aim(other), these(wall));
    expect([size(t, bear), size(t, other)]).toEqual([[2, 2], [0, 9]]);
  });

  it('Musician', () => {
    const g = game(['Musician', BEAR]);
    const [one, two, bear] = [field(g, 'Musician'), field(g, 'Musician'), field(g, 'Bear', 'bob')];
    const s = useIts(useIts(g, one, aim(bear)), two, aim(bear));
    expect([counters(s, bear, 'music'), now(s, bear).keywords.length]).toEqual([2, 1]);
    const t = pass(s);
    mana(t, 'bob');
    expect(zone(until(t, 'bob', 'main1', { ...calm, ...pay(false) }), bear)).toBe('graveyard');
    const u = structuredClone(s);
    lands(u, 'bob', 2);
    expect(zone(until(u, 'bob', 'main1', { ...calm, ...pay(true) }), bear)).toBe('battlefield');
  });

  it('Illusionary Terrain', () => {
    const g = game(['Illusionary Terrain', free('Hills', 'Basic Land — Mountain', ''), LAND('Dual', 'Forest Mountain')]);
    const [hills, dual] = [field(g, 'Hills', 'bob'), field(g, 'Dual')];
    const s = say(g, 'Illusionary Terrain', {}, enters_({ choice: 'Mountain, then Island' })).g;
    expect([now(s, hills).subtypes, now(s, dual).subtypes]).toEqual([['Island'], ['Forest', 'Mountain']]);
  });

  it('Raiding Party', () => {
    const KNIGHT = card('Knight', 'Creature — Human Knight', '{W}', '', { power: '1', toughness: '1' });
    const g = game(['Raiding Party', KNIGHT, beast('Brute', 'Orc'), BEAR, free('Flats', 'Basic Land — Plains', '')]);
    const [party, , knight] = [field(g, 'Raiding Party'), field(g, 'Brute'), field(g, 'Knight', 'bob')];
    field(g, 'Bear', 'bob');
    const flats = [1, 2, 3].map(() => field(g, 'Flats', 'bob'));
    const mine_ = field(g, 'Flats');
    const s = useIts(g, party, {}, picksBy({ bob: [knight, flats[0]!, flats[1]!] }));
    expect([zones(s, ...flats), zone(s, mine_), s.objects[knight]!.tapped]).toEqual([['battlefield', 'battlefield', 'graveyard'], 'graveyard', true]);
    const t = useIts(g, party, {}, none_);
    expect(zones(t, ...flats, mine_)).toEqual(Array(4).fill('graveyard'));
  });

  it('Johan', () => {
    const g = game(['Johan', BEAR]);
    const [johan, bear] = [field(g, 'Johan'), field(g, 'Bear')];
    const s = attacking(g, [bear], yes);
    expect(!!s.objects[bear]!.tapped).toBe(false);
    refused(() => attacking(g, [johan], yes));
    expect(!!attacking(g, [bear], NO).objects[bear]!.tapped).toBe(true);
    const h = structuredClone(g);
    h.objects[johan]!.tapped = true;
    expect(!!attacking(h, [bear], yes).objects[bear]!.tapped).toBe(true);
  });

  it('Rock Hydra', () => {
    const g = game(['Rock Hydra', SHOT(2), SHOT(3)]);
    const { g: s, id } = say(g, 'Rock Hydra', { x: 3 });
    const t = say(s, 'Shot 2', aim(id)).g;
    expect([counters(t, id), t.objects[id]!.damage ?? 0, zone(t, id)]).toEqual([1, 0, 'battlefield']);
    expect(zone(say(t, 'Shot 3', aim(id)).g, id)).toBe('graveyard');
  });

  it('Tetravus', () => {
    const g = game(['Tetravus', AURA]);
    const { g: s, id } = say(g, 'Tetravus');
    const t = until(later(s), 'alice', 'main1', { ...calm, ...yes, ...none_, choose_option: option((p) => (p.options.includes('2') ? '2' : p.options[0]!)).choose_option! });
    expect([counters(t, id), coins(t).map((x) => [size(t, x), has(t, x, 'flying')])]).toEqual([1, [[[1, 1], true], [[1, 1], true]]]);
    const halo = say(t, 'Halo', aim(coins(t)[0]!));
    expect(zone(halo.g, halo.id)).toBe('graveyard');
    const u = until(later(t), 'alice', 'main1', { ...calm, ...every, choose_option: option((p) => (p.options.includes('0') ? '0' : p.options[0]!)).choose_option! });
    expect([counters(u, id), coins(u)]).toEqual([3, []]);
  });

  it('Wall of Shadows', () => {
    const g = game(['Wall of Shadows', free('Breach', 'Instant', 'Destroy target Wall.'), free('Snuff', 'Instant', 'Destroy target creature.')]);
    const id = field(g, 'Wall of Shadows');
    refused(() => say(g, 'Breach', aim(id)));
    expect(zone(say(g, 'Snuff', aim(id)).g, id)).toBe('graveyard');
  });

  it('Melira, the Living Cure', () => {
    const SICK = (n: string) => free(`Sick ${n}`, 'Sorcery', `Each player gets ${n} poison counters.`);
    const g = game(['Melira, the Living Cure', SICK('two'), BEAR]);
    const [id, bear] = [field(g, 'Melira, the Living Cure'), field(g, 'Bear')];
    const s = say(say(g, 'Sick two').g, 'Sick two').g;
    expect([s.players.alice!.poison, s.players.bob!.poison]).toEqual([1, 4]);
    expect(say(mine(s), 'Sick two').g.players.alice!.poison).toBe(2);
    const t = dies(useIts(g, id, aim(bear)), bear);
    expect([zone(t, id), zone(t, bear)]).toEqual(['exile', 'battlefield']);
    refused(() => useIts(g, id, aim(id)));
  });
});

describe('jasper: spells', () => {
  it('Juxtapose', () => {
    const g = game(['Juxtapose', ELF, TITAN, NINE, ROCK, card('Big', 'Creature — Ox', '{6}', '', { power: '6', toughness: '6' })]);
    const [elf, low, big, rock] = [field(g, 'Two'), field(g, 'Titan'), field(g, 'Big', 'bob'), field(g, 'Rock')];
    const s = say(g, 'Juxtapose', at_('bob')).g;
    expect(owner(s, elf, low, big, rock)).toEqual(['bob', 'alice', 'alice', 'alice']);
    const his = field(g, 'Rock', 'bob');
    const t = say(g, 'Juxtapose', at_('bob')).g;
    expect(owner(t, elf, big, rock, his)).toEqual(['bob', 'alice', 'bob', 'alice']);
  });

  it('Storyweave', () => {
    const TALE = card('Tale', 'Enchantment — Saga', '{0}', 'I — You gain 1 life.\nII — You gain 1 life.\nIII — You gain 1 life.\nIV — You gain 1 life.');
    const GOD = card('Idol', 'Enchantment Creature — God', '{0}', '', { power: '1', toughness: '1' });
    const g = game(['Storyweave', TALE, GOD, BEAR]);
    const { g: a, id: tale } = say(g, 'Tale');
    const s = say(a, 'Storyweave', { modes: [1], ...aim(tale) }).g;
    expect([counters(s, tale, 'lore'), life(s, 'alice')]).toEqual([3, [23]]);
    const { g: b, id: bear } = say(s, 'Bear');
    const { g: c, id: idol } = say(b, 'Idol');
    const { g: d_, id: second } = say(c, 'Idol');
    expect([counters(d_, bear), counters(d_, idol), counters(d_, second)]).toEqual([0, 2, 0]);
    const { g: e, id: late } = say(mine(s), 'Idol');
    expect(counters(e, late)).toBe(0);
  });

  it('Liquid Fire', () => {
    const g = game(['Liquid Fire', TITAN]);
    const his = field(g, 'Titan', 'bob');
    const s = say(g, 'Liquid Fire', aim(his), enters_({ choice: '3' })).g;
    expect([s.objects[his]!.damage, life(s, 'bob')]).toEqual([3, [18]]);
    const t = say(g, 'Liquid Fire', aim(his), enters_({ choice: '0' })).g;
    expect([t.objects[his]!.damage ?? 0, life(t, 'bob')]).toEqual([0, [15]]);
  });
});
