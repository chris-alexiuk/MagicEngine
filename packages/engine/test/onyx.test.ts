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

/** The most played cards that were still by hand, fifth round: grammar/onyx.ts. */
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

describe('onyx: copies', () => {
  it('Radiant Performer: one for each other', () => {
    const g = three(['Radiant Performer', BURN, BEAR, card('Haste', 'Enchantment', '{0}', 'You may cast spells as though they had flash.')]);
    field(g, 'Haste');
    const bear = field(g, 'Bear', 'bob');
    const burn = give(g, 'alice', 'Burn', 'hand');
    mana(g);
    const one = act(g, { type: 'cast', player: 'alice', object: burn, ...at_('bob') } as never);
    const id = give(one, 'alice', 'Radiant Performer', 'hand');
    const t = settle(act(one, { type: 'cast', player: 'alice', object: id, autoTap: true } as never), onto(burn));
    // Alice, Carol, the Performer and the Bear are hit once each, and Bob by the spell itself.
    expect([life(t, 'alice', 'bob', 'carol'), zone(t, bear), zone(t, id)]).toEqual([[18, 18, 18], 'graveyard', 'graveyard']);
  });

  it('Agrus Kos, Eternal Soldier: the others too', () => {
    const g = game(['Agrus Kos, Eternal Soldier', BEAR, card('Bell', 'Artifact', '{0}', '{0}: Put a +1/+1 counter on target creature.'), GROW]);
    const id = field(g, 'Agrus Kos, Eternal Soldier');
    const [bear, bell, his] = [field(g, 'Bear'), field(g, 'Bell'), field(g, 'Bear', 'bob')];
    mana(g);
    const s = useIts(g, bell, aim(id), { ...yes, ...pay(true) });
    expect([counters(s, id), counters(s, bear), counters(s, his)]).toEqual([1, 1, 0]);
    // A spell isn't an ability; and another's target is nothing to him.
    expect(counters(say(g, 'Grow', aim(id), pay(true)).g, bear)).toBe(0);
    expect(counters(useIts(g, bell, aim(bear), pay(true)), id)).toBe(0);
  });

  it('Verrak, Warped Sengir: as much life again', () => {
    const g = game(['Verrak, Warped Sengir', card('Vat', 'Artifact', '{0}', 'Pay 2 life: Put a +1/+1 counter on target creature.'), card('Bell', 'Artifact', '{0}', '{0}: Put a +1/+1 counter on target creature.')]);
    const id = field(g, 'Verrak, Warped Sengir');
    const [vat, bell] = [field(g, 'Vat'), field(g, 'Bell')];
    const s = useIts(g, vat, aim(id), { ...pay(true), ...KEEP });
    expect([life(s, 'alice'), counters(s, id)]).toEqual([[16], 2]);
    expect(life(useIts(g, vat, aim(id), pay(false)), 'alice')).toEqual([18]);
    expect(counters(useIts(g, bell, aim(id), pay(true)), id)).toBe(1);
  });

  it('Ashnod the Uncaring: what was sacrificed for', () => {
    const g = game(['Ashnod the Uncaring', BEAR, card('Altar', 'Artifact', '{0}', 'Sacrifice a creature: You gain 3 life.'), card('Egg', 'Creature — Egg', '{0}', 'Sacrifice this creature: You gain 5 life.', { power: '0', toughness: '1' }), card('Shrine', 'Enchantment', '{0}', 'Sacrifice a creature: You gain 7 life.')]);
    field(g, 'Ashnod the Uncaring');
    const [bear, altar, egg, shrine] = [field(g, 'Bear'), field(g, 'Altar'), field(g, 'Egg'), field(g, 'Shrine')];
    const by = { costs: { sacrifice: [bear] } };
    expect(life(useIts(g, altar, by, yes), 'alice')).toEqual([26]);
    expect(life(useIts(g, altar, by, NO), 'alice')).toEqual([23]);
    expect(life(useIts(g, egg, {}, yes), 'alice')).toEqual([30]);
    expect(life(useIts(g, shrine, by, yes), 'alice')).toEqual([27]);
  });

  it('Vesuvan Doppelganger: another each upkeep, and blue', () => {
    const g = game(['Vesuvan Doppelganger', card('Ruby', 'Creature — Giant', '{R}', '', { power: '7', toughness: '7', colors: ['R'] } as never), BEAR]);
    const [ruby, bear] = [field(g, 'Ruby'), field(g, 'Bear')];
    const { g: s, id } = say(g, 'Vesuvan Doppelganger', {}, { as_enters: { kind: 'as_enters', copy: ruby } as never });
    expect([size(s, id), now(s, id).colors, now(s, ruby).colors]).toEqual([[7, 7], ['U'], ['R']]);
    const t = mine(s, { ...yes, ...onto(bear) });
    expect([size(t, id), now(t, id).colors]).toEqual([[2, 2], ['U']]);
    const u = mine(t, { ...yes, ...onto(ruby) });
    expect(size(u, id)).toEqual([7, 7]);
    expect(size(mine(u, { ...NO, ...onto(bear) }), id)).toEqual([7, 7]);
  });

  it('March from Velis Vel: every one of a type', () => {
    const DESERT = free('Dune', 'Land — Desert', '');
    const g = game(['March from Velis Vel', DESERT, HILL, TITAN]);
    const [a, b, c, his] = [field(g, 'Dune'), field(g, 'Dune'), field(g, 'Hill'), field(g, 'Dune', 'bob')];
    const titan = field(g, 'Titan');
    const s = say(g, 'March from Velis Vel', aim(titan), pick(/Desert/)).g;
    expect([...[a, b].map((x) => size(s, x)[0]), has(s, a, 'haste'), ...[c, his].map((x) => now(s, x).types.includes('Creature'))]).toEqual([7, 7, true, false, false]);
    expect(now(later(s), a).types).toEqual(['Land']);
  });

  it("The Master, Gallifrey's End: they choose", () => {
    const g = three(["The Master, Gallifrey's End", card('Drone', 'Artifact Creature — Robot', '{0}', '', { power: '3', toughness: '3' })]);
    field(g, "The Master, Gallifrey's End");
    g.players.carol!.life = 25;
    const drone = field(g, 'Drone');
    let asked = '';
    const chooses = (re: RegExp): Kinds => ({ ...yes, choose_option: ((p: Asked) => { asked = p.player; return { kind: 'choose_option', choice: p.options.find((o) => re.test(o))! }; }) as never });
    const s = dies(g, drone, chooses(/lose 4/));
    expect([asked, zone(s, drone), life(s, 'bob', 'carol')]).toEqual(['carol', 'exile', [20, 21]]);
    expect(tokens(dies(g, drone, chooses(/copy/)), 'alice', 'Drone').length).toBe(1);
    expect(zone(dies(g, drone, NO), drone)).toBe('graveyard');
  });
});

