import { describe, expect, it } from 'vitest';
import { legalActions, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give } from './helpers.js';
import { CARD, lands, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at as at_, card, chapter, counters, dies, firsts, game, has, obj, option, owner, refused, say as say_, zones } from './saying.js';
import { attacking, beast, blocking, bob, casts, ending, every, first, free, later, mine, now, onto, pass, picks, plus, these, upkeep, useIts, uses, yard } from './turns.js';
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

/** The most played cards that were still by hand, third round: grammar/slate.ts. */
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

describe('slate: from hands and libraries that are not yours', () => {
  it('Sen Triplets: their hand for a turn', () => {
    const g = three(['Sen Triplets', ZIP, HILL, card('Two', 'Creature — Elf', '{2}', '', { power: '1', toughness: '1' })]);
    ['bob', 'carol'].forEach((p) => emptied(g, p));
    const id = field(g, 'Sen Triplets');
    const rock = field(g, 'Hill', 'bob');
    const [two, hill, zip, zip2] = [give(g, 'bob', 'Two', 'hand'), give(g, 'bob', 'Hill', 'hand'), give(g, 'bob', 'Zip', 'hand'), give(g, 'carol', 'Zip', 'hand')];
    const s = mine(g, to(bob));
    expect([id, rock].map((x) => zone(s, x))).toEqual(['battlefield', 'battlefield']);
    const [b, c] = [seconds(s), seconds(s, 'carol')];
    expect([casts(b, zip, 'bob').length, casts(c, zip2, 'carol').length]).toEqual([0, 1]);
    expect(casts(s, zip2)).toEqual([]);
    drain(s);
    expect([casts(s, two).length, casts(s, hill).length, casts(s, zip).length]).toEqual([0, 1, 1]);
    const t = settle(act(s, casts(s, hill)[0]!));
    expect([zone(t, hill), ...owner(t, hill), t.objects[hill]!.owner]).toEqual(['battlefield', 'alice', 'bob']);
    mana(t);
    const u = settle(act(t, casts(t, two)[0]!));
    expect([...owner(u, two), size(u, two)]).toEqual(['alice', [1, 1]]);
    // CR 608.2n: the spell goes to its owner's graveyard.
    expect(settle(act(t, casts(t, zip)[0]!)).zones.graveyard.bob).toContain(zip);
    const over = until(u, 'bob', 'upkeep');
    expect(casts(over, zip, 'bob').length).toBe(1);
  });

  it('Xanathar, Guild Kingpin: the top of their library', () => {
    const g = game(['Xanathar, Guild Kingpin', ZIP, HILL, card('Red', 'Creature — Elf', '{R}{R}', '', { power: '1', toughness: '1' })]);
    emptied(g, 'bob');
    field(g, 'Xanathar, Guild Kingpin');
    // (He draws the first of them.)
    const [, red, hill] = onTop(g, 'bob', 'Zip', 'Red', 'Hill');
    const mine_ = give(g, 'bob', 'Zip', 'hand');
    const s = mine(g, to(bob));
    expect(casts(seconds(s), mine_, 'bob')).toEqual([]);
    expect([casts(s, mine_).length, casts(s, hill!).length]).toEqual([0, 0]);
    drain(s);
    // Mana of any color.
    s.players.alice!.pool.U = 2;
    const t = settle(act(s, casts(s, red!)[0]!));
    expect(owner(t, red!)).toEqual(['alice']);
    const u = settle(act(t, casts(t, hill!)[0]!));
    expect([...owner(u, hill!), deck(u, 'bob').includes(hill!)]).toEqual(['alice', false]);
  });

  it('Sphinx Ambassador: they name a card', () => {
    const g = game(['Sphinx Ambassador', BEAR, TITAN, ZIP]);
    const id = field(g, 'Sphinx Ambassador');
    const [titan, zip] = onTop(g, 'bob', 'Titan', 'Zip');
    const asked: string[] = [];
    const name = (what: string): Kinds => ({ choose_option: ((p: Asked) => { asked.push(p.player); return { kind: 'choose_option', choice: what }; }) as never });
    const s = at2(g, [id], { ...yes, ...find(titan!), ...name('Bear') });
    expect([zone(s, titan!), ...owner(s, titan!), asked]).toEqual(['battlefield', 'alice', ['bob']]);
    // They guessed it, and it stays where it was.
    expect(zone(at2(g, [id], { ...yes, ...find(titan!), ...name('Titan') }), titan!)).toBe('library');
    expect(zone(at2(g, [id], { ...yes, ...find(zip!), ...name('Bear') }), zip!)).toBe('library');
    expect(zone(at2(g, [id], { ...NO, ...find(titan!), ...name('Bear') }), titan!)).toBe('library');
  });
});

