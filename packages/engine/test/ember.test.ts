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

/** The most played cards, from 545 on: grammar/ember.ts. */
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

describe('what is on top', () => {
  it('Guild Feud: both of them fight', () => {
    const g = game(['Guild Feud', BEAR, TITAN, ZIP]);
    field(g, 'Guild Feud');
    const [, his] = onTop(g, 'bob', 'Zip', 'Bear', 'Zip', 'Zip');
    const top = onTop(g, 'alice', 'Titan', 'Zip', 'Zip', 'Zip');
    const s = upkeep(g, { ...to(bob), ...every });
    expect([zone(s, his!), zone(s, top[0]!), s.objects[top[0]!]!.damage]).toEqual(['graveyard', 'battlefield', 2]);
    expect(zones(s, top[1]!, top[2]!)).toEqual(['graveyard', 'graveyard']);
    const t = upkeep(g, { ...to(bob), ...picks((p) => (p.player === 'alice' ? p.candidates.slice(0, 1) : [])) });
    expect([zone(t, his!), zone(t, top[0]!), t.objects[top[0]!]!.damage]).toEqual(['graveyard', 'battlefield', 0]);
  });

  it('Kaboom!: another nonland card for each', () => {
    const g = game(['Kaboom!', NINE, beast('Four', 'Bear', '{4}'), HILL], { players: 3 });
    onTop(g, 'alice', 'Hill', 'Four', 'Nine');
    const s = say(g, 'Kaboom!', { targets: [[bob, carol]] }, every).g;
    expect(life(s, 'bob', 'carol')).toEqual([16, 11]);
    expect(deck(s).slice(-3).map((x) => (s.objects[x]!.zone))).toEqual(['library', 'library', 'library']);
  });

  it('Glint Raker: an artifact among as many as it dealt', () => {
    const g = game(['Glint Raker', card('Rock', 'Artifact', '{2}', ''), ZIP]);
    const r = field(g, 'Glint Raker');
    field(g, 'Rock');
    expect(size(g, r)).toEqual([3, 3]);
    const top = onTop(g, 'alice', 'Zip', 'Rock', 'Zip', 'Zip');
    const s = at2(g, [r], { ...yes, ...every });
    expect(zones(s, ...top)).toEqual(['graveyard', 'hand', 'graveyard', 'library']);
  });

  it('The Caretaker, Captain Benjamin Sisko: dilemmas', () => {
    const g = game(['The Caretaker', 'Captain Benjamin Sisko', free('Fork', 'Instant', 'Choose one —\n• You gain 1 life.\n• You gain 2 life.'), ZIP, HILL]);
    field(g, 'The Caretaker');
    field(g, 'Captain Benjamin Sisko');
    const top = onTop(g, 'bob', 'Hill', 'Zip');
    const fork = (x: GameState) => say(x, 'Fork', { modes: [1] }).g;
    const s = until(fork(fork(g)), 'bob', 'upkeep', { ...to(bob), ...yes, ...every });
    expect(tokens(s, 'alice', 'Officer Token').length || tokens(s, 'alice', 'Officer').length).toBe(2);
    expect(zones(s, ...top)).toEqual(['exile', 'graveyard']);
    expect(life(s, 'alice')).toEqual([25]);
    const t = until(say(g, 'Zip').g, 'bob', 'upkeep', { ...to(bob), ...yes, ...every });
    expect(zones(t, ...top)).toEqual(['library', 'library']);
  });

  it('Mindblaze, Scrying Glass: exactly that many', () => {
    const g = game(['Mindblaze', 'Scrying Glass', ZIP, card('Ruby', 'Instant', '{R}', ''), card('Emerald', 'Instant', '{G}', '')]);
    onTop(g, 'bob', 'Zip', 'Zip', 'Ruby');
    const zips = deck(g, 'bob').filter((x) => g.objects[x]!.card === g.objects[deck(g, 'bob')[0]!]!.card).length;
    const blaze = (more: number, n = zips + more) => life(say(structuredClone(g), 'Mindblaze', at_('bob'), says('Zip', String(n))).g, 'bob');
    expect([blaze(0), blaze(-1), blaze(1)]).toEqual([[12], [20], [20]]);
    const glass = field(g, 'Scrying Glass');
    emptied(g, 'bob');
    give(g, 'bob', 'Ruby', 'hand');
    give(g, 'bob', 'Ruby', 'hand');
    give(g, 'bob', 'Emerald', 'hand');
    const look = (n: number, c: string) => {
      const x = structuredClone(g);
      mana(x);
      return hand(useIts(x, glass, at_('bob'), { ...says(String(n), new RegExp(`^${c}$`, 'i')), ...none_ })) - hand(x);
    };
    expect([look(2, 'R|red'), look(1, 'G|green'), look(1, 'R|red')]).toEqual([1, 1, 0]);
  });

  it('Struggle for Sanity: turn about, his go back', () => {
    const g = game(['Struggle for Sanity', ZIP, BEAR, TITAN]);
    emptied(g, 'bob');
    const [a, b, c] = ['Zip', 'Bear', 'Titan'].map((n) => give(g, 'bob', n, 'hand'));
    const s = say(g, 'Struggle for Sanity', at_('bob'), picks((p) => [p.player === 'bob' ? p.candidates.find((x) => x === c) ?? p.candidates[0]! : p.candidates[0]!])).g;
    expect(zones(s, a!, b!, c!)).toEqual(['graveyard', 'hand', 'hand']);
  });
});