describe('onyx: counters of any kind', () => {
  const SEED = free('Seed', 'Instant', 'Put two +1/+1 counters on target creature. Put a flying counter on that creature.');
  it('Captain Marvel, Apex Avenger: as many of the same', () => {
    const g = game(['Captain Marvel, Apex Avenger', BEAR, SEED, beast('Scout', 'Kree')]);
    const id = field(g, 'Captain Marvel, Apex Avenger');
    const [bear, kree] = [field(g, 'Bear'), field(g, 'Scout')];
    const s = say(g, 'Seed', aim(bear), yes).g;
    expect([counters(s, id), counters(s, id, 'flying')]).toEqual([2, 1]);
    expect(counters(say(g, 'Seed', aim(kree), yes).g, id)).toBe(0);
    expect(counters(say(g, 'Seed', aim(bear), NO).g, id)).toBe(0);
  });

  it('Bold Plagiarist: theirs on theirs', () => {
    const g = game(['Bold Plagiarist', BEAR, SEED]);
    const id = field(g, 'Bold Plagiarist');
    const [bear, his] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    const b = seconds(g);
    expect(counters(say(b, 'Seed', aim(his), {}, 'hand', 'bob').g, id)).toBe(2);
    expect(counters(say(b, 'Seed', aim(bear), {}, 'hand', 'bob').g, id)).toBe(0);
    expect(counters(say(g, 'Seed', aim(his)).g, id)).toBe(0);
  });

  it('Aragorn, Company Leader: one of each', () => {
    const g = game(['Aragorn, Company Leader', BEAR, SEED]);
    const id = field(g, 'Aragorn, Company Leader');
    const bear = field(g, 'Bear');
    const s = say(g, 'Seed', aim(id), onto(bear)).g;
    expect([counters(s, id), counters(s, bear), counters(s, bear, 'flying')]).toEqual([2, 1, 1]);
  });

  it('Exotic Pets: a counter of each kind', () => {
    const g = game(['Exotic Pets', BEAR]);
    const bear = field(g, 'Bear');
    plus(g, bear, 3);
    plus(g, bear, 1, 'flying');
    const s = say(g, 'Exotic Pets', {}, first).g;
    const fish = tokens(s, 'alice', 'Fish Token');
    expect([fish.length, fish.reduce((n, x) => n + counters(s, x), 0), fish.reduce((n, x) => n + counters(s, x, 'flying'), 0)]).toEqual([2, 1, 1]);
  });
});