describe('slate: for a while', () => {
  it('Trench Behemoth: it attacks in its next combat', () => {
    const g = game(['Trench Behemoth', HILL, BEAR]);
    field(g, 'Trench Behemoth');
    const [bear, other] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    const hill = give(g, 'alice', 'Hill', 'hand');
    const s = settle(act(g, { type: 'play_land', player: 'alice', object: hill } as never), onto(bear));
    const f = facing(s);
    refused(() => attacks(f, []));
    refused(() => attacks(f, [[other, alice]]));
    const t = settle(attacks(f, [[bear, alice]]), calm, (x) => x.step === 'main2');
    // Only that combat.
    const again_ = facing(mine(t));
    expect(attacks(again_, []).pending?.kind).not.toBe('declare_attackers');
  });

  it("Brazen Cannonade: until the end of the next turn's combat", () => {
    const g = game(['Brazen Cannonade', BEAR, ZIP]);
    field(g, 'Brazen Cannonade');
    const bear = field(g, 'Bear');
    const [zip] = onTop(g, 'alice', 'Zip');
    // Nobody attacked.
    expect(zone(until(g, 'alice', 'end'), zip!)).toBe('library');
    const s = until(attacking(g, [bear]), 'alice', 'main2');
    const e = s.stack.length ? settle(s) : s;
    expect([zone(e, zip!), casts(e, zip!).length]).toEqual(['exile', 1]);
    const next = until(mine(e), 'alice', 'beginning_of_combat');
    expect(casts(next, zip!).length).toBe(1);
    expect(casts(until(next, 'alice', 'main2'), zip!)).toEqual([]);
  });

  it('Niko, Light of Hope: Shards become it for a turn', () => {
    const g = game(['Niko, Light of Hope', TITAN]);
    const { g: s, id } = say(g, 'Niko, Light of Hope');
    const shards = tokens(s, 'alice', 'Shard');
    expect(shards.length).toBe(2);
    const titan = field(s, 'Titan');
    const n = mine(s);
    mana(n);
    const t = useIts(n, id, aim(titan));
    expect([zone(t, titan), ...shards.map((x) => size(t, x)[0])]).toEqual(['exile', 7, 7]);
    const e = until(t, 'alice', 'cleanup');
    const u = zone(e, titan) === 'exile' ? later(t) : e;
    expect([zone(u, titan), ...shards.map((x) => now(u, x).types.includes('Creature'))]).toEqual(['battlefield', false, false]);
  });

  it('Capricopian: only the player it attacks', () => {
    const g = three(['Capricopian']);
    const { g: s, id } = say(g, 'Capricopian', { x: 3 });
    const n = mine(s);
    const t = attacking(n, [id]);
    ['alice', 'bob', 'carol'].forEach((p) => mana(t, p));
    expect(uses(t, id)).toEqual([]);
    const b = seconds(t);
    expect([uses(b, id, 'bob').length, uses(seconds(t, 'carol'), id, 'carol').length]).toEqual([1, 0]);
    const u = useIts(b, id, {}, { ...yes, ...pick(/carol/i) }, 'bob');
    expect([counters(u, id), u.combat!.attackers[id]!.target]).toEqual([4, carol]);
    const c = u.priority === 'carol' ? u : seconds(u, 'carol');
    expect([uses(c, id, 'carol').length, uses(c, id, 'bob').length]).toEqual([1, 0]);
  });
});