describe('fights', () => {
  it('Aetherplasm: something else blocks', () => {
    const g = game(['Aetherplasm', BEAR, TITAN]);
    const [him, mine_] = [field(g, 'Bear', 'bob'), field(g, 'Aetherplasm')];
    const titan = give(g, 'alice', 'Titan', 'hand');
    const s = settle(attacks(facing(g), [[him, alice]]), { ...calm, ...yes, ...these(titan), declare_blockers: { kind: 'declare_blockers', blocks: [{ blocker: mine_, attacker: him }] } as never }, (x) => x.step === 'main2');
    expect(zones(s, him, mine_, titan)).toEqual(['graveyard', 'hand', 'battlefield']);
    expect(life(s, 'alice')).toEqual([20]);
  });

  it('False Orders, Balduvian Warlord, Ydwen Efreet: out of the fight', () => {
    const g = game(['False Orders', 'Balduvian Warlord', 'Ydwen Efreet', BEAR, TITAN, WALL]);
    const [bear, titan, wall, lord] = [field(g, 'Bear'), field(g, 'Titan'), field(g, 'Wall', 'bob'), field(g, 'Balduvian Warlord')];
    const on = block(g, [bear, titan], [[wall, bear]]);
    // Unblocked again, and it blocks the other.
    const s = until(say(structuredClone(on), 'False Orders', aim(wall), these(titan)).g, 'alice', 'main2');
    expect(life(s, 'bob')).toEqual([18]);
    const t = until(say(structuredClone(on), 'False Orders', aim(wall), picks(() => [])).g, 'alice', 'main2');
    expect(life(t, 'bob')).toEqual([11]);
    expect(life(until(activate(structuredClone(on), lord, /Remove target/, aim(wall), these(titan)), 'alice', 'main2'), 'bob')).toEqual([18]);
    // Another that blocks it: still blocked.
    const two = field(g, 'Wall', 'bob');
    const u = until(say(block(g, [bear, titan], [[wall, bear], [two, bear]]), 'False Orders', aim(wall), picks(() => [])).g, 'alice', 'main2');
    expect(life(u, 'bob')).toEqual([13]);
    const h = game(['Ydwen Efreet', BEAR]);
    const [it_, foe] = [field(h, 'Ydwen Efreet', 'bob'), field(h, 'Bear')];
    const go = (x: GameState) => until(block(x, [foe], [[it_, foe]]), 'alice', 'main2');
    const lost = rolled(h, go, (x) => x.players.bob!.life === 18);
    expect(zone(lost, foe)).toBe('battlefield');
    expect(zone(rolled(h, go, (x) => x.players.bob!.life === 20), foe)).toBe('graveyard');
  });

  it('Blaze of Glory: every one of them', () => {
    const g = game(['Blaze of Glory', BEAR, WALL]);
    const [a, b, w] = [field(g, 'Bear'), field(g, 'Bear'), field(g, 'Wall', 'bob')];
    const s = say(attacking(g, [a, b]), 'Blaze of Glory', aim(w)).g;
    const asked = settle(s, {}, (x) => x.pending?.kind === 'declare_blockers');
    const blocks = (...on: string[]) => act(asked, { type: 'choose', player: 'bob', answer: { kind: 'declare_blockers', blocks: on.map((attacker) => ({ blocker: w, attacker })) } } as never);
    refused(() => blocks());
    refused(() => blocks(a));
    expect(Object.keys(blocks(a, b).combat!.blockers)).toEqual([w]);
    expect(life(settle(s, { ...calm, declare_blockers: { kind: 'declare_blockers', blocks: [{ blocker: w, attacker: a }, { blocker: w, attacker: b }] } as never }, (x) => x.step === 'main2'), 'bob')).toEqual([20]);
  });

  it('Halls of Mist, Season of the Witch, Magnetic Web', () => {
    const g = game(['Halls of Mist', 'Season of the Witch', 'Magnetic Web', BEAR, TITAN, WALL, card('Post', 'Creature — Wall', '{0}', 'Defender', { power: '0', toughness: '3' })]);
    const h = structuredClone(g);
    const bear = field(h, 'Bear');
    field(h, 'Halls of Mist');
    lands(h, 'alice', 3);
    const next = until(at2(h, [bear]), 'alice', 'main1', pay(true));
    refused(() => attacking(next, [bear]));
    const w = structuredClone(g);
    field(w, 'Season of the Witch');
    const [a, b, post, his] = [field(w, 'Bear'), field(w, 'Titan'), field(w, 'Post'), field(w, 'Bear', 'bob')];
    const s = until(at2(w, [a]), 'bob', 'upkeep');
    expect(zones(s, a, b, post, his)).toEqual(['battlefield', 'graveyard', 'battlefield', 'battlefield']);
    field(g, 'Magnetic Web');
    const [x, y, z] = [field(g, 'Bear'), field(g, 'Titan'), field(g, 'Bear')];
    plus(g, x, 1, 'magnet');
    plus(g, y, 1, 'magnet');
    refused(() => attacking(g, [x]));
    expect(attacking(structuredClone(g), [z]).combat!.attackers[z]).toBeDefined();
    expect(Object.keys(attacking(g, [x, y]).combat!.attackers).length).toBe(2);
  });

  it('Combadge, Beckoning Will-o’-Wisp, Dragon Hunter', () => {
    const g = game(['Combadge', "Beckoning Will-o'-Wisp", 'Dragon Hunter', BEAR, WALL, card('Drake', 'Creature — Dragon', '{0}', 'Flying', { power: '1', toughness: '1' }), card('Bird', 'Creature — Bird', '{0}', 'Flying', { power: '1', toughness: '1' })], { players: 3 });
    const [a, b, wall] = [field(g, 'Bear'), field(g, 'Bear'), field(g, 'Wall', 'bob')];
    wear(g, 'Combadge', a);
    const alone = attacking(structuredClone(g), [a]);
    expect(now(alone, a).rules.has('cant_be_blocked')).toBe(false);
    wear(g, 'Combadge', b);
    const s = attacking(structuredClone(g), [a]);
    expect(now(s, a).rules.has('cant_be_blocked')).toBe(true);
    void wall;
    field(g, "Beckoning Will-o'-Wisp");
    const t = settle(until(g, 'alice', 'main1'), { choose_option: ((p: { options: string[] }) => ({ kind: 'choose_option', choice: p.options.find((o) => /carol/i.test(o)) ?? p.options[0]! })) as never }, (x) => x.pending?.kind === 'declare_attackers');
    const u = act(t, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: a, target: carol }, { attacker: b, target: bob }] } } as never);
    expect([size(u, a), size(u, b)]).toEqual([[3, 2], [2, 2]]);
    const h = game(['Dragon Hunter', card('Drake', 'Creature — Dragon', '{0}', 'Flying', { power: '1', toughness: '1' }), card('Bird', 'Creature — Bird', '{0}', 'Flying', { power: '1', toughness: '1' })]);
    const [hunter, drake, bird] = [field(h, 'Dragon Hunter', 'bob'), field(h, 'Drake'), field(h, 'Bird')];
    expect(zone(until(block(h, [drake], [[hunter, drake]]), 'alice', 'main2'), drake)).toBe('graveyard');
    refused(() => block(h, [bird], [[hunter, bird]]));
  });

  it('Wall of Caltrops, Glyph of Delusion, Jabari’s Influence', () => {
    const g = game(['Wall of Caltrops', 'Glyph of Delusion', "Jabari's Influence", BEAR, WALL]);
    const [foe, one, two, bear] = [field(g, 'Bear'), field(g, 'Wall of Caltrops', 'bob'), field(g, 'Wall', 'bob'), field(g, 'Bear', 'bob')];
    const bands = (list: string[]) => has(block(structuredClone(g), [foe], list.map((x) => [x, foe])), one, 'banding');
    expect([bands([one]), bands([one, two]), bands([one, two, bear])]).toEqual([false, true, false]);
    const s = until(block(structuredClone(g), [foe], [[two, foe]]), 'alice', 'main2');
    s.objects[foe]!.tapped = true;
    const t = say(s, 'Glyph of Delusion', { targets: [[obj(two)], [obj(foe)]] }).g;
    expect(counters(t, foe, 'glyph')).toBe(2);
    const u = mine(t);
    expect([u.objects[foe]!.tapped, counters(u, foe, 'glyph')]).toEqual([true, 1]);
    const v = mine(mine(u));
    expect([v.objects[foe]!.tapped, counters(v, foe, 'glyph')]).toEqual([false, 0]);
    refused(() => say(structuredClone(t), 'Glyph of Delusion', { targets: [[obj(two)], [obj(bear)]] }));
    const r = seconds(until(raid(g, [bear]), 'bob', 'main2'), 'alice');
    expect(owner(r, bear)).toEqual(['bob']);
    const j = say(r, "Jabari's Influence", aim(bear)).g;
    expect([owner(j, bear), size(j, bear)]).toEqual([['alice'], [1, 2]]);
    refused(() => say(r, "Jabari's Influence", aim(two)));
  });
});