describe('onyx: libraries, hands and graveyards', () => {
  it('Haldan, Avid Arcanist: what Pako fetched', () => {
    const g = game(['Haldan, Avid Arcanist', 'Pako, Arcane Retriever', BURN, BEAR, card('Red', 'Sorcery', '{R}', 'You gain 2 life.')]);
    const pako = field(g, 'Pako, Arcane Retriever');
    field(g, 'Haldan, Avid Arcanist');
    const [red] = onTop(g, 'bob', 'Red');
    const [bear] = onTop(g, 'alice', 'Bear');
    const s = until(attacking(g, [pako]), 'alice', 'main2');
    expect([counters(s, red!, 'fetch'), counters(s, bear!, 'fetch')]).toEqual([1, 1]);
    drain(s);
    s.players.alice!.pool.U = 1;
    expect(casts(s, bear!)).toEqual([]);
    expect(life(settle(act(s, casts(s, red!)[0]!)), 'alice')).toEqual([22]);
  });

  it('Kotose, the Silent Spider: one of what was exiled', () => {
    const g = game(['Kotose, the Silent Spider', ZIP, BEAR]);
    const zip = yard(g, 'Zip', 'bob');
    const [more] = onTop(g, 'bob', 'Zip');
    const mine_ = give(g, 'bob', 'Zip', 'hand');
    const { g: s, id } = say(g, 'Kotose, the Silent Spider', {}, { ...onto(zip), ...every, ...find(more!, mine_, zip) });
    expect(zones(s, zip, more!, mine_)).toEqual(['exile', 'exile', 'exile']);
    expect([zip, more!, mine_].map((x) => casts(s, x).length)).toEqual([1, 1, 1]);
    const t = settle(act(s, casts(s, more!)[0]!));
    expect([life(t, 'alice'), casts(t, zip).length]).toEqual([[21], 0]);
    expect(casts(dies(s, id), zip)).toEqual([]);
  });

  it('Munda, Ambush Leader: Allies on top', () => {
    const g = game(['Munda, Ambush Leader', beast('Friend', 'Ally'), ZIP]);
    const l = onTop(g, 'alice', 'Zip', 'Friend', 'Zip', 'Friend');
    const allies = [l[1]!, l[3]!];
    const s = say(g, 'Munda, Ambush Leader', {}, { ...yes, ...these(...allies) }).g;
    expect([deck(s).slice(0, 2).sort(), deck(s).slice(-2).sort()]).toEqual([allies.slice().sort(), [l[0]!, l[2]!].sort()]);
    expect(deck(say(g, 'Munda, Ambush Leader', {}, NO).g).slice(0, 4)).toEqual(l);
  });

  it('Verdant Mastery: for each cost', () => {
    const g = game(['Verdant Mastery', FOREST]);
    const l = onTop(g, 'alice', 'Woods', 'Woods', 'Woods', 'Woods');
    const id = give(g, 'alice', 'Verdant Mastery', 'hand');
    mana(g);
    const go = (alt: boolean) => settle(act(g, { type: 'cast', player: 'alice', object: id, ...(alt ? { alt: 'alt' } : {}) } as never), { ...find(...l), ...first, ...picks((p) => p.candidates.slice(0, p.max)) });
    const where = (s: GameState) => ['alice', 'bob'].map((p) => l.filter((x) => zone(s, x) === 'battlefield' && s.objects[x]!.controller === p && s.objects[x]!.tapped).length).concat(l.filter((x) => zone(s, x) === 'hand').length);
    expect([where(go(false)), where(go(true))]).toEqual([[2, 0, 2], [2, 1, 1]]);
  });

  it('Nefarious Lich: the graveyard pays', () => {
    const g = game(['Nefarious Lich', BURN]);
    field(g, 'Nefarious Lich');
    ['Burn', 'Burn', 'Burn'].forEach((x) => yard(g, x));
    const n = g.zones.graveyard.alice!.length;
    const s = say(g, 'Burn', at_('alice'), first, 'hand').g;
    expect([life(s, 'alice'), s.zones.graveyard.alice!.length]).toEqual([[20], n - 2 + 1]);
    const t = say(s, 'Burn', at_('alice'), first).g;
    expect([t.over, t.zones.graveyard.alice!.length]).toEqual([false, 1]);
    expect(say(t, 'Burn', at_('alice'), first).g.over).toBe(true);
  });

  it('Nefarious Lich: the game is lost once all the damage has been dealt', () => {
    // (Found by random games: what the player who left owned was still being dealt damage.)
    const g = game(['Nefarious Lich', BEAR, TITAN], { players: 3 });
    field(g, 'Nefarious Lich', 'bob');
    const his = field(g, 'Bear', 'bob');
    const [a, b] = [field(g, 'Titan'), field(g, 'Titan')];
    const s = until(blocking(g, [a, b], [[his, b]]), 'alice', 'main2');
    expect([s.players.bob!.lost, s.over, s.objects[his]]).toEqual([true, false, undefined]);
  });

  it('Savior of Ollenbock: exiled as it trains', () => {
    const g = game(['Savior of Ollenbock', TITAN, BEAR]);
    const id = field(g, 'Savior of Ollenbock');
    const [titan, his] = [field(g, 'Titan'), field(g, 'Bear', 'bob')];
    const dead = yard(g, 'Bear', 'bob');
    const s = until(attacking(g, [id, titan], onto(his)), 'alice', 'main2');
    expect([counters(s, id), zone(s, his)]).toEqual([1, 'exile']);
    const t = until(attacking(g, [id, titan], onto(dead)), 'alice', 'main2');
    expect(zone(t, dead)).toBe('exile');
    const u = dies(t, id);
    expect([zone(u, dead), ...owner(u, dead)]).toEqual(['battlefield', 'bob']);
    // Alone it doesn't train.
    expect(zone(until(attacking(g, [id], onto(his)), 'alice', 'main2'), his)).toBe('battlefield');
  });

  it('Asmoranomardicadaistinaculdacar: only after a discard', () => {
    const g = game(['Asmoranomardicadaistinaculdacar', TITAN, card('Pie', 'Artifact — Food', '{0}'), free('Toss', 'Instant', 'Discard a card.')]);
    const id = give(g, 'alice', 'Asmoranomardicadaistinaculdacar', 'hand');
    drain(g);
    g.players.alice!.pool.R = 1;
    expect(casts(g, id)).toEqual([]);
    const other = give(g, 'alice', 'Titan', 'hand');
    const s = say(g, 'Toss', {}, { discard: { kind: 'discard', objects: [other] } as never }).g;
    const t = settle(act(s, casts(s, id)[0]!), { ...NO, ...find() });
    expect([zone(t, id), spent(t)]).toEqual(['battlefield', 0]);
    const [a, b] = [field(t, 'Pie'), field(t, 'Pie')];
    const titan = field(t, 'Titan', 'bob');
    const u = useIts(t, id, { ...aim(titan), costs: { sacrifice: [a, b] } });
    expect([u.objects[titan]!.damage, zone(u, a)]).toEqual([6, 'graveyard']);
  });
});