describe('slate: their own words', () => {
  it('The Temporal Anchor: what was put on the bottom', () => {
    const g = game(['The Temporal Anchor', ZIP, BEAR]);
    field(g, 'The Temporal Anchor');
    const [zip, bear] = onTop(g, 'alice', 'Zip', 'Bear');
    const down = (n: number): Kinds => ({ scry: ((p: { objects: string[] }) => ({ kind: 'scry', top: p.objects.slice(n), bottom: p.objects.slice(0, n) })) as never });
    const s = until(later(g), 'alice', 'draw', down(1));
    // (And then a card is drawn.)
    expect(zones(s, zip!, bear!)).toEqual(['exile', 'hand']);
    const m = until(s, 'alice', 'main1');
    expect(casts(m, zip!).length).toBe(1);
    const t = until(later(g), 'alice', 'draw', down(0));
    expect(zones(t, zip!, bear!)).toEqual(['hand', 'library']);
    expect(zones(until(later(g), 'alice', 'draw', down(2)), zip!, bear!)).toEqual(['exile', 'exile']);
  });

  it('Master of the Wild Hunt: Wolves, and what they fight', () => {
    const g = game(['Master of the Wild Hunt', beast('Wolf', 'Wolf'), TITAN]);
    const id = field(g, 'Master of the Wild Hunt');
    const [a, b, tired] = [field(g, 'Wolf'), field(g, 'Wolf'), field(g, 'Wolf')];
    g.objects[tired!]!.tapped = true;
    const titan = field(g, 'Titan', 'bob');
    let asked = '';
    const share: Kinds = { choose_option: ((p: Asked & { options: string[] }) => { asked = p.player; expect(p.options.length).toBe(8); return { kind: 'choose_option', choice: '7' }; }) as never };
    const s = useIts(g, id, aim(titan), share);
    expect([asked, s.objects[titan]!.damage, ...zones(s, a, b, tired!)]).toEqual(['bob', 4, 'graveyard', 'battlefield', 'battlefield']);
    expect([s.objects[b]!.tapped, s.objects[b]!.damage]).toEqual([true, 0]);
  });

  it('Chiss-Goria, Forge Tyrant: one artifact, with affinity', () => {
    const ROCK = card('Rock', 'Artifact', '{3}');
    const g = game(['Chiss-Goria, Forge Tyrant', ROCK, ZIP]);
    const id = field(g, 'Chiss-Goria, Forge Tyrant');
    field(g, 'Rock');
    const [r1, r2, zip] = onTop(g, 'alice', 'Rock', 'Rock', 'Zip');
    const s = until(attacking(g, [id]), 'alice', 'main2');
    expect(zones(s, r1!, r2!, zip!)).toEqual(['exile', 'exile', 'exile']);
    expect(casts(s, zip!)).toEqual([]);
    drain(s);
    s.players.alice!.pool.C = 1;
    expect(casts(s, r1!)).toEqual([]);
    s.players.alice!.pool.C = 2;
    const t = settle(act(s, casts(s, r1!)[0]!));
    expect([zone(t, r1!), spent(t)]).toEqual(['battlefield', 0]);
    mana(t);
    expect(casts(t, r2!)).toEqual([]);
  });

  it("Volo, Itinerant Scholar: the journal's types", () => {
    const g = game(['Volo, Itinerant Scholar', card('Both', 'Creature — Elf Druid', '{0}', '', { power: '1', toughness: '1' }), beast('Elf', 'Elf')]);
    const { g: s, id } = say(g, 'Volo, Itinerant Scholar');
    const [book] = tokens(s, 'alice', "Volo's Journal");
    expect([has(s, book!, 'hexproof'), now(s, book!).supertypes]).toEqual([true, ['Legendary']]);
    const one = say(s, 'Both', {}, pick(/Elf/)).g;
    const two = say(one, 'Elf').g;
    const three_ = say(two, 'Both').g;
    const draws = (x: GameState) => { const m = mine(x); mana(m); const n = hand(m); return hand(useIts(m, id, aim(book!))) - n; };
    expect([draws(s), draws(one), draws(two), draws(three_)]).toEqual([0, 1, 1, 2]);
  });

  it('Doomsday Confluence: a mode for each X', () => {
    const g = game(['Doomsday Confluence', BEAR]);
    const bear = field(g, 'Bear', 'bob');
    const id = give(g, 'alice', 'Doomsday Confluence', 'hand');
    mana(g);
    const go = (x: number, modes: number[]) => settle(act(g, { type: 'cast', player: 'alice', object: id, x, modes } as never), { ...bin, ...firsts });
    const s = go(3, [1, 1, 0]);
    expect([tokens(s, 'alice', 'Dalek Token').length, zone(s, bear)]).toEqual([2, 'graveyard']);
    const n = hand(g, 'bob');
    expect(hand(go(2, [2, 2]), 'bob')).toBe(n - 2);
    refused(() => go(3, [1, 1]));
    refused(() => go(1, [1, 1]));
    // CR 107.3c: with X of 0, no mode at all.
    expect(tokens(go(0, []), 'alice', 'Dalek Token')).toEqual([]);
  });

  it('Deification: one loyalty counter stays', () => {
    const JACE = card('Jace One', 'Legendary Planeswalker — Jace', '{0}', '+1: You gain 1 life.', { loyalty: '4' });
    const g = game(['Deification', JACE, BEAR, card('Bolt', 'Instant', '{0}', 'Bolt deals 5 damage to any target.')]);
    const { g: s } = say(g, 'Deification', {}, enters_({ choice: 'Jace' }));
    const jace = field(s, 'Jace One');
    plus(s, jace, 4, 'loyalty');
    const gone = say(s, 'Bolt', aim(jace)).g;
    expect(zone(gone, jace)).toBe('graveyard');
    field(s, 'Bear');
    const t = say(s, 'Bolt', aim(jace)).g;
    expect([zone(t, jace), counters(t, jace, 'loyalty')]).toEqual(['battlefield', 1]);
    expect(counters(say(t, 'Bolt', aim(jace)).g, jace, 'loyalty')).toBe(1);
  });

  it('Tyvar the Bellicose: as many counters as mana', () => {
    const g = game(['Tyvar the Bellicose', card('Sol', 'Creature — Elf Druid', '{0}', '{T}: Add {G}{G}.', { power: '1', toughness: '1' }), card('Untap', 'Instant', '{0}', 'Untap target creature.')]);
    field(g, 'Tyvar the Bellicose');
    const sol = field(g, 'Sol');
    const tap = (x: GameState) => settle(act(x, { type: 'activate_mana', player: 'alice', object: sol, ability: 0 } as never));
    const s = tap(g);
    expect([counters(s, sol), s.players.alice!.pool.G]).toEqual([2, 2]);
    // Only once each turn.
    expect(counters(tap(say(s, 'Untap', aim(sol)).g), sol)).toBe(2);
  });

  it('Heirloom Epic: creatures pay for it', () => {
    const g = game(['Heirloom Epic', BEAR, ZIP]);
    const id = field(g, 'Heirloom Epic');
    const l = [1, 2, 3].map(() => field(g, 'Bear'));
    (g.objects[l[0]!]! as { sick?: boolean }).sick = true;
    drain(g);
    expect(uses(g, id)).toEqual([]);
    g.players.alice!.pool.C = 1;
    const n = hand(g);
    const s = settle(act(g, { ...uses(g, id)[0]!, costs: { waterbend: l } } as never));
    expect([hand(s) - n, spent(s), ...l.map((x) => s.objects[x]!.tapped)]).toEqual([1, 0, true, true, true]);
    // Only as a sorcery.
    const b = later(g);
    mana(b);
    expect(uses(seconds(b, 'alice'), id)).toEqual([]);
  });
});


describe('found by random games', () => {
  it('Sivitri, Dragon Master: mana never pays for {P} of no color', () => {
    const g = game(['Sivitri, Dragon Master', BEAR]);
    const id = field(g, 'Sivitri, Dragon Master');
    plus(g, id, 4, 'loyalty');
    const bear = field(g, 'Bear', 'bob');
    lands(g, 'bob', 3);
    const s = facing(useIts(g, id));
    mana(s, 'bob');
    const n = life(s, 'bob')[0]!;
    const q = attacks(s, [[bear, alice]]);
    expect([life(q, 'bob')[0], q.objects[bear]!.tapped, spent(q, 'bob')]).toEqual([n - 2, true, spent(s, 'bob')]);
  });

  it('Burning-Rune Demon: the question says two or none', () => {
    const g = game(['Burning-Rune Demon', ZIP]);
    const asked: { count: number; exactly?: true; mustFind?: true }[] = [];
    say(g, 'Burning-Rune Demon', {}, { ...yes, search: ((p: { count: number; exactly?: true }) => { asked.push(p); return { kind: 'search', objects: [] }; }) as never });
    expect(asked.map((p) => [p.count, p.exactly])).toEqual([[2, true]]);
  });
});