describe('counters and mana', () => {
  it('Bribe Taker, Dramatist’s Puppet, Price of Betrayal: kinds of counters', () => {
    const g = game(['Bribe Taker', "Dramatist's Puppet", 'Quarry Hauler', 'Price of Betrayal', BEAR, card('Vault', 'Artifact', '{0}', '')]);
    const [bear, vault] = [field(g, 'Bear'), field(g, 'Vault')];
    plus(g, bear, 2);
    plus(g, vault, 3, 'charge');
    plus(g, vault, 1, 'flying');
    const s = say(structuredClone(g), 'Bribe Taker', {}, { ...yes, ...option((p) => p.options.find((o) => /flying/.test(o)) ?? p.options[0]!) });
    expect([counters(s.g, s.id), counters(s.g, s.id, 'flying'), counters(s.g, s.id, 'charge')]).toEqual([2, 1, 0]);
    const t = say(structuredClone(g), "Dramatist's Puppet", {}, { ...to(obj(vault)), ...option((p) => p.options.find((o) => /remove/i.test(o) === /charge/.test(o)) ?? p.options[0]!) });
    expect([counters(t.g, vault, 'charge'), counters(t.g, vault, 'flying')]).toEqual([2, 2]);
    const u = say(structuredClone(g), 'Price of Betrayal', aim(vault), option((p) => p.options.find((o) => /charge|3/.test(o)) ?? p.options[0]!));
    expect(counters(u.g, vault, 'charge') + counters(u.g, vault, 'flying')).toBeLessThan(4);
    g.players.bob!.poison = 7;
    const v = say(structuredClone(g), 'Price of Betrayal', at_('bob'), option((p) => p.options.find((o) => /poison/.test(o)) ?? p.options[0]!)).g;
    expect(v.players.bob!.poison).toBe(2);
    let n = 0;
    const w = say(g, 'Price of Betrayal', at_('bob'), option((p) => (n++ < 2 ? 'poison' : p.options.find((o) => /no more/.test(o))!))).g;
    expect(w.players.bob!.poison).toBe(5);
  });

  it('Elemental Resonance: the mana of its cost', () => {
    const g = game(['Elemental Resonance', beast('Cat', 'Cat', '{2}{G}{W/U}')]);
    const cat = field(g, 'Cat');
    wear(g, 'Elemental Resonance', cat);
    const seen: GameState[] = [];
    const s = settle(until(g, 'bob', 'main1'), { ...calm, ...COLOR('U') }, (x) => (x.active === 'alice' && x.step === 'main1' && !x.stack.length && !x.pending ? (seen.push(x), true) : false));
    const pool = s.players.alice!.pool as Record<string, number>;
    expect([pool.C, pool.G, (pool.U ?? 0) + (pool.W ?? 0), spent(s)]).toEqual([2, 1, 1, 4]);
  });

  it('Magma Pummeler, Liege of the Hollows, The Crowd Goes Wild', () => {
    const g = game(['Magma Pummeler', 'Liege of the Hollows', 'The Crowd Goes Wild', BURN, BEAR]);
    const p = field(g, 'Magma Pummeler');
    plus(g, p, 3);
    const s = say(g, 'Burn', aim(p), to(bob)).g;
    expect([counters(s, p), s.objects[p]!.damage, life(s, 'bob')]).toEqual([1, 0, [18]]);
    const t = say(s, 'Burn', aim(p), to(bob)).g;
    expect([zone(t, p), life(t, 'bob')]).toEqual(['graveyard', [17]]);
    const liege = field(g, 'Liege of the Hollows');
    mana(g, 'alice', 3);
    mana(g, 'bob', 1);
    const u = dies(g, liege, { pay: ((q: { player: string }) => ({ kind: 'pay', pay: true, x: q.player === 'alice' ? 4 : 1 })) as never });
    expect([tokens(u, 'alice', 'Squirrel').length, tokens(u, 'bob', 'Squirrel').length]).toEqual([4, 1]);
    const [x, y] = [field(g, 'Bear'), field(g, 'Bear')];
    mana(g);
    const w = say(g, 'The Crowd Goes Wild', { x: 2, ...{ targets: [[obj(x), obj(y)]] } }).g;
    expect([counters(w, x), counters(w, y), has(w, x, 'trample'), has(w, p, 'trample')]).toEqual([1, 1, true, true]);
  });

  it('Merseine, Advancing the Spirit: what it costs', () => {
    const g = game(['Merseine', beast('Cat', 'Cat', '{1}{G}'), 'Advancing the Spirit']);
    const cat = field(g, 'Cat', 'bob');
    const net = wear(g, 'Merseine', cat);
    g.objects[net]!.counters.net = 3;
    mana(g);
    refused(() => useIts(g, net));
    const t = seconds(g);
    mana(t, 'bob', 1);
    const s = useIts(t, net, {}, {}, 'bob');
    expect([counters(s, net, 'net'), spent(s, 'bob')]).toEqual([2, 4]);
    const h = game([card('Spark', 'Creature — Hero', '{2}', 'Power-up — {7}: Put two +1/+1 counters on Spark.', { power: '1', toughness: '1' }), 'Advancing the Spirit']);
    const vivs = [1, 2].map(() => field(h, 'Spark'));
    field(h, 'Advancing the Spirit');
    refused(() => useIts(seconds(until(h, 'bob', 'main1'), 'alice'), vivs[0]!));
    const once = useIts(h, vivs[0]!);
    expect(counters(once, vivs[0]!)).toBe(2);
    refused(() => useIts(once, vivs[1]!));
    expect(counters(useIts(mine(once), vivs[1]!), vivs[1]!)).toBe(2);
  });

  it('Freyalise’s Winds, Telekinesis, Orcish Farmer, Sands of Time: untap steps', () => {
    const g = game(["Freyalise's Winds", 'Telekinesis', 'Orcish Farmer', 'Sands of Time', BEAR, HILL, card('Rock', 'Artifact', '{0}', '')]);
    const h = structuredClone(g);
    field(h, "Freyalise's Winds");
    const [bear, other] = [field(h, 'Bear'), field(h, 'Bear')];
    h.objects[bear]!.tapped = h.objects[other]!.tapped = true;
    plus(h, bear, 2, 'wind');
    const s = mine(h);
    expect([s.objects[bear]!.tapped, counters(s, bear, 'wind'), s.objects[other]!.tapped]).toEqual([true, 0, false]);
    expect(mine(s).objects[bear]!.tapped).toBe(false);
    const k = structuredClone(g);
    const his = field(k, 'Bear', 'bob');
    const t = say(k, 'Telekinesis', aim(his)).g;
    const tapped = (x: GameState) => x.objects[his]!.tapped;
    const one = later(t);
    const two = later(mine(one));
    const three = later(mine(two));
    expect([tapped(t), tapped(one), tapped(two), tapped(three)]).toEqual([true, true, true, false]);
    const f = structuredClone(g);
    const [farmer, hill] = [field(f, 'Orcish Farmer'), field(f, 'Hill', 'bob')];
    const u = useIts(f, farmer, aim(hill));
    expect(now(u, hill).subtypes.includes('Swamp')).toBe(true);
    expect(now(until(u, 'bob', 'upkeep'), hill).subtypes.includes('Swamp')).toBe(false);
    const sands = field(g, 'Sands of Time');
    const [a, b, c] = [field(g, 'Bear'), field(g, 'Rock'), field(g, 'Bear', 'bob')];
    g.objects[a]!.tapped = true;
    const v = upkeep(g);
    expect([a, b, sands].map((x) => v.objects[x]!.tapped)).toEqual([false, true, true]);
    void c;
  });
});