describe('onyx: players choose', () => {
  it('Choice of Damnations: life, or all but that many', () => {
    const g = game(['Choice of Damnations', HILL]);
    const l = [1, 2, 3, 4].map(() => field(g, 'Hill', 'bob'));
    const n = g.zones.battlefield.filter((x) => g.objects[x]!.controller === 'bob').length;
    const asked: string[] = [];
    const three_: Kinds = { choose_option: ((p: Asked) => { asked.push(p.player); return { kind: 'choose_option', choice: '3' }; }) as never, sacrifice: ((p: { candidates: string[]; count: number }) => ({ kind: 'sacrifice', objects: p.candidates.slice(0, p.count) })) as never };
    const s = say(g, 'Choice of Damnations', at_('bob'), { ...yes, ...three_, ...every }).g;
    expect([asked, life(s, 'bob'), l.length]).toEqual([['bob'], [17], 4]);
    const t = say(g, 'Choice of Damnations', at_('bob'), { ...NO, ...three_, ...every }).g;
    expect([life(t, 'bob'), n, t.zones.battlefield.filter((x) => t.objects[x]!.controller === 'bob').length]).toEqual([[20], n, 3]);
  });

  it('Vislor Turlough: goaded while they have it', () => {
    const g = three(['Vislor Turlough', free('Take', 'Instant', 'Gain control of target creature.')]);
    const { g: s, id } = say(g, 'Vislor Turlough', {}, { ...yes, ...pick(/bob/i) });
    expect(owner(s, id)).toEqual(['bob']);
    const f = facing(s);
    refused(() => attacks(f, []));
    refused(() => attacks(f, [[id, alice]]));
    expect(attacks(f, [[id, carol]]).combat!.attackers[id]).toBeTruthy();
    // Carol takes it: not goaded any more.
    const t = say(seconds(s, 'carol'), 'Take', aim(id), {}, 'hand', 'carol').g;
    const v = settle(until(mine(t), 'carol', 'main1'), {}, (x) => x.pending?.kind === 'declare_attackers');
    expect(attacks(v, [], 'carol').pending?.kind).not.toBe('declare_attackers');
  });

  it('Multiple Choice: one, or all of them', () => {
    const g = game(['Multiple Choice', BEAR]);
    const bear = field(g, 'Bear', 'bob');
    const go = (x: number) => say(structuredClone(g), 'Multiple Choice', { x }, { ...yes, ...pick(/bob/i), ...first, scry: ((p: { objects: string[] }) => ({ kind: 'scry', top: p.objects, bottom: [] })) as never }).g;
    const what = (s: GameState) => [hand(s) - hand(g), zone(s, bear), tokens(s, 'alice', 'Elemental Token').length];
    expect([0, 1, 2, 3, 4, 6].map((x) => what(go(x)))).toEqual([
      [0, 'battlefield', 0],
      [1, 'battlefield', 0],
      [0, 'hand', 0],
      [0, 'battlefield', 1],
      [1, 'hand', 1],
      [1, 'hand', 1],
    ]);
  });

  it('Zagorka, Mother of Sanctum: a land for a truce', () => {
    const g = three(['Zagorka, Mother of Sanctum', BEAR]);
    field(g, 'Zagorka, Mother of Sanctum');
    const [b, c] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'carol')];
    const takes: Kinds = { may: ((p: Asked) => ({ kind: 'may', yes: p.player !== 'carol' })) as never };
    const s = settle(until(g, 'alice', 'end', takes), takes);
    expect(['alice', 'bob', 'carol'].map((p) => tokens(s, p, 'Sanctum').length)).toEqual([1, 1, 0]);
    const f = facing(s);
    refused(() => attacks(f, [[b, alice]]));
    expect(attacks(f, [[b, carol]]).combat!.attackers[b]).toBeTruthy();
    const v = settle(until(s, 'carol', 'main1'), {}, (x) => x.pending?.kind === 'declare_attackers');
    expect(attacks(v, [[c, alice]], 'carol').combat!.attackers[c]).toBeTruthy();
  });
});