describe('out of phase', () => {
  it('Teferi, Timeless Voyager: until the end of your next turn', () => {
    const g = game(['Teferi, Timeless Voyager', BEAR]);
    const [tef, his] = [field(g, 'Teferi, Timeless Voyager'), field(g, 'Bear', 'bob')];
    g.objects[tef]!.counters.loyalty = 9;
    const s = activate(g, tef, /phases out/, at_('bob'));
    const there = (x: GameState) => !x.objects[his]!.phasedOut;
    const one = later(s);
    const two = later(mine(one));
    expect([there(s), there(one), there(mine(one)), there(two)]).toEqual([false, false, false, true]);
  });

  it('Disciple of Caelus Nin: five each, and none come back while it stays', () => {
    const g = game(['Disciple of Caelus Nin', BEAR, free('Slay2', 'Instant', 'Destroy target creature.')]);
    const his = Array.from({ length: 6 }, () => field(g, 'Bear', 'bob'));
    const mine_ = field(g, 'Bear');
    const s = say(g, 'Disciple of Caelus Nin', {}, picks((p) => (p.player === 'bob' ? p.candidates.filter((x) => his.includes(x)).slice(0, 5) : [mine_])));
    const out = (x: GameState) => his.filter((y) => x.objects[y]!.phasedOut).length;
    expect([out(s.g), zone(s.g, s.id), !!s.g.objects[mine_]!.phasedOut, !!s.g.objects[s.id]!.phasedOut]).toEqual([1, 'battlefield', false, false]);
    const t = later(s.g);
    expect(out(t)).toBe(1);
    expect(out(later(mine(dies(t, s.id))))).toBe(0);
  });

  it('The City on the Edge of Forever: held out by its token', () => {
    const g = game(['The City on the Edge of Forever', BEAR]);
    const bear = field(g, 'Bear', 'bob');
    const { g: s } = chapter(g, 'The City on the Edge of Forever', 1);
    const [token] = s.zones.battlefield.filter((x) => s.objects[x]!.token);
    const out = (x: GameState) => !!x.objects[bear]!.phasedOut;
    const t = later(s);
    expect([out(s), out(t), size(s, token!)]).toEqual([true, true, [0, 1]]);
    expect(out(later(mine(dies(t, token!))))).toBe(false);
  });

  it('Time and Tide: in and out at once', () => {
    const g = game(['Time and Tide', card('Efreet', 'Creature — Efreet', '{0}', 'Phasing', { power: '1', toughness: '1' }), BEAR, card('Blink', 'Instant', '{0}', 'Target creature phases out.')]);
    const [e, b] = [field(g, 'Efreet'), field(g, 'Bear', 'bob')];
    const s = say(say(g, 'Blink', aim(b)).g, 'Time and Tide').g;
    expect([!!s.objects[e]!.phasedOut, !!s.objects[b]!.phasedOut]).toEqual([true, false]);
  });
});