describe('onyx: combat', () => {
  it('Gideon Jura: every creature of theirs, whenever it came', () => {
    const g = three(['Gideon Jura', BEAR]);
    const id = loyal(g, 'Gideon Jura', 6);
    const bear = field(g, 'Bear', 'bob');
    const s = activate(g, id, /next turn/, at_('bob'));
    const m = until(s, 'bob', 'main1');
    const more = field(m, 'Bear', 'bob');
    const f = settle(m, {}, (x) => x.pending?.kind === 'declare_attackers');
    const at = { kind: 'planeswalker', object: id };
    refused(() => attacks(f, [[bear, at]]));
    refused(() => attacks(f, [[bear, at], [more, carol]]));
    const t = settle(attacks(f, [[bear, at], [more, at]]), calm, (x) => x.step === 'main2');
    expect(counters(t, id, 'loyalty')).toBe(4);
    expect(attacks(facing(mine(t)), []).pending?.kind).not.toBe('declare_attackers');
  });

  it('Sizzling Soloist: the second time', () => {
    const g = game(['Sizzling Soloist', BEAR]);
    field(g, 'Sizzling Soloist');
    const his = field(g, 'Bear', 'bob');
    const s = say(g, 'Bear', {}, onto(his)).g;
    expect(attacks(facing(s), []).pending?.kind).not.toBe('declare_attackers');
    const t = say(s, 'Bear', {}, onto(his)).g;
    refused(() => attacks(facing(t), []));
  });

  it('Serene Master: their powers trade places', () => {
    const g = game(['Serene Master', TITAN]);
    const [titan, id] = [field(g, 'Titan'), field(g, 'Serene Master', 'bob')];
    const s = blocking(g, [titan], [[id, titan]], onto(titan));
    expect([size(s, id), size(s, titan)]).toEqual([[7, 2], [0, 7]]);
    const t = until(s, 'alice', 'main2');
    expect([zone(t, titan), zone(t, id), size(t, titan)]).toEqual(['graveyard', 'battlefield', [7, 7]]);
  });

  it("Delif's Cone: life for damage", () => {
    const g = game(["Delif's Cone", TITAN]);
    const [id, titan] = [field(g, "Delif's Cone"), field(g, 'Titan')];
    const s = useIts(g, id, aim(titan));
    expect(life(at2(s, [titan], yes), 'alice', 'bob')).toEqual([27, 20]);
    expect(life(at2(s, [titan], NO), 'alice', 'bob')).toEqual([20, 13]);
  });

  it("Sharkey, Tyrant of the Shire: any mana for its abilities", () => {
    const g = game(['Sharkey, Tyrant of the Shire', card('Spring', 'Land', '', '{T}: Add {G}.\n{G}: You gain 3 life.')]);
    const id = field(g, 'Sharkey, Tyrant of the Shire');
    field(g, 'Spring', 'bob');
    drain(g);
    g.players.alice!.pool.C = 1;
    expect(life(useIts(g, id), 'alice')).toEqual([23]);
  });
});