describe('instead', () => {
  it.each(['Harmonious Emergence', 'Crackling Emergence'])('%s: the land is spared, the Aura isn’t', (name) => {
    const g = game([name, free('Raze', 'Instant', 'Destroy target land.'), HILL]);
    const land = field(g, 'Hill');
    const aura = wear(g, name, land);
    expect(has(g, land, 'haste')).toBe(true);
    const s = say(g, 'Raze', aim(land)).g;
    expect([zone(s, land), zone(s, aura), has(s, land, 'indestructible')]).toEqual(['battlefield', 'graveyard', true]);
    expect(zone(say(s, 'Raze', aim(land)).g, land)).toBe('battlefield');
    expect(zone(say(mine(s), 'Raze', aim(land)).g, land)).toBe('graveyard');
  });

  it('Channel Harm, Soltari Guerrillas, Kill-Suit Cultist', () => {
    const g = game(['Channel Harm', 'Soltari Guerrillas', 'Kill-Suit Cultist', BEAR, TITAN, BURN, free('Sear', 'Instant', "Sear deals 1 damage to target creature. The damage can't be prevented.")]);
    const [his, tit] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob')];
    const s = say(structuredClone(g), 'Channel Harm', aim(tit)).g;
    const u = seconds(s);
    const v = say(u, 'Burn', at_('alice'), yes, 'hand', 'bob').g;
    expect([life(v, 'alice'), v.objects[tit]!.damage]).toEqual([[20], 2]);
    const sol = field(g, 'Soltari Guerrillas');
    const w = at2(useIts(structuredClone(g), sol, aim(his)), [sol]);
    expect([life(w, 'bob'), zone(w, his)]).toEqual([[20], 'graveyard']);
    const kill = field(g, 'Kill-Suit Cultist');
    mana(g);
    const x = useIts(g, kill, aim(tit));
    expect([zone(x, tit), zone(say(x, 'Burn', aim(tit)).g, tit)]).toEqual(['battlefield', 'graveyard']);
    // Instead of the damage, which isn't prevented.
    expect(zone(say(x, 'Sear', aim(tit)).g, tit)).toBe('graveyard');
  });

  it('Flaming Gambit, Ice Cave, Tariff: someone else’s choice', () => {
    const g = game(['Flaming Gambit', 'Ice Cave', 'Tariff', BEAR, TITAN, beast('Cat', 'Cat', '{1}{G}'), beast('Dog', 'Dog', '{3}'), NINE, card('Two', 'Sorcery', '{X}{G}', 'You gain X life.')]);
    const his = field(g, 'Titan', 'bob');
    const cast = (r: Kinds) => { const x = structuredClone(g); mana(x); return say(x, 'Flaming Gambit', { x: 3, ...at_('bob') }, r).g; };
    const [a, b] = [cast(picks(() => [])), cast(these(his))];
    expect([life(a, 'bob'), a.objects[his]!.damage, life(b, 'bob'), b.objects[his]!.damage]).toEqual([[17], 0, [20], 3]);
    field(g, 'Ice Cave');
    mana(g);
    const c = structuredClone(g);
    mana(c, 'bob', 1);
    expect(life(say(c, 'Two', { x: 2 }, pay(true)).g, 'alice')).toEqual([20]);
    expect(spent(say(c, 'Two', { x: 2 }, pay(true)).g, 'bob')).toBe(3);
    expect(life(say(c, 'Two', { x: 2 }, pay(false)).g, 'alice')).toEqual([22]);
    const h = game(['Tariff', beast('Cat', 'Cat', '{1}{G}'), beast('Dog', 'Dog', '{3}')]);
    const [cat, dog, hisDog] = [field(h, 'Cat'), field(h, 'Dog'), field(h, 'Dog', 'bob')];
    const d = say(structuredClone(h), 'Tariff', {}, pay(false)).g;
    expect(zones(d, cat, dog, hisDog)).toEqual(['battlefield', 'graveyard', 'graveyard']);
    mana(h, 'alice', 1);
    const e = say(h, 'Tariff', {}, { pay: ((p: { player: string }) => ({ kind: 'pay', pay: p.player === 'alice' })) as never }).g;
    expect(zones(e, cat, dog, hisDog)).toEqual(['battlefield', 'battlefield', 'graveyard']);
  });

  it('Pure Intentions: what an opponent makes you discard', () => {
    const g = game(['Pure Intentions', free('Rot', 'Instant', 'Target player discards two cards.'), ZIP]);
    const said = say(g, 'Pure Intentions').g;
    const s = seconds(said);
    const n = hand(s);
    const t = say(s, 'Rot', at_('alice'), bin, 'hand', 'bob').g;
    expect([hand(t) - n, t.zones.graveyard.alice!.length]).toEqual([0, 1]);
    const u = say(said, 'Rot', at_('alice'), bin).g;
    expect(hand(u) - hand(s)).toBeLessThan(0);
  });

  it('Acidic Dagger, Arcum’s Whistle', () => {
    const g = game(['Acidic Dagger', "Arcum's Whistle", BEAR, TITAN, WALL, beast('Dog', 'Dog', '{3}')]);
    const [dag, bear, tit, wall] = [field(g, 'Acidic Dagger'), field(g, 'Bear'), field(g, 'Titan', 'bob'), field(g, 'Wall', 'bob')];
    mana(g);
    const s = useIts(structuredClone(g), dag, aim(bear));
    const t = until(block(s, [bear], [[tit, bear]]), 'alice', 'main2');
    expect(zones(t, bear, tit, dag)).toEqual(['graveyard', 'graveyard', 'graveyard']);
    expect(zones(until(block(s, [bear], [[wall, bear]]), 'alice', 'main2'), bear, wall, dag)).toEqual(['battlefield', 'battlefield', 'battlefield']);
    const h = game(["Arcum's Whistle", beast('Dog', 'Dog', '{3}')]);
    const [whistle, dog] = [field(h, "Arcum's Whistle"), field(h, 'Dog', 'bob')];
    const his = seconds(until(h, 'bob', 'main1'), 'alice');
    mana(his);
    const u = useIts(his, whistle, aim(dog), pay(false));
    expect(now(u, dog).rules.has('attacks_each_combat')).toBe(true);
    mana(his, 'bob', 1);
    expect(now(useIts(his, whistle, aim(dog), pay(true)), dog).rules.has('attacks_each_combat')).toBe(false);
  });
});

describe('gone and back', () => {
  it('Livio: an aegis over them', () => {
    const g = game(['Livio, Oathsworn Sentinel', BEAR]);
    const [liv, his, mine_] = [field(g, 'Livio, Oathsworn Sentinel'), field(g, 'Bear', 'bob'), field(g, 'Bear')];
    mana(g);
    const s = activate(activate(g, liv, /Choose another/, aim(his), yes), liv, /Choose another/, aim(mine_), yes);
    expect([zones(s, his, mine_), counters(s, his, 'aegis')]).toEqual([['exile', 'exile'], 1]);
    const t = activate(s, liv, /Return all/);
    expect([zones(t, his, mine_), owner(t, his, mine_)]).toEqual([['battlefield', 'battlefield'], ['bob', 'alice']]);
    expect(zone(activate(g, liv, /Choose another/, aim(his), NO), his)).toBe('battlefield');
  });

  it('The Best of Both Worlds: the Borg goes home', () => {
    const g = game(['The Best of Both Worlds', BEAR]);
    const his = field(g, 'Bear', 'bob');
    const saga = field(g, 'The Best of Both Worlds');
    g.objects[saga]!.counters.lore = 0;
    const s = mine(g, onto(his));
    expect([owner(s, his), now(s, his).subtypes.includes('Borg')]).toEqual([['alice'], true]);
    const t = mine(mine(s));
    expect([zone(t, his), owner(t, his), now(t, his).subtypes.includes('Borg'), zone(t, saga)]).toEqual(['battlefield', ['bob'], false, 'graveyard']);
  });

  it('Remove Enchantments: yours, and those on yours', () => {
    const PAINT = free('Paint', 'Enchantment — Aura', 'Enchant creature\nEnchanted creature gets +0/+1.');
    const g = game(['Remove Enchantments', PAINT, free('Sign', 'Enchantment', ''), BEAR]);
    const [bear, foe] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    const [sign, hisSign] = [field(g, 'Sign'), field(g, 'Sign', 'bob')];
    const [on, curse, other] = [wear(g, 'Paint', bear), wear(g, 'Paint', bear, 'bob'), wear(g, 'Paint', foe)];
    const s = say(g, 'Remove Enchantments').g;
    expect(zones(s, sign, hisSign, on, curse, other)).toEqual(['hand', 'battlefield', 'hand', 'graveyard', 'hand']);
  });

  it('Those Old Scientists: into their own libraries', () => {
    const g = game(['Those Old Scientists', ZIP, BEAR]);
    const [a, b] = [yard(g, 'Zip'), yard(g, 'Bear', 'bob')];
    const s = chapter(g, 'Those Old Scientists', 3, { trigger_targets: { kind: 'trigger_targets', targets: [[obj(a), obj(b)]] } as never }).g;
    expect([zones(s, a, b), deck(s).includes(a), deck(s, 'bob').includes(b)]).toEqual([['library', 'library'], true, true]);
  });
});

describe('sacrifices and exchanges', () => {
  it('Catch: one of each, a thing only once', () => {
    const g = game(['Catch // Release', card('Golem', 'Artifact Creature — Golem', '{0}', '', { power: '1', toughness: '1' }), BEAR, HILL]);
    const [golem, bear, land, his] = [field(g, 'Golem'), field(g, 'Bear'), field(g, 'Hill'), field(g, 'Golem', 'bob')];
    mana(g);
    const s = say(g, 'Catch // Release', { face: 1 }, first).g;
    expect(zones(s, golem, bear, land, his)).toEqual(['graveyard', 'graveyard', 'graveyard', 'graveyard']);
  });

  it('Sword of the Ages: with any number of creatures', () => {
    const g = game(['Sword of the Ages', BEAR, TITAN]);
    const [sw, a, b] = [field(g, 'Sword of the Ages'), field(g, 'Bear'), field(g, 'Titan')];
    const s = useIts(g, sw, { ...at_('bob'), x: 2, costs: { sacrifice: [a, b] } });
    expect([life(s, 'bob'), zones(s, sw, a, b)]).toEqual([[11], ['exile', 'exile', 'exile']]);
  });

  it('Gauntlets of Chaos: a shared type, and their Auras go', () => {
    const PAINT = free('Paint', 'Enchantment — Aura', 'Enchant creature\nEnchanted creature gets +0/+1.');
    const g = game(['Gauntlets of Chaos', PAINT, BEAR, TITAN, HILL]);
    const [gau, bear, tit, land] = [field(g, 'Gauntlets of Chaos'), field(g, 'Bear'), field(g, 'Titan', 'bob'), field(g, 'Hill', 'bob')];
    const aura = wear(g, 'Paint', tit, 'bob');
    mana(g);
    refused(() => useIts(g, gau, aim(bear, land)));
    const s = useIts(g, gau, aim(bear, tit));
    expect([owner(s, bear, tit), zone(s, aura)]).toEqual([['bob', 'alice'], 'graveyard']);
  });

  it('Agency Coroner: a suspect is worth two', () => {
    const g = game(['Agency Coroner', BEAR, free('Accuse', 'Instant', 'Suspect target creature.')]);
    const [cor, a, b] = [field(g, 'Agency Coroner'), field(g, 'Bear'), field(g, 'Bear')];
    mana(g);
    const s = say(g, 'Accuse', aim(a)).g;
    const n = hand(s);
    expect([a, b].map((x) => hand(useIts(s, cor, { costs: { sacrifice: [x] } })) - n)).toEqual([2, 1]);
  });

  it('Guardian Beast: no new Auras, and nobody takes them', () => {
    const PAINT = free('Paint', 'Enchantment — Aura', 'Enchant artifact\nEnchanted artifact has flying.');
    const g = game(['Guardian Beast', PAINT, card('Rock', 'Artifact', '{0}', ''), free('Steal', 'Sorcery', 'Gain control of target artifact.')]);
    const [beast_, rock] = [field(g, 'Guardian Beast', 'bob'), field(g, 'Rock', 'bob')];
    const old = wear(g, 'Paint', rock);
    expect([has(g, rock, 'indestructible'), zone(settle(g), old)]).toEqual([true, 'battlefield']);
    const more = say(g, 'Paint', aim(rock));
    expect([zone(more.g, more.id), zone(more.g, old)]).toEqual(['graveyard', 'battlefield']);
    expect(owner(say(g, 'Steal', aim(rock)).g, rock)).toEqual(['bob']);
    const t = structuredClone(g);
    t.objects[beast_]!.tapped = true;
    expect(owner(say(t, 'Steal', aim(rock)).g, rock)).toEqual(['alice']);
  });

  it('Infernal Denizen: two Swamps, or he takes one of yours', () => {
    const g = game(['Infernal Denizen', BEAR, free('Bog', 'Land — Swamp', '')]);
    const [den, bear] = [field(g, 'Infernal Denizen'), field(g, 'Bear')];
    const s = upkeep(g, these(bear));
    expect([s.objects[den]!.tapped, owner(s, bear)]).toEqual([true, ['bob']]);
    expect(owner(dies(s, den), bear)).toEqual(['alice']);
    const [x, y] = [field(g, 'Bog'), field(g, 'Bog')];
    const t = upkeep(g, firsts);
    expect([zones(t, x, y), owner(t, bear), t.objects[den]!.tapped]).toEqual([['graveyard', 'graveyard'], ['alice'], false]);
  });
});

describe('and the rest', () => {
  it('Lullmage’s Domination, Phyrexian Purge: what they are aimed at', () => {
    const g = game(["Lullmage's Domination", 'Phyrexian Purge', BEAR, ZIP]);
    const [a, b] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    const cost = () => { const x = structuredClone(g); mana(x); const s = say(x, "Lullmage's Domination", { x: 0, ...aim(a) }).g; return [spent(x) - spent(s), owner(s, a)]; };
    expect(cost()).toEqual([3, ['alice']]);
    for (let i = 0; i < 8; i++) yard(g, 'Zip', 'bob');
    const h = structuredClone(g);
    mana(h);
    const s = say(h, 'Phyrexian Purge', { targets: [[obj(a), obj(b)]] }).g;
    expect([zones(s, a, b), life(s, 'alice')]).toEqual([['graveyard', 'graveyard'], [14]]);
    h.players.alice!.life = 5;
    refused(() => say(h, 'Phyrexian Purge', { targets: [[obj(a), obj(b)]] }));
  });

  it('Keen-Eared Sentry: one venture a turn', () => {
    const g = game(['Keen-Eared Sentry', free('Delve', 'Instant', 'Venture into the dungeon.'), card('Cave', 'Dungeon', '', 'One — You gain 1 life. (Leads to: Two)\nTwo — You gain 1 life. (Leads to: Three)\nThree — You gain 1 life.')]);
    field(g, 'Keen-Eared Sentry', 'bob');
    const s = say(say(g, 'Delve').g, 'Delve').g;
    const room = (x: GameState) => x.players.alice!.dungeon?.room;
    const one = say(g, 'Delve').g;
    expect([room(one), room(s)]).toEqual(['One', 'One']);
    const t = say(mine(s), 'Delve').g;
    expect(room(t)).toBe('Two');
  });

  it('Serene Sleuth: no longer goaded', () => {
    const g = game(['Serene Sleuth', BEAR]);
    field(g, 'Serene Sleuth');
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear')];
    g.objects[a]!.goadedBy = ['bob'];
    g.objects[b]!.goadedBy = ['bob'];
    const s = settle(g, {}, (x) => x.pending?.kind === 'declare_attackers');
    expect([tokens(s, 'alice', 'Clue').length, s.objects[a]!.goadedBy?.length ?? 0]).toEqual([2, 0]);
  });

  it('Ravenous Gigantotherium: it eats, and they bite back', () => {
    const g = game(['Ravenous Gigantotherium', BEAR, WALL]);
    const [a, b, food] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Wall')];
    mana(g);
    const s = say(g, 'Ravenous Gigantotherium', {}, { ...enters_({ sacrifice: [food] }), trigger_targets: { kind: 'trigger_targets', targets: [[obj(a), obj(b)]], divide: [2, 4] } as never});
    expect([size(s.g, s.id), zones(s.g, a, b), s.g.objects[s.id]!.damage]).toEqual([[6, 6], ['graveyard', 'graveyard'], 4]);
  });

  it('Chaos Moon, Chaos Lord: odd and even', () => {
    const g = game(['Chaos Moon', 'Chaos Lord', HILLS, card('Imp', 'Creature — Imp', '{R}', '', { power: '2', toughness: '2' })]);
    field(g, 'Chaos Moon');
    const [imp, hill] = [field(g, 'Imp'), field(g, 'Hills')];
    const red = (x: GameState) => { const s = until(until(x, 'bob', 'upkeep'), 'bob', 'draw'); const u = act(seconds(s, 'alice'), { ...legalActions(seconds(s, 'alice'), 'alice').find((a) => a.type === 'activate_mana' && a.object === hill)! } as never); return [size(s, imp)[0], u.players.alice!.pool.R ?? 0, u.players.alice!.pool.C ?? 0]; };
    expect(red(g)).toEqual([3, 2, 0]);
    field(g, 'Imp');
    expect(red(g)).toEqual([1, 0, 1]);
    const h = game(['Chaos Lord', HILL]);
    const lord = field(h, 'Chaos Lord');
    expect(owner(upkeep(h, to(bob)), lord)).toEqual(['alice']);
    field(h, 'Hill');
    const s = upkeep(h, to(bob));
    expect(owner(s, lord)).toEqual(['bob']);
    expect(now(s, lord).rules.has('attacks_as_haste')).toBe(true);
  });

  it('Glava: X is five', () => {
    const g = game(['Glava, Five-Advents Mage', card('Hydra', 'Creature — Hydra', '{X}{G}', 'This creature enters with X +1/+1 counters on it.', { power: '0', toughness: '1' })]);
    field(g, 'Glava, Five-Advents Mage');
    mana(g);
    const s = say(g, 'Hydra', { x: 1 }, yes);
    expect(counters(s.g, s.id)).toBe(5);
    const t = say(s.g, 'Hydra', { x: 1 }, yes);
    expect(counters(t.g, t.id)).toBe(1);
  });

  it('Goblin Artisans: not one another has turned to', () => {
    const g = game(['Goblin Artisans', card('Rock', 'Artifact', '{0}', '')]);
    const [one, two] = [field(g, 'Goblin Artisans'), field(g, 'Goblin Artisans')];
    const rock = give(g, 'alice', 'Rock', 'hand');
    const cast = act(g, { type: 'cast', player: 'alice', object: rock } as never);
    const at = { targets: [[obj(rock)]] };
    const go = (x: GameState, id: string) => act(x, { ...uses(x, id)[0]!, ...at } as never);
    const s = go(cast, one);
    refused(() => go(s, two));
    expect(zone(rolled(s, (x) => settle(x), (x) => zone(x, rock) === 'graveyard'), rock)).toBe('graveyard');
    expect(zone(rolled(s, (x) => settle(x), (x) => zone(x, rock) === 'battlefield'), rock)).toBe('battlefield');
  });

  it('Menacing Ogre, Imperial Mask', () => {
    const g = game(['Menacing Ogre', 'Imperial Mask']);
    const s = say(g, 'Menacing Ogre', {}, option((p) => (p.options.includes('3') && (p as unknown as { player: string }).player === 'alice' ? '3' : p.options.includes('1') ? '1' : p.options[0]!)));
    expect([life(s.g, 'alice', 'bob'), counters(s.g, s.id)]).toEqual([[17, 20], 2]);
    const t = say(g, 'Imperial Mask').g;
    expect(t.zones.battlefield.filter((x) => t.objects[x]!.token).length).toBe(0);
  });
});
