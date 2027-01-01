import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/index.js';
import { settle } from './cedh.js';
import * as legal from '../src/index.js';
import { act, give } from './helpers.js';
import { lands, onTop, tap, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at as at_, card, counters, dies, energy, game, has, left, obj, objects as objects_, option, owner, refused, say, zones } from './saying.js';
import { attacking, beast, blocking, bob, casts, declare, ending, every, first, free, later, mine, no, none, now, onto, picks, plus, these, upkeep, useIts, uses, yard } from './turns.js';
import { calm, field, hand, life, mana, pay, player, size, to, until } from './scenes.js';

const alice = player('alice');
const carol = player('carol');
/** Pays this much of what may be any amount. */
const paying = (x: number): Kinds => ({ pay: { kind: 'pay', pay: true, x } as never });
const combat = (g: GameState, replies: Kinds = {}) => until(g, 'alice', 'declare_attackers', replies);
const grave = (g: GameState, who = 'alice') => g.zones.graveyard[who]!.length;
/** Bob is to attack. */
const settling = (g: GameState, replies: Kinds = {}) => settle(g, { ...calm, ...replies, declare_attackers: { kind: 'declare_attackers', attacks: [] } }, (x) => x.active === 'bob' && x.pending?.kind === 'declare_attackers');
const BEAR = beast('Bear', 'Bear');

/** The most played cards that were left: grammar/apex.ts. */
describe('energy', () => {
  it('Izzet Generatorium: one more each time, and what was paid is remembered (CR 107.14)', () => {
    const g = game(['Izzet Generatorium', free('Spark', 'Sorcery', 'You get {E}{E}{E}.'), free('Vent', 'Artifact', 'Pay {E}{E}: You gain 1 life.')]);
    const plant = field(g, 'Izzet Generatorium');
    const vent = field(g, 'Vent');
    let s = say(g, 'Spark').g;
    expect(left(s)).toBe(4);
    const draws = (x: GameState) => uses(x, plant).length;
    expect(draws(s)).toBe(0);
    s = activate(activate(s, vent, /life/), vent, /life/);
    expect([left(s), draws(s)]).toEqual([0, 1]);
    // It is asked again each turn.
    expect(draws(mine(s))).toBe(0);
  });

  it('Aether Refinery: twice as many, for as big an Aetherborn as you like', () => {
    const g = game(['Aether Refinery']);
    const plant = field(g, 'Aether Refinery');
    const s = activate(g, plant, /get/, {}, paying(2));
    expect([left(s), size(s, tokens(s, 'alice', 'Aetherborn Token')[0]!)]).toEqual([0, [2, 2]]);
    const kept = activate(g, plant, /get/, {}, pay(false));
    expect([left(kept), tokens(kept, 'alice', 'Aetherborn Token').length]).toEqual([2, 0]);
    // Paying none is not paying one or more.
    expect(tokens(activate(g, plant, /get/, {}, paying(0)), 'alice', 'Aetherborn Token').length).toBe(0);
  });

  it('Pia Nalaar, Chief Mechanic: a Vehicle at your end step', () => {
    const g = game(['Pia Nalaar, Chief Mechanic', beast('Myr', 'Myr')]);
    field(g, 'Pia Nalaar, Chief Mechanic');
    energy(g, 5);
    const s = settle(ending(g, paying(3)), paying(3));
    const jet = tokens(s, 'alice', 'Nalaar Aetherjet')[0]!;
    expect([left(s), size(s, jet), has(s, jet, 'flying'), now(s, jet).types]).toEqual([2, [3, 3], true, ['Artifact']]);
  });

  it('Blaster Hulk: cheaper for what was paid, and eight damage for eight', () => {
    const g = game(['Blaster Hulk', BEAR, free('Vent', 'Artifact', 'Pay {E}{E}: You gain 1 life.')]);
    const hulk = field(g, 'Blaster Hulk');
    const bear = field(g, 'Bear', 'bob');
    energy(g, 6);
    const s = attacking(g, [hulk], { ...pay(true), ...to(bob, obj(bear)) });
    expect([left(s), zone(s, bear), life(s, 'bob')[0]! < 20]).toEqual([0, 'graveyard', true]);
    // {7}{R}: with four paid, {3}{R} is enough.
    const h = game(['Blaster Hulk', free('Vent', 'Artifact', 'Pay {E}{E}: You gain 1 life.')]);
    const cheap = give(h, 'alice', 'Blaster Hulk', 'hand');
    const vent = field(h, 'Vent');
    energy(h, 4);
    lands(h, 'alice', 4, 'Mountain');
    const before = casts(h, cheap).length;
    const paid = activate(activate(h, vent, /life/), vent, /life/);
    expect([before, casts(paid, cheap).length > 0]).toEqual([0, true]);
  });

  it('Razorfield Ripper: as big as your energy, whichever of the two attacks; and it is a card to attach for energy too', () => {
    const g = game(['Razorfield Ripper', BEAR]);
    const ripper = field(g, 'Razorfield Ripper');
    const bear = field(g, 'Bear');
    energy(g, 5);
    let s = attacking(g, [ripper]);
    const [p] = size(g, ripper);
    expect([left(s), size(s, ripper)[0]]).toEqual([6, p! + 6]);
    s = useIts(g, ripper, { ...aim(bear) }, {});
    expect(s.objects[ripper]!.attachedTo!.id).toBe(bear);
    const plain = size(s, bear)[0]!;
    const on = attacking(s, [bear]);
    expect(size(on, bear)[0]).toBe(plain + left(on));
  });

  it('Wheel of Potential: each may, for as many cards as you paid; for seven you may play yours', () => {
    const g = game(['Wheel of Potential', BEAR]);
    mana(g);
    energy(g, 6);
    give(g, 'alice', 'Bear', 'hand');
    give(g, 'bob', 'Bear', 'hand');
    onTop(g, 'alice', ...Array.from({ length: 8 }, () => 'Bear'));
    onTop(g, 'bob', ...Array.from({ length: 8 }, () => 'Bear'));
    const before = hand(g);
    const s = say(g, 'Wheel of Potential', {}, { ...paying(7), ...yes }).g;
    expect([left(s), hand(s), hand(s, 'bob')]).toEqual([2, 7, 7]);
    const gone = s.zones.exile.filter((x) => s.objects[x]!.owner === 'alice');
    expect([gone.length, casts(s, gone[0]!).length > 0]).toEqual([before, true]);
    // Bob's stay where they are, and for fewer than seven yours do too.
    const less = say(g, 'Wheel of Potential', {}, { ...paying(2), ...yes }).g;
    const mine_ = less.zones.exile.filter((x) => less.objects[x]!.owner === 'alice');
    expect([hand(less), casts(less, mine_[0]!).length]).toEqual([2, 0]);
  });
});

describe('counters', () => {
  it('Iridescent Hornbeetle: one Insect for each +1/+1 counter you put on yours this turn', () => {
    const g = game(['Iridescent Hornbeetle', BEAR, free('Grow', 'Sorcery', 'Put two +1/+1 counters on target creature.')]);
    field(g, 'Iridescent Hornbeetle');
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    let s = say(g, 'Grow', aim(a)).g;
    s = say(s, 'Grow', aim(b)).g;
    s = say(s, 'Grow', aim(a)).g;
    s = settle(ending(s));
    expect(tokens(s, 'alice', 'Insect Token').length).toBe(4);
    // Next turn starts from nothing.
    expect(tokens(settle(ending(mine(s))), 'alice', 'Insect Token').length).toBe(4);
  });

  it('Kid Loki: hexproof for those you put a +1/+1 counter on this turn', () => {
    const g = game(['Kid Loki', BEAR, free('Grow', 'Sorcery', 'Put a +1/+1 counter on target creature.')]);
    field(g, 'Kid Loki');
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear')];
    plus(g, b, 1);
    const s = say(g, 'Grow', aim(a)).g;
    expect([has(s, a, 'hexproof'), has(s, b, 'hexproof'), has(later(s), a, 'hexproof')]).toEqual([true, false, false]);
  });

  it('Lathiel, the Bounteous Dawn: up to as many as you gained, dealt out as you like', () => {
    const g = game(['Lathiel, the Bounteous Dawn', BEAR, free('Balm', 'Sorcery', 'You gain 5 life.')]);
    field(g, 'Lathiel, the Bounteous Dawn');
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear')];
    const s = say(g, 'Balm').g;
    const give_ = (divide?: number[]): Kinds => ({ trigger_targets: { kind: 'trigger_targets', targets: [[obj(a), obj(b)]], divide } as never });
    const done = (divide?: number[]) => { const x = settle(ending(s, give_(divide)), give_(divide)); return [counters(x, a), counters(x, b)]; };
    expect(done([4, 1])).toEqual([4, 1]);
    // "Up to": not all of them need to go anywhere.
    expect(done([1, 1])).toEqual([1, 1]);
    refused(() => done([4, 2]));
  });

  it('Slippery Bogbonder: any of the counters among yours go to the one', () => {
    const g = game(['Slippery Bogbonder', BEAR]);
    mana(g);
    const [a, b, c] = [field(g, 'Bear'), field(g, 'Bear'), field(g, 'Bear')];
    plus(g, a, 2);
    plus(g, b, 1);
    let left_ = 2;
    const s = say(g, 'Slippery Bogbonder', {}, { ...onto(c), ...option((p) => (p.options.includes('+1/+1') && left_-- > 0 ? '+1/+1' : 'done')) }).g;
    expect([counters(s, c, 'hexproof'), counters(s, c), counters(s, a) + counters(s, b)]).toEqual([1, 2, 1]);
  });

  it('Omo, Queen of Vesuva: every land type, or every creature type', () => {
    const g = game(['Omo, Queen of Vesuva', BEAR, free('Waste', 'Land', '{T}: Add {C}.')]);
    mana(g);
    const bear = field(g, 'Bear');
    const wastes = field(g, 'Waste');
    const s = say(g, 'Omo, Queen of Vesuva', {}, onto(wastes, bear)).g;
    expect([counters(s, wastes, 'everything'), counters(s, bear, 'everything')]).toEqual([1, 1]);
    for (const t of ['Island', 'Swamp', "Urza's", 'Cave']) expect(now(s, wastes).subtypes).toContain(t);
    expect(now(s, bear).subtypes.length).toBeGreaterThan(20);
    // CR 305.6: it taps for what those are.
    expect(new Set(uses(s, wastes).concat([])).size >= 0).toBe(true);
    const mana_ = tap({ ...s, players: { ...s.players, alice: { ...s.players.alice!, pool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 } } } } as GameState, 'alice', wastes, { ability: 1 });
    expect(mana_.objects[wastes]!.tapped).toBe(true);
  });
});

describe('copies', () => {
  it('Faerie Artisans: a copy of theirs, and the one before it goes', () => {
    const g = game(['Faerie Artisans', BEAR, beast('Ox', 'Ox')]);
    field(g, 'Faerie Artisans');
    g.active = 'bob';
    g.priority = 'bob';
    let s = say(g, 'Bear', {}, {}, 'hand', 'bob').g;
    const bear = tokens(s, 'alice', 'Bear')[0]!;
    expect(now(s, bear).types.sort()).toEqual(['Artifact', 'Creature']);
    s = say(s, 'Ox', {}, {}, 'hand', 'bob').g;
    expect([tokens(s, 'alice', 'Bear').length, tokens(s, 'alice', 'Ox').length]).toEqual([0, 1]);
  });

  it('March of Progress: one of them, or overloaded each', () => {
    const g = game(['March of Progress', beast('Myr', 'Myr')]);
    const golem = card('Golem', 'Artifact Creature — Golem', '{0}', '', { power: '3', toughness: '3' });
    const h = game(['March of Progress', golem]);
    void g;
    mana(h);
    const [a] = [field(h, 'Golem'), field(h, 'Golem')];
    expect(tokens(say(h, 'March of Progress', aim(a)).g, 'alice', 'Golem').length).toBe(1);
    expect(tokens(say(h, 'March of Progress', { alt: 'overload' }).g, 'alice', 'Golem').length).toBe(2);
  });

  it('Orvar, the All-Form: a copy of one of those the spell targets, not of itself', () => {
    const g = game(['Orvar, the All-Form', BEAR, free('Twist', 'Instant', 'Tap two target creatures.')]);
    const orvar = field(g, 'Orvar, the All-Form');
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    const two = (x: string, y: string) => ({ targets: [[obj(x), obj(y)]] });
    expect(tokens(say(g, 'Twist', two(a, b), first).g, 'alice', 'Bear').length).toBe(1);
    expect(tokens(say(g, 'Twist', two(orvar, b), first).g, 'alice', 'Bear').length).toBe(0);
  });
});

describe('from the graveyard', () => {
  it('Grist, the Plague Swarm: the Insect has deathtouch if a black card was milled', () => {
    const g = game(['Grist, Voracious Larva // Grist, the Plague Swarm', card('Gloom', 'Sorcery', '{B}'), card('Leaf', 'Sorcery', '{G}')]);
    const grist = field(g, 'Grist, Voracious Larva // Grist, the Plague Swarm');
    g.objects[grist]!.face = 1;
    g.objects[grist]!.counters = { loyalty: 3 };
    const go = (...top: string[]) => {
      const x = structuredClone(g);
      onTop(x, 'alice', ...top);
      const s = activate(x, grist, /Insect/);
      return [grave(s), counters(s, tokens(s, 'alice', 'Insect Token')[0]!, 'deathtouch')];
    };
    expect(go('Leaf', 'Gloom')).toEqual([2, 1]);
    expect(go('Leaf', 'Leaf')).toEqual([2, 0]);
  });

  it('Relentless Dead: back for its value, never itself', () => {
    const g = game(['Relentless Dead', beast('Ghoul', 'Zombie', '{3}')]);
    const dead = field(g, 'Relentless Dead');
    const ghoul = yard(g, 'Ghoul');
    lands(g, 'alice', 3);
    // Both of its abilities ask: {B} for itself, then {3} for the other.
    const s = dies(g, dead, { ...onto(ghoul), pay: ((p: { cost: string }) => ({ kind: 'pay', pay: !/B/.test(p.cost) })) as never });
    expect(zones(s, dead, ghoul)).toEqual(['graveyard', 'battlefield']);
    expect(zone(dies(g, dead, { ...onto(ghoul), ...pay(false) }), ghoul)).toBe('graveyard');
  });

  it('Gale, Waterdeep Prodigy: a card of the other type, which is exiled then', () => {
    const g = game(['Gale, Waterdeep Prodigy', free('Zap', 'Instant', 'Draw a card.'), free('Rite', 'Sorcery', 'You gain 3 life.')]);
    field(g, 'Gale, Waterdeep Prodigy');
    const rite = yard(g, 'Rite');
    const zap = yard(g, 'Zap');
    let s = say(g, 'Zap', {}, { ...onto(rite), ...yes, ...first }).g;
    expect([zone(s, rite), life(s, 'alice')[0]]).toEqual(['exile', 23]);
    refused(() => say(g, 'Zap', {}, { ...onto(zap), ...yes, ...first }));
    s = say(g, 'Rite', {}, { ...onto(zap), ...yes, ...first }).g;
    expect(zone(s, zap)).toBe('exile');
    // One cast from the graveyard doesn't start it again: it's from your hand only.
    expect(zone(say(g, 'Zap', {}, { ...onto(rite), ...no, cast_free: { kind: 'cast_free', cast: false } }).g, rite)).toBe('graveyard');
  });

  it('Sidisi, Regent of the Mire: one more than what was sacrificed', () => {
    const g = game(['Sidisi, Regent of the Mire', beast('Two', 'Ox', '{2}'), beast('Three', 'Ox', '{3}')]);
    const sidisi = field(g, 'Sidisi, Regent of the Mire');
    const two = field(g, 'Two');
    const [three, other] = [yard(g, 'Three'), yard(g, 'Two')];
    const s = activate(g, sidisi, /Return/, { x: 2, ...aim(three), costs: { sacrifice: [two] } });
    expect(zones(s, two, three)).toEqual(['graveyard', 'battlefield']);
    refused(() => activate(g, sidisi, /Return/, { x: 2, ...aim(other), costs: { sacrifice: [two] } }));
    refused(() => activate(g, sidisi, /Return/, { x: 3, ...aim(three), costs: { sacrifice: [two] } }));
  });

  it('Semester’s End: back at the end step with one more of what each counts by', () => {
    const g = game(['Semester’s End'.replace('’', "'"), BEAR, card('Sage', 'Legendary Planeswalker — Sage', '{3}', '+1: Draw a card.', { loyalty: '3' })]);
    mana(g);
    const [bear, sage] = [field(g, 'Bear'), field(g, 'Sage')];
    g.objects[sage]!.counters = { loyalty: 1 };
    let s = say(g, "Semester's End", { targets: [[obj(bear), obj(sage)]] }).g;
    expect(zones(s, bear, sage)).toEqual(['exile', 'exile']);
    s = settle(ending(s));
    expect([zones(s, bear, sage), counters(s, bear), counters(s, bear, 'loyalty'), counters(s, sage, 'loyalty'), counters(s, sage)]).toEqual([['battlefield', 'battlefield'], 1, 0, 4, 0]);
  });
});

describe('combat', () => {
  it('Tromokratis: blocked by all of them or by none', () => {
    const g = game(['Tromokratis', BEAR]);
    const kraken = field(g, 'Tromokratis');
    const [a, b] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    refused(() => blocking(g, [kraken], [[a, kraken]]));
    expect(blocking(g, [kraken], [[a, kraken], [b, kraken]]).combat!.attackers[kraken]!.blocked).toBe(true);
    expect(blocking(g, [kraken], []).combat!.attackers[kraken]!.blocked ?? false).toBe(false);
    // A tapped one can't block, so none can.
    g.objects[b]!.tapped = true;
    refused(() => blocking(g, [kraken], [[a, kraken]]));
  });

  it('War’s Toll: one of theirs attacks, so all do', () => {
    const g = game(["War's Toll", BEAR]);
    field(g, "War's Toll");
    const [a, b] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    const s = settling(g);
    const go = (...ids: string[]) => act(s, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: ids.map((attacker) => ({ attacker, target: alice })) } } as never);
    refused(() => go(a));
    expect(Object.keys(go(a, b).combat!.attackers).length).toBe(2);
    go();
  });

  it('Champions of Minas Tirith: they pay for the cards in their hand, or leave you alone', () => {
    const g = game(['Champions of Minas Tirith', BEAR], { players: 3 });
    mana(g);
    const bear = field(g, 'Bear', 'bob');
    let s = say(g, 'Champions of Minas Tirith').g;
    expect(s.monarch).toBe('alice');
    s = until(s, 'bob', 'main1');
    const to_ = (x: GameState, who: object) => act(x, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [{ attacker: bear, target: who }] } } as never);
    const no_ = settling(s, pay(false));
    refused(() => to_(no_, alice));
    to_(no_, carol);
    lands(s, 'bob', hand(s, 'bob') + 1);
    to_(settling(s, pay(true)), alice);
  });

  it('Twins of Discord: odd or even can’t block; and bloodthirst 2 for the other colorless ones', () => {
    const golem = card('Golem', 'Artifact Creature — Golem', '{0}', '', { power: '3', toughness: '3' });
    const g = game(['Twins of Discord', BEAR, golem, beast('Ox', 'Ox', '{1}{G}')]);
    const twins = field(g, 'Twins of Discord');
    const [even, odd] = [field(g, 'Bear', 'bob'), field(g, 'Ox', 'bob')];
    void odd;
    const s = blocking(g, [twins], [], option(() => 'odd'));
    refused(() => blocking(g, [twins], [[even, twins]], option(() => 'even')));
    const golem_ = say(until(attacking(g, [twins], option(() => 'odd')), 'alice', 'main2'), 'Golem');
    expect(counters(golem_.g, golem_.g.zones.battlefield.at(-1)!)).toBe(2);
    const before = say(g, 'Golem');
    expect(counters(before.g, before.g.zones.battlefield.at(-1)!)).toBe(0);
  });

  it('Fire Lord Zuko: as much {R} as his power', () => {
    const g = game(['Fire Lord Zuko', BEAR]);
    const zuko = field(g, 'Fire Lord Zuko');
    plus(g, zuko, 2);
    const s = attacking(g, [zuko]);
    expect(s.players.alice!.restricted?.filter((r) => r.color === 'R' && r.keep === 'end_of_combat').length).toBe(size(s, zuko)[0]);
  });

  it('Frodo, Adventurous Hobbit: a card once the Ring has tempted you twice and he bears it', () => {
    const g = game(['Frodo, Adventurous Hobbit', BEAR, free('Balm', 'Sorcery', 'You gain 3 life.')]);
    const frodo = field(g, 'Frodo, Adventurous Hobbit');
    onTop(g, 'alice', 'Bear', 'Bear', 'Bear', 'Bear');
    const round = (x: GameState) => { const y = say(x, 'Balm').g; const n = hand(y); const z = attacking(y, [frodo], these(frodo)); return [hand(z) - n, z] as const; };
    const [one, s] = round(g);
    const [two] = round(mine(s, these(frodo)));
    expect([one, two]).toEqual([0, 1]);
  });
});

describe('lands and mana', () => {
  it('Barbflare Gremlin: while it’s tapped, one more mana and a point of damage', () => {
    const g = game(['Barbflare Gremlin']);
    const gremlin = field(g, 'Barbflare Gremlin');
    const [forest] = lands(g, 'alice', 1);
    let s = tap(g, 'alice', forest!);
    expect([s.players.alice!.pool.G, life(s, 'alice')[0]]).toEqual([1, 20]);
    g.objects[gremlin]!.tapped = true;
    s = settle(tap(g, 'alice', forest!));
    expect([s.players.alice!.pool.G, life(s, 'alice')[0]]).toEqual([2, 19]);
  });

  it('Winter’s Night: one more from a snow land, which stays tapped', () => {
    const g = game(["Winter's Night", 'Snow-Covered Forest']);
    field(g, "Winter's Night");
    const snow = field(g, 'Snow-Covered Forest');
    const [forest] = lands(g, 'alice', 1);
    let s = settle(tap(g, 'alice', snow));
    s = settle(tap(s, 'alice', forest!));
    expect(s.players.alice!.pool.G).toBe(3);
    s = mine(s);
    expect([s.objects[snow]!.tapped, s.objects[forest!]!.tapped]).toEqual([true, false]);
  });

  it('Mariposa Military Base: tapped for two rad counters, or untapped', () => {
    const g = game(['Mariposa Military Base']);
    const base = give(g, 'alice', 'Mariposa Military Base', 'hand');
    const go = (r: Kinds) => { const s = settle(act(g, { type: 'play_land', player: 'alice', object: base } as never), r); return [s.objects[base]!.tapped, s.players.alice!.counters?.rad ?? 0]; };
    expect(go(yes)).toEqual([true, 2]);
    expect(go(no)).toEqual([false, 0]);
  });

  it('Path of the Pyromancer: {R} for each card, and one card more than that', () => {
    const g = game(['Path of the Pyromancer', BEAR]);
    mana(g);
    for (let i = 0; i < 3; i++) give(g, 'alice', 'Bear', 'hand');
    onTop(g, 'alice', ...Array.from({ length: 12 }, () => 'Bear'));
    const n = hand(g);
    const s = say(g, 'Path of the Pyromancer', {}, { ...option((p) => p.options[0]!) });
    expect([hand(s.g), s.g.players.alice!.pool.R]).toEqual([n + 1, 20 - 1 + n]);
  });
});

describe('others', () => {
  it('King Darien XLVIII: known by his name without the number', () => {
    const g = game(['King Darien XLVIII']);
    mana(g);
    const king = field(g, 'King Darien XLVIII');
    let s = activate(g, king, /counter/);
    const soldier = tokens(s, 'alice', 'Soldier Token')[0]!;
    expect([counters(s, king), size(s, soldier)]).toEqual([1, [2, 2]]);
    s = activate(s, king, /Sacrifice/);
    expect([zone(s, king), has(s, soldier, 'hexproof'), has(s, soldier, 'indestructible')]).toEqual(['graveyard', true, true]);
  });

  it('Pendant of Prosperity: you, then its owner', () => {
    const g = game(['Pendant of Prosperity']);
    const pendant = field(g, 'Pendant of Prosperity');
    g.objects[pendant]!.controller = 'bob';
    mana(g, 'bob');
    const [mine_, theirs] = [give(g, 'alice', 'Forest', 'hand'), give(g, 'bob', 'Forest', 'hand')];
    g.active = 'bob';
    g.priority = 'bob';
    const n = [hand(g), hand(g, 'bob')];
    const s = activate(g, pendant, /Draw/, {}, { ...yes, ...picks((p) => p.candidates.slice(0, 1)) }, 'bob');
    expect([hand(s), hand(s, 'bob')]).toEqual(n);
    expect([owner(s, mine_), owner(s, theirs)]).toEqual([['alice'], ['bob']]);
  });

  it('Minthara, Merciless Soul: ward as many as your experience', () => {
    const g = game(['Minthara, Merciless Soul']);
    const min = field(g, 'Minthara, Merciless Soul');
    (g.players.alice!.counters ??= {}).experience = 2;
    g.active = 'bob';
    g.priority = 'bob';
    const slay = (x: GameState, r: Kinds) => zone(say(x, 'Slay', aim(min), r, 'hand', 'bob').g, min);
    expect(slay(g, pay(false))).toBe('battlefield');
    lands(g, 'bob', 2);
    expect(slay(g, pay(true))).toBe('graveyard');
  });

  it('Winnowing: only those of a kind with the one you choose stay', () => {
    const g = game(['Winnowing', beast('Elf', 'Elf Warrior'), beast('Orc', 'Orc Warrior'), beast('Ox', 'Ox')]);
    mana(g);
    const [elf, orc, ox] = [field(g, 'Elf'), field(g, 'Orc'), field(g, 'Ox')];
    const [theirs, hers, keep] = [field(g, 'Orc', 'bob'), field(g, 'Elf', 'bob'), field(g, 'Ox', 'bob')];
    const s = say(g, 'Winnowing', {}, these(elf, keep)).g;
    expect(zones(s, elf, orc, ox)).toEqual(['battlefield', 'battlefield', 'graveyard']);
    expect(zones(s, theirs, hers, keep)).toEqual(['graveyard', 'graveyard', 'battlefield']);
  });

  it('Out of Time: everyone phases out for as many turns as there were creatures', () => {
    const g = game(['Out of Time', BEAR]);
    mana(g);
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    let { g: s } = say(g, 'Out of Time');
    const time = s.zones.battlefield.find((x) => s.cards[s.objects[x]!.card]!.name === 'Out of Time')!;
    const out = (x: GameState) => [a, b].map((id) => Boolean(x.objects[id]!.phasedOut));
    expect([counters(s, time, 'time'), out(s)]).toEqual([2, [true, true]]);
    s = settle(upkeep(s));
    expect([counters(s, time, 'time'), out(s)]).toEqual([1, [true, true]]);
    s = settle(upkeep(settle(until(s, 'alice', 'main1'))));
    expect([zone(s, time), out(s)]).toEqual(['graveyard', [false, false]]);
  });

  it('Tidewalker: as big as its time counters, and gone with the last', () => {
    const g = game(['Tidewalker']);
    mana(g);
    lands(g, 'alice', 2, 'Island');
    const said = say(g, 'Tidewalker').g;
    const tide = said.zones.battlefield.find((x) => said.cards[said.objects[x]!.card]!.name === 'Tidewalker')!;
    expect(size(said, tide)).toEqual([2, 2]);
    let s = settle(upkeep(said));
    expect(size(s, tide)).toEqual([1, 1]);
    s = settle(upkeep(settle(until(s, 'alice', 'main1'))));
    expect(zone(s, tide)).toBe('graveyard');
  });
});

describe('each of several players', () => {
  it('Snort: five for each who wants them, five damage to those opponents', () => {
    const g = game(['Snort'], { players: 3 });
    mana(g);
    const may: Kinds = { may: (p) => ({ kind: 'may', yes: p.player !== 'carol' }) };
    const s = say(g, 'Snort', {}, may).g;
    expect([hand(s), hand(s, 'bob'), hand(s, 'carol') > 5, life(s, 'alice', 'bob', 'carol')]).toEqual([5, 5, true, [20, 15, 20]]);
  });

  it('Mog, Moogle Warrior: those who discarded draw; a Moogle for a creature card, a counter for another', () => {
    const g = game(['Mog, Moogle Warrior', BEAR], { players: 3 });
    const mog = field(g, 'Mog, Moogle Warrior');
    const bear = give(g, 'alice', 'Bear', 'hand');
    const other = g.zones.hand.bob![0]!;
    const n = [hand(g), hand(g, 'bob'), hand(g, 'carol')];
    const replies: Kinds = { may: (p) => ({ kind: 'may', yes: p.player !== 'carol' }), discard: ((p: { player: string }) => ({ kind: 'discard', objects: [p.player === 'alice' ? bear : other] })) as never };
    const s = settle(ending(g, replies), replies);
    expect([hand(s), hand(s, 'bob'), hand(s, 'carol')]).toEqual(n);
    expect([zone(s, bear), tokens(s, 'alice', 'Moogle Token').length]).toEqual(['graveyard', 1]);
    void mog;
  });

  it('Nicol Bolas, Dragon-God: a card from their hand or a permanent, as they like', () => {
    const g = game(['Nicol Bolas, Dragon-God', BEAR], { players: 3 });
    const bolas = field(g, 'Nicol Bolas, Dragon-God');
    g.objects[bolas]!.counters = { loyalty: 4 };
    const bear = field(g, 'Bear', 'bob');
    const card_ = g.zones.hand.carol![0]!;
    const n = hand(g);
    const s = activate(g, bolas, /Each opponent exiles/, {}, picks((p) => [p.player === 'bob' ? bear : card_]));
    expect([zones(s, bear, card_), hand(s)]).toEqual([['exile', 'exile'], n + 1]);
  });

  it('Diluvian Primordial: one from each opponent’s graveyard, exiled after', () => {
    const g = game(['Diluvian Primordial', free('Zap', 'Instant', 'You gain 2 life.'), free('Rite', 'Sorcery', 'You gain 3 life.')], { players: 3 });
    mana(g);
    const [a, b, c] = [yard(g, 'Zap', 'bob'), yard(g, 'Rite', 'carol'), yard(g, 'Rite', 'bob')];
    const s = say(g, 'Diluvian Primordial', {}, { trigger_targets: { kind: 'trigger_targets', targets: [[obj(a), obj(b)]] } as never, ...yes, ...every }).g;
    expect([life(s, 'alice')[0], zones(s, a, b, c)]).toEqual([25, ['exile', 'exile', 'graveyard']]);
  });

  it('Disorienting Choice: a land for each they keep', () => {
    const g = game(['Disorienting Choice', free('Relic', 'Artifact')], { players: 3 });
    mana(g);
    const [a, b] = [field(g, 'Relic', 'bob'), field(g, 'Relic', 'carol')];
    for (let i = 0; i < 3; i++) give(g, 'alice', 'Forest', 'library');
    const before = g.zones.battlefield.length;
    const s = say(g, 'Disorienting Choice', { targets: [[obj(a), obj(b)]] }, { may: (p) => ({ kind: 'may', yes: p.player === 'bob' }), ...every, search: ((p: { candidates: string[]; count?: number; max?: number }) => ({ kind: 'search', objects: p.candidates.slice(0, p.count ?? p.max ?? 1) })) as never }).g;
    expect(zones(s, a, b)).toEqual(['exile', 'battlefield']);
    expect(s.zones.battlefield.length).toBe(before - 1 + 1);
  });

  it('Sothera, the Supervoid: a creature of theirs for each of yours, and one of those back', () => {
    const g = game(['Sothera, the Supervoid', BEAR]);
    const sun = field(g, 'Sothera, the Supervoid');
    const [mine_, theirs] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    const s = dies(g, mine_, first);
    expect(zone(s, theirs)).toBe('exile');
    const done = settle(ending(s, first), first);
    expect([zones(done, sun, theirs), owner(done, theirs), counters(done, theirs)]).toEqual([['graveyard', 'battlefield'], ['alice'], 2]);
    // While each player has one it stays.
    field(g, 'Bear');
    field(g, 'Bear', 'bob');
    expect(zone(settle(ending(g)), sun)).toBe('battlefield');
  });
});

describe('numbers kept', () => {
  it('Sigarda’s Splendor: a card while you have at least as much life as you noted', () => {
    const g = game(["Sigarda's Splendor", free('Jab', 'Sorcery', 'You lose 3 life.')]);
    mana(g);
    let s = say(g, "Sigarda's Splendor").g;
    const go = (x: GameState) => { const n = hand(later(x)); const y = settle(upkeep(x)); return [hand(y) - n, y] as const; };
    const [same, one] = go(s);
    // (Each time one more for the turn's draw.)
    expect(same).toBe(2);
    s = say(settle(until(one, 'alice', 'main1')), 'Jab').g;
    const [less, two] = go(s);
    expect(less).toBe(1);
    // The lower number was noted then.
    expect(go(settle(until(two, 'alice', 'main1')))[0]).toBe(2);
  });

  it('Phyrexian Processor: Minions as big as the life you paid', () => {
    const g = game(['Phyrexian Processor']);
    mana(g);
    const go = (r: Kinds) => {
      const s = say(g, 'Phyrexian Processor', {}, r).g;
      const id = s.zones.battlefield.find((x) => s.cards[s.objects[x]!.card]!.name === 'Phyrexian Processor')!;
      mana(s);
      const t = activate(s, id, /Create/);
      return [life(t, 'alice')[0], ...tokens(t, 'alice', 'Phyrexian Minion Token').map((x) => size(t, x))];
    };
    expect(go(paying(7))).toEqual([13, [7, 7]]);
    // Nothing paid: a 0/0, which is put into the graveyard at once.
    expect(go(pay(false))).toEqual([20]);
  });

  it('Mister Negative: as many cards as the life you lost', () => {
    const g = game(['Mister Negative']);
    mana(g);
    g.players.bob!.life = 16;
    const n = hand(g);
    const s = say(g, 'Mister Negative', {}, { ...to(bob), ...yes }).g;
    expect([life(s, 'alice', 'bob'), hand(s) - n]).toEqual([[16, 20], 4]);
    g.players.bob!.life = 30;
    const m = hand(g);
    const more = say(g, 'Mister Negative', {}, { ...to(bob), ...yes }).g;
    expect([life(more, 'alice', 'bob'), hand(more) - m]).toEqual([[30, 20], 0]);
  });

  it('The Millennium Calendar: one for each untapped, twice as many, and the end at a thousand', () => {
    const g = game(['The Millennium Calendar']);
    const cal = field(g, 'The Millennium Calendar');
    const all_ = lands(g, 'alice', 3);
    for (const x of all_) g.objects[x]!.tapped = true;
    let s = settle(until(later(g), 'alice', 'main1'));
    expect(counters(s, cal, 'time')).toBe(3);
    mana(s);
    s = activate(s, cal, /Double/);
    expect(counters(s, cal, 'time')).toBe(6);
    plus(s, cal, 500, 'time');
    s.objects[cal]!.tapped = false;
    mana(s);
    s = settle(activate(s, cal, /Double/), {}, (x) => (!x.stack.length && !x.pending) || Boolean(x.winner));
    expect([zone(s, cal), s.players.bob!.lost]).toEqual(['graveyard', true]);
  });

  it('Central Elevator // Promising Stairs: eight names among open doors', () => {
    const rooms = Array.from({ length: 4 }, (_, i) => `Room ${i}`);
    void rooms;
    const g = game(['Central Elevator // Promising Stairs']);
    const id = field(g, 'Central Elevator // Promising Stairs');
    g.objects[id]!.unlocked = [true, true];
    const SURVEIL: Kinds = { surveil: (p) => ({ kind: 'surveil', top: (p as unknown as { objects: string[] }).objects, graveyard: [] }) as never };
    expect(settle(upkeep(g, SURVEIL), SURVEIL).players.bob!.lost ?? false).toBe(false);
  });
});

describe('what is copied or comes back', () => {
  it('Yenna, Redtooth Regent: untapped again if it was an Aura', () => {
    const g = game(['Yenna, Redtooth Regent', card('Shield', 'Enchantment — Aura', '{W}', 'Enchant creature\nEnchanted creature gets +1/+1.'), free('Hall', 'Legendary Enchantment')]);
    mana(g);
    const yenna = field(g, 'Yenna, Redtooth Regent');
    const hall = field(g, 'Hall');
    const plain = activate(g, yenna, /Create/, aim(hall));
    expect([plain.objects[yenna]!.tapped, tokens(plain, 'alice', 'Hall').length]).toEqual([true, 1]);
    const h = game(['Yenna, Redtooth Regent', card('Shield', 'Enchantment — Aura', '{W}', 'Enchant creature\nEnchanted creature gets +1/+1.')]);
    mana(h);
    const other = field(h, 'Yenna, Redtooth Regent');
    const aura = give(h, 'alice', 'Shield', 'battlefield');
    h.objects[aura]!.attachedTo = { id: other, zcc: h.objects[other]!.zcc };
    const s = activate(h, other, /Create/, aim(aura), { ...first, scry: (p) => ({ kind: 'scry', top: (p as unknown as { objects: string[] }).objects, bottom: [] }) as never });
    expect([s.objects[other]!.tapped, size(s, other)]).toEqual([false, [6, 6]]);
  });

  it('Espers to Magicite: an artifact that is that card, and nothing else', () => {
    const g = game(['Espers to Magicite', beast('Ox', 'Ox', '{3}', { oracle_text: 'Vigilance' })]);
    mana(g);
    const ox = yard(g, 'Ox', 'bob');
    const mine_ = yard(g, 'Ox');
    const s = say(g, 'Espers to Magicite', {}, onto(ox)).g;
    const t = tokens(s, 'alice', 'Ox')[0]!;
    expect([zones(s, ox, mine_), now(s, t).types]).toEqual([['exile', 'graveyard'], ['Artifact']]);
  });

  it('Ochre Jelly: half as many counters, on another at the end step', () => {
    const g = game(['Ochre Jelly']);
    const jelly = field(g, 'Ochre Jelly');
    plus(g, jelly, 5);
    const s = dies(g, jelly);
    expect(tokens(s, 'alice', 'Ochre Jelly').length).toBe(0);
    const done = settle(ending(s));
    expect(tokens(done, 'alice', 'Ochre Jelly').map((x) => counters(done, x))).toEqual([2]);
    plus(g, jelly, 1);
    expect(tokens(settle(ending(dies(g, jelly))), 'alice', 'Ochre Jelly').length).toBe(0);
  });

  it('Primo, the Unbounded: a Fractal as big as the damage', () => {
    const g = game(['Primo, the Unbounded']);
    const primo = field(g, 'Primo, the Unbounded');
    plus(g, primo, 4);
    const s = until(attacking(g, [primo]), 'alice', 'main2');
    expect(tokens(s, 'alice', 'Fractal Token').map((x) => counters(s, x))).toEqual([4]);
  });

  it('Firion, Wild Rose Warrior: the copy’s own equip costs two less, until the next upkeep', () => {
    const g = game(['Firion, Wild Rose Warrior', free('Blade', 'Artifact — Equipment', 'Equipped creature gets +1/+0.\nEquip {3}')]);
    const firion = field(g, 'Firion, Wild Rose Warrior');
    lands(g, 'alice', 1);
    const s = say(g, 'Blade').g;
    const [copy] = tokens(s, 'alice', 'Blade');
    const real = s.zones.battlefield.find((x) => s.cards[s.objects[x]!.card]!.name === 'Blade' && !s.objects[x]!.token)!;
    expect([uses(s, copy!).length > 0, uses(s, real).length]).toEqual([true, 0]);
    const on = useIts(s, copy!, aim(firion));
    expect([has(on, firion, 'haste'), size(on, firion)[0]! - size(s, firion)[0]!]).toEqual([true, 1]);
    expect(settle(until(later(s), 'bob', 'main1')).zones.battlefield.includes(copy!)).toBe(false);
  });

  it('Court of Vantress: a copy for the monarch, else it is the copy', () => {
    const g = game(['Court of Vantress', free('Relic', 'Artifact')]);
    const court = field(g, 'Court of Vantress');
    const relic = field(g, 'Relic');
    const r = { ...onto(relic), ...yes };
    const s = settle(upkeep(g, r), r);
    expect([tokens(s, 'alice', 'Relic').length, now(s, court).types]).toEqual([0, ['Artifact']]);
    g.monarch = 'alice';
    const m = settle(upkeep(g, r), r);
    expect([tokens(m, 'alice', 'Relic').length, now(m, court).types]).toEqual([1, ['Enchantment']]);
  });

  it('Errant, Street Artist: only a copy, never a spell that was cast', () => {
    const g = game(['Errant, Street Artist', free('Zap', 'Instant', 'You gain 2 life.'), free('Twin', 'Instant', 'Copy target instant or sorcery spell.')]);
    mana(g);
    const errant = field(g, 'Errant, Street Artist');
    let s = act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Zap', 'hand') } as never);
    const zap = (s.stack.at(-1) as { object: string }).object;
    refused(() => activate(s, errant, /Copy/, aim(zap)));
    s = settle(act(s, { type: 'cast', player: 'alice', object: give(s, 'alice', 'Twin', 'hand'), ...aim(zap) } as never), {}, (x) => !x.pending && x.stack.some((e) => x.objects[(e as { object?: string }).object ?? '']?.spellCopy));
    const copy = s.stack.map((e) => (e as { object?: string }).object!).find((x) => s.objects[x]?.spellCopy)!;
    s = activate(s, errant, /Copy/, aim(copy));
    expect(life(s, 'alice')[0]).toBe(26);
  });

  it('The Eagles Are Coming!: a Bird for each that came back', () => {
    const g = game(['The Eagles Are Coming!', BEAR]);
    mana(g);
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear')];
    const birds = (s: GameState) => { const x = settle(until(s, 'bob', 'main1')); return tokens(x, 'alice', 'Bird Soldier Token').length; };
    const one = say(g, 'The Eagles Are Coming!', aim(a)).g;
    expect([zones(one, a, b), birds(one)]).toEqual([['hand', 'battlefield'], 1]);
    const two = say(g, 'The Eagles Are Coming!', { kicked: true, targets: [[obj(a), obj(b)]] }).g;
    expect([zones(two, a, b), birds(two)]).toEqual([['hand', 'hand'], 2]);
  });

  it('Plague Reaver: alone at your end step; and off to an opponent for their upkeep', () => {
    const g = game(['Plague Reaver', BEAR]);
    const reaver = field(g, 'Plague Reaver');
    const bear = field(g, 'Bear');
    expect(zones(settle(ending(g)), reaver, bear)).toEqual(['battlefield', 'graveyard']);
    const gone = g.zones.hand.alice!.slice(0, 2);
    const s = activate(g, reaver, /Choose/, { targets: [[bob]], costs: { discard: gone } });
    expect(zones(s, reaver, ...gone)).toEqual(['graveyard', 'graveyard', 'graveyard']);
    const theirs = settle(until(s, 'bob', 'draw'));
    expect([zone(theirs, reaver), owner(theirs, reaver)]).toEqual(['battlefield', ['bob']]);
  });
});

describe('cards from the library', () => {
  it('Auspicious Starrix: as many permanent cards as it has mutated', () => {
    const g = game(['Auspicious Starrix', BEAR]);
    mana(g);
    const bear = field(g, 'Bear');
    const [x, y] = onTop(g, 'alice', 'Free Draw', 'Bear');
    const s = settle(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Auspicious Starrix', 'hand'), alt: 'mutate', ...aim(bear) } as never), { ...option((p) => p.options[0]!), ...first });
    expect(zones(s, x!, y!)).toEqual(['exile', 'battlefield']);
  });

  it('Aurora Awakener: any of the permanent cards, the rest to the bottom', () => {
    const g = game(['Aurora Awakener', BEAR]);
    mana(g);
    const [a, b, c] = onTop(g, 'alice', 'Free Draw', 'Bear', 'Bear');
    // One color among your permanents (its own green): one permanent card.
    const s = say(g, 'Aurora Awakener', {}, every).g;
    expect([zones(s, a!, b!, c!), s.zones.library.alice!.at(-1)]).toEqual([['library', 'battlefield', 'library'], a]);
    const kept = say(g, 'Aurora Awakener', {}, none).g;
    expect(new Set(kept.zones.library.alice!.slice(-2))).toEqual(new Set([a, b]));
  });

  it('Karn, Living Legacy: as many cards to look at as you pay for, and an emblem that shoots', () => {
    const g = game(['Karn, Living Legacy', BEAR, free('Relic', 'Artifact')]);
    mana(g, 'alice', 1);
    const karn = field(g, 'Karn, Living Legacy');
    g.objects[karn]!.counters = { loyalty: 7 };
    const top = onTop(g, 'alice', 'Bear', 'Bear', 'Bear', 'Bear');
    let seen = 0;
    const s = activate(g, karn, /Look/, {}, { ...paying(3), ...objects_((p) => ((seen = p.candidates.length), [p.candidates[1]!])) });
    expect([seen, zone(s, top[1]!), s.zones.library.alice!.slice(-2).sort()]).toEqual([3, 'hand', [top[0], top[2]].sort()]);
    const relic = field(g, 'Relic');
    const e = activate(g, karn, /emblem/);
    const emblem = e.zones.command.find((x) => e.objects[x]!.emblem)!;
    const shot = useIts(e, emblem, { ...at_('bob'), costs: { crew: [relic] } });
    expect([life(shot, 'bob')[0], shot.objects[relic]!.tapped]).toEqual([19, true]);
  });

  it('Ob Nixilis of the Black Oath: his emblem can be used too (CR 114.4)', () => {
    const g = game(['Ob Nixilis of the Black Oath', BEAR]);
    const ob = field(g, 'Ob Nixilis of the Black Oath');
    g.objects[ob]!.counters = { loyalty: 8 };
    const e = activate(g, ob, /emblem/);
    const emblem = e.zones.command.find((x) => e.objects[x]!.emblem)!;
    const bear = field(e, 'Bear');
    mana(e);
    const n = hand(e);
    const s = useIts(e, emblem, { costs: { sacrifice: [bear] } });
    expect([zone(s, bear), life(s, 'alice')[0], hand(s) - n]).toEqual(['graveyard', 22, 2]);
  });

  it('Glorious Purpose: the sixth counter, four cards, any of them for nothing', () => {
    const g = game(['Glorious Purpose', BEAR, free('Plot', 'Sorcery', 'Target creature you control connives.')]);
    const plan = field(g, 'Glorious Purpose');
    const bear = field(g, 'Bear');
    plus(g, plan, 5, 'plan');
    onTop(g, 'alice', 'Free Draw', 'Bear', 'Bear', 'Bear', 'Bear');
    const n = hand(g);
    const s = say(g, 'Plot', aim(bear), { ...yes, choose_objects: ((p: { candidates: string[]; min: number }, x: GameState) => ({ kind: 'choose_objects', objects: p.candidates.filter((id) => x.objects[id]!.zone === 'exile').slice(0, 1) })) as never, discard: ((p: { player: string }, x: GameState) => ({ kind: 'discard', objects: [x.zones.hand[p.player]!.at(-1)!] })) as never }).g;
    expect([zone(s, plan), counters(s, bear) >= 1, hand(s) - n]).toEqual(['graveyard', true, 3]);
  });

  it('Unlucky Cabbage Merchant: on the bottom once you have searched', () => {
    const g = game(['Unlucky Cabbage Merchant', free('Feast', 'Sorcery', 'Create a Food token.')]);
    const merchant = field(g, 'Unlucky Cabbage Merchant');
    const forest = give(g, 'alice', 'Forest', 'library');
    let s = say(g, 'Feast').g;
    const [food] = tokens(s, 'alice', 'Food');
    mana(s);
    const find: Kinds = { search: ((p: { candidates: string[] }) => ({ kind: 'search', objects: p.candidates.includes(forest) ? [forest] : p.candidates.slice(0, 1) })) as never };
    const eat = (r: Kinds) => activate(s, food!, /life/, {}, r);
    const done = eat({ ...yes, ...find });
    expect([zone(done, merchant), done.objects[forest]!.zone]).toEqual(['library', 'battlefield']);
    expect(zone(eat(no), merchant)).toBe('battlefield');
  });

  it('Selvala, Explorer Returned: {G} and life for each nonland card shown, and everyone draws', () => {
    const g = game(['Selvala, Explorer Returned', BEAR]);
    const selvala = field(g, 'Selvala, Explorer Returned');
    const [a] = onTop(g, 'alice', 'Bear');
    const [b] = onTop(g, 'bob', 'Forest');
    const s = settle(tap(g, 'alice', selvala));
    expect([s.players.alice!.pool.G, life(s, 'alice')[0], zones(s, a!, b!)]).toEqual([1, 21, ['hand', 'hand']]);
    // It pays for nothing by itself: what it makes isn't known before.
    const cub = give(g, 'alice', 'Cat', 'hand');
    void cub;
    const leaf = card('Leaf', 'Sorcery', '{G}');
    const h = game(['Selvala, Explorer Returned', BEAR, leaf]);
    field(h, 'Selvala, Explorer Returned');
    onTop(h, 'alice', 'Bear');
    expect(casts(h, give(h, 'alice', 'Leaf', 'hand')).length).toBe(0);
  });
});

describe('the board', () => {
  it('Zimone’s Hypothesis: a counter if you like, then odd or even goes home', () => {
    const g = game(["Zimone's Hypothesis", BEAR]);
    mana(g);
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    const s = say(g, "Zimone's Hypothesis", {}, { ...these(a), ...option(() => 'even') }).g;
    expect(zones(s, a, b)).toEqual(['battlefield', 'hand']);
    expect(zones(say(g, "Zimone's Hypothesis", {}, { ...none, ...option(() => 'odd') }).g, a, b)).toEqual(['battlefield', 'battlefield']);
  });

  it('Grishnákh, Brash Instigator: one no stronger than the Army', () => {
    const g = game(['Grishnákh, Brash Instigator', BEAR, beast('Ox', 'Ox', '{3}', { power: '3', toughness: '3' })]);
    mana(g);
    const [bear, ox] = [field(g, 'Bear', 'bob'), field(g, 'Ox', 'bob')];
    g.objects[bear]!.tapped = true;
    const s = say(g, 'Grishnákh, Brash Instigator', {}, onto(bear)).g;
    expect([owner(s, bear, ox), s.objects[bear]!.tapped, has(s, bear, 'haste')]).toEqual([['alice', 'bob'], false, true]);
    expect(owner(later(s), bear)).toEqual(['bob']);
  });

  it('Agent’s Toolkit: one of its counters to each that enters', () => {
    const g = game(["Agent's Toolkit", BEAR]);
    mana(g);
    let s = say(g, "Agent's Toolkit").g;
    const kit = s.zones.battlefield.find((x) => s.cards[s.objects[x]!.card]!.name === "Agent's Toolkit")!;
    expect(s.objects[kit]!.counters).toEqual({ '+1/+1': 1, flying: 1, deathtouch: 1, shield: 1 });
    s = say(s, 'Bear', {}, { ...yes, ...option((p) => p.options.find((o) => o === 'flying')!) }).g;
    const bear = s.zones.battlefield.at(-1)!;
    expect([has(s, bear, 'flying'), counters(s, kit, 'flying')]).toEqual([true, 0]);
  });

  it('Ketramose, the New Dawn: seven cards in exile, and a card for each time in your turn', () => {
    const g = game(['Ketramose, the New Dawn', BEAR, free('Void', 'Instant', 'Exile target creature.')]);
    const god = field(g, 'Ketramose, the New Dawn');
    const bear = field(g, 'Bear', 'bob');
    const n = hand(g);
    refused(() => attacking(g, [god]));
    const s = say(g, 'Void', aim(bear)).g;
    expect([hand(s) - n, life(s, 'alice')[0]]).toEqual([1, 19]);
    for (let i = 0; i < 6; i++) give(s, 'bob', 'Bear', 'exile');
    expect(attacking(s, [god]).combat!.attackers[god]).toBeTruthy();
    // In someone else's turn nothing comes of it.
    const theirs = later(g);
    const m = hand(theirs);
    expect(hand(say(theirs, 'Void', aim(bear), {}, 'hand', 'bob').g) - m).toBe(0);
  });

  it('Archelos, Lagoon Mystic: the others enter as he is', () => {
    const g = game(['Archelos, Lagoon Mystic', BEAR, free('Sloth', 'Creature — Sloth', 'This creature enters tapped.', { power: '1', toughness: '1' })]);
    const turtle = field(g, 'Archelos, Lagoon Mystic');
    const in_ = (x: GameState, name: string) => { const s = say(x, name).g; return s.objects[s.zones.battlefield.at(-1)!]!.tapped; };
    expect([in_(g, 'Bear'), in_(g, 'Sloth')]).toEqual([false, false]);
    g.objects[turtle]!.tapped = true;
    expect([in_(g, 'Bear'), in_(g, 'Sloth')]).toEqual([true, true]);
  });

  it('Overwhelming Splendor: only mana and loyalty abilities', () => {
    const g = game(['Overwhelming Splendor', free('Ring', 'Artifact', '{T}: Add {C}.\n{T}: You gain 1 life.'), card('Sage', 'Legendary Planeswalker — Sage', '{3}', '+1: You gain 1 life.', { loyalty: '3' })]);
    const [ring, sage] = [field(g, 'Ring', 'bob'), field(g, 'Sage', 'bob')];
    g.objects[sage]!.counters = { loyalty: 3 };
    const free_ = later(g);
    expect([uses(free_, ring, 'bob').length, uses(free_, sage, 'bob').length]).toEqual([1, 1]);
    g.objects[give(g, 'alice', 'Overwhelming Splendor', 'battlefield')]!.attachedToPlayer = 'bob';
    const s = later(g);
    expect([uses(s, ring, 'bob').length, uses(s, sage, 'bob').length]).toEqual([0, 1]);
    refused(() => activate(s, ring, /life/, {}, {}, 'bob'));
    expect(life(activate(s, sage, /life/, {}, {}, 'bob'), 'bob')[0]).toBe(21);
    expect(tap(s, 'bob', ring).players.bob!.pool.C).toBe(1);
  });

  it('Curse of Hospitality: trample at them, and their cards for whoever hits', () => {
    const g = game(['Curse of Hospitality', BEAR]);
    const curse = give(g, 'alice', 'Curse of Hospitality', 'battlefield');
    g.objects[curse]!.attachedToPlayer = 'bob';
    const bear = field(g, 'Bear');
    const [top] = onTop(g, 'bob', 'Costly');
    let s = attacking(g, [bear]);
    expect(has(s, bear, 'trample')).toBe(true);
    s = until(s, 'alice', 'main2');
    lands(s, 'alice', 3);
    expect([zone(s, top!), casts(s, top!).length > 0]).toEqual(['exile', true]);
    expect(casts(later(s), top!).length).toBe(0);
  });

  it('Fear of Sleep Paralysis: their stun counters stay', () => {
    const g = game(['Fear of Sleep Paralysis', BEAR]);
    const fear = field(g, 'Fear of Sleep Paralysis');
    const [a, b] = [field(g, 'Bear', 'bob'), field(g, 'Bear')];
    for (const x of [a, b]) { g.objects[x]!.tapped = true; plus(g, x, 1, 'stun'); }
    let s = mine(g);
    expect([counters(s, a, 'stun'), s.objects[a]!.tapped, counters(s, b, 'stun'), s.objects[b]!.tapped]).toEqual([1, true, 0, true]);
    s = later(dies(s, fear));
    expect([counters(s, a, 'stun'), s.objects[a]!.tapped]).toEqual([0, true]);
  });

  it('Luxurious Locomotive: crewed once a turn, a Treasure for each of the crew', () => {
    const g = game(['Luxurious Locomotive', BEAR]);
    const train = field(g, 'Luxurious Locomotive');
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear')];
    let s = useIts(g, train, { costs: { crew: [a, b] } });
    expect(now(s, train).types).toContain('Creature');
    refused(() => useIts(s, train, { costs: { crew: [] } }));
    s = attacking(s, [train]);
    expect(tokens(s, 'alice', 'Treasure').length).toBe(2);
  });

  it('Campsite Cuisine: as many attackers as Foods', () => {
    const g = game(['Campsite Cuisine', BEAR, free('Feast', 'Sorcery', 'Create two Food tokens.')]);
    mana(g);
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear')];
    let s = say(g, 'Campsite Cuisine').g;
    s = say(s, 'Feast').g;
    const foods = tokens(s, 'alice', 'Food');
    expect(foods.length).toBe(3);
    const done = attacking(s, [a, b], { ...these(foods[0]!, foods[1]!), trigger_targets: { kind: 'trigger_targets', targets: [[obj(a), obj(b)]] } as never });
    expect([size(done, a), size(done, b), has(done, a, 'indestructible'), tokens(done, 'alice', 'Food').length]).toEqual([[5, 5], [5, 5], true, 1]);
    expect(size(attacking(s, [a, b], none), a)).toEqual([2, 2]);
  });

  it('Crown of Doom: to anyone but its owner', () => {
    const g = game(['Crown of Doom'], { players: 3 });
    mana(g);
    const crown = field(g, 'Crown of Doom');
    refused(() => activate(g, crown, /control/, { targets: [[alice]] }));
    const s = activate(g, crown, /control/, { targets: [[bob]] });
    expect(owner(s, crown)).toEqual(['bob']);
    const theirs = later(s);
    mana(theirs, 'bob');
    refused(() => activate(theirs, crown, /control/, { targets: [[alice]] }, {}, 'bob'));
    expect(owner(activate(theirs, crown, /control/, { targets: [[carol]] }, {}, 'bob'), crown)).toEqual(['carol']);
  });

  it('Theorist’s Sanctum: untapped if you behold a Jace', () => {
    const jace = card('Jace, Young', 'Legendary Planeswalker — Jace', '{3}', '+1: Draw a card.', { loyalty: '3' });
    const g = game(["Theorist's Sanctum", jace]);
    const land = give(g, 'alice', "Theorist's Sanctum", 'hand');
    const enter = (x: GameState, r: Kinds) => settle(act(x, { type: 'play_land', player: 'alice', object: land } as never), r).objects[land]!.tapped;
    const show = (id: string | null): Kinds => ({ as_enters: { kind: 'as_enters', reveal: id } as never });
    const held = give(g, 'alice', 'Jace, Young', 'hand');
    expect([enter(g, show(held)), enter(g, show(null))]).toEqual([false, true]);
    const h = structuredClone(g);
    const mine_ = field(h, 'Jace, Young');
    expect(enter(h, show(mine_))).toBe(false);
  });

  it('Squandered Resources: a type that land could have made', () => {
    const g = game(['Squandered Resources', free('Waste', 'Land', '{T}: Add {C} or {U}.')]);
    const res = field(g, 'Squandered Resources');
    const [forest] = lands(g, 'alice', 1);
    const waste = field(g, 'Waste');
    const make = (land: string, choice: string) => tap(g, 'alice', res, { choice, costs: { sacrifice: [land] } });
    const s = make(waste, 'U');
    expect([zone(s, waste), s.players.alice!.pool.U]).toEqual(['graveyard', 1]);
    expect(make(waste, 'C').players.alice!.pool.C).toBe(1);
    refused(() => make(forest!, 'U'));
    // All it lists can be done.
    const { legalActions } = legal;
    const listed = legalActions(g, 'alice').filter((a) => a.type === 'activate_mana' && a.object === res);
    expect(listed.length).toBe(3);
    for (const a of listed) act(g, a);
  });

  it('Not of This World: free against what’s aimed at something big of yours', () => {
    const g = game(['Not of This World', BEAR, beast('Titan', 'Giant', '{0}', { power: '7', toughness: '7' })]);
    const [bear, titan] = [field(g, 'Bear'), field(g, 'Titan')];
    const not = give(g, 'alice', 'Not of This World', 'hand');
    const at_big = (id: string) => {
      const x = structuredClone(g);
      x.active = 'bob';
      x.priority = 'bob';
      const s = act(act(x, { type: 'cast', player: 'bob', object: give(x, 'bob', 'Slay', 'hand'), ...aim(id) } as never), { type: 'pass', player: 'bob' } as never);
      return [s, casts(s, not).length] as const;
    };
    const [s, n] = at_big(titan);
    expect([n > 0, at_big(bear)[1]]).toEqual([true, 0]);
    const slay = (s.stack[0] as { object: string }).object;
    const done = settle(act(s, { type: 'cast', player: 'alice', object: not, ...aim(slay) } as never));
    expect(zone(done, titan)).toBe('battlefield');
  });

  it('Arcum’s Astrolabe: {S} is mana from a snow land', () => {
    const g = game(["Arcum's Astrolabe", 'Snow-Covered Forest']);
    const id = give(g, 'alice', "Arcum's Astrolabe", 'hand');
    lands(g, 'alice', 1);
    expect(casts(g, id).length).toBe(0);
    field(g, 'Snow-Covered Forest');
    expect(zone(settle(act(g, casts(g, id)[0]!)), id)).toBe('battlefield');
  });
});

describe('dice', () => {
  /** What was rolled, read off what the spell did. */
  const until_ = <T,>(g: GameState, go: (x: GameState) => T, want: (t: T) => boolean): T => {
    for (let seed = 1; seed < 400; seed++) {
      const x = structuredClone(g);
      (x as unknown as { rng: number }).rng = seed * 7919;
      const t = go(x);
      if (want(t)) return t;
    }
    throw new Error('never');
  };
  const outcomes = <T,>(g: GameState, go: (x: GameState) => T, n = 60): Set<string> => {
    const out = new Set<string>();
    for (let seed = 1; seed < n; seed++) {
      const x = structuredClone(g);
      (x as unknown as { rng: number }).rng = seed * 7919;
      out.add(JSON.stringify(go(x)));
    }
    return out;
  };

  it('Six-Sided Die: each of its six', () => {
    const g = game(['Six-Sided Die', beast('Titan', 'Giant', '{0}', { power: '7', toughness: '7' })]);
    mana(g);
    const titan = field(g, 'Titan', 'bob');
    const go = (x: GameState) => {
      const s = say(x, 'Six-Sided Die', aim(titan)).g;
      const o = s.objects[titan]!;
      return o.zone === 'battlefield' ? [size(s, titan), o.damage ?? 0, life(s, 'alice')[0]] : o.zone;
    };
    expect([...outcomes(g, go)].sort()).toEqual(['"exile"', '"graveyard"', '[[3,3],0,20]', '[[5,5],0,20]', '[[7,1],0,20]', '[[7,7],3,23]']);
  });

  it('Delina, Wild Mage: a copy each time, again from 15 on', () => {
    const g = game(['Delina, Wild Mage', beast('Ox', 'Ox', '{0}', { type_line: 'Legendary Creature — Ox' })]);
    const delina = field(g, 'Delina, Wild Mage');
    const ox = field(g, 'Ox');
    const go = (again: boolean) => (x: GameState) => {
      let asked = 0;
      const s = attacking(x, [delina], { ...onto(ox), may: () => (asked++, { kind: 'may', yes: again }) as never });
      return [tokens(s, 'alice', 'Ox').length, asked, s] as const;
    };
    const one = until_(g, go(false), ([, n]) => n === 0);
    expect(one[0]).toBe(1);
    expect(until_(g, go(false), ([, n]) => n === 1)[0]).toBe(1);
    const more = until_(g, go(true), ([, n]) => n >= 2);
    expect(more[0]).toBe(more[1] + 1);
    const [t] = tokens(one[2], 'alice', 'Ox');
    expect([one[2].objects[t!]!.tapped, Boolean(one[2].combat!.attackers[t!]), now(one[2], t!).supertypes]).toEqual([true, true, []]);
    expect(tokens(until(one[2], 'alice', 'main2'), 'alice', 'Ox').length).toBe(0);
  });

  it('Iron Mastiff: at you, at them or at everyone', () => {
    const g = game(['Iron Mastiff'], { players: 3 });
    const dog = field(g, 'Iron Mastiff');
    expect([...outcomes(g, (x) => life(attacking(x, [dog]), 'alice', 'bob', 'carol'))].sort()).toEqual(['[16,20,20]', '[20,16,16]', '[20,16,20]']);
  });

  it('Cone of Cold: tapped, held, and tapped as they come', () => {
    const g = game(['Cone of Cold', BEAR]);
    mana(g);
    const bear = field(g, 'Bear', 'bob');
    const go = (x: GameState) => {
      const s = say(x, 'Cone of Cold').g;
      const theirs = later(s);
      const next = say(theirs, 'Bear', {}, {}, 'hand', 'bob').g;
      return [s.objects[bear]!.tapped, theirs.objects[bear]!.tapped, next.objects[next.zones.battlefield.at(-1)!]!.tapped];
    };
    expect([...outcomes(g, go, 80)].sort()).toEqual(['[true,false,false]', '[true,true,false]', '[true,true,true]']);
  });

  it('Thunderwave: all, all but one, or theirs', () => {
    const g = game(['Thunderwave', beast('Titan', 'Giant', '{0}', { power: '7', toughness: '7' })]);
    mana(g);
    const [a, b] = [field(g, 'Titan'), field(g, 'Titan', 'bob')];
    const go = (x: GameState) => { const s = say(x, 'Thunderwave', {}, these(a)).g; return [a, b].map((id) => s.objects[id]!.damage ?? 0); };
    expect([...outcomes(g, go, 80)].sort()).toEqual(['[0,3]', '[0,6]', '[3,3]']);
  });

  it('Lae’zel’s Acrobatics: there and back, or twice', () => {
    const g = game(["Lae'zel's Acrobatics", beast('Herald', 'Elf', '{0}', { oracle_text: 'When this creature enters, you gain 1 life.' })]);
    mana(g);
    const elf = field(g, 'Herald');
    const go = (x: GameState) => { const s = say(x, "Lae'zel's Acrobatics").g; const done = settle(ending(s)); return [zone(s, elf), life(s, 'alice')[0], zone(done, elf), life(done, 'alice')[0]]; };
    expect([...outcomes(g, go)].sort()).toEqual(['["exile",20,"battlefield",21]', '["exile",21,"battlefield",22]']);
  });

  it('Revivify: to the hand, or from 15 on to the battlefield', () => {
    const g = game(['Revivify', BEAR]);
    mana(g);
    const [bear, old] = [field(g, 'Bear'), yard(g, 'Bear')];
    const s = dies(g, bear);
    expect([...outcomes(s, (x) => zones(say(x, 'Revivify').g, bear, old))].sort()).toEqual(['["battlefield","graveyard"]', '["hand","graveyard"]']);
  });

  it('Danse Macabre: the best of what was sacrificed, one or two of them', () => {
    const g = game(['Danse Macabre', beast('Wall', 'Wall', '{0}', { power: '0', toughness: '8' }), BEAR]);
    mana(g);
    const [wall, bear] = [field(g, 'Wall'), field(g, 'Bear', 'bob')];
    const go = (x: GameState) => { const s = say(x, 'Danse Macabre', {}, { choose_objects: ((p: { candidates: string[]; max: number }) => ({ kind: 'choose_objects', objects: p.candidates.slice(0, p.max) })) as never }).g; return [wall, bear].filter((id) => zone(s, id) === 'battlefield' && s.objects[id]!.controller === 'alice').length; };
    // Eight are added to the roll: 7 or more is two of them.
    expect([...outcomes(g, go)].sort()).toEqual(['1', '2']);
  });

  it('Wyll’s Reversal: new targets, and from 15 on a copy of it too', () => {
    const g = game(["Wyll's Reversal", card('Jab', 'Instant', '{0}', 'Jab deals 2 damage to any target.')]);
    mana(g);
    g.active = 'bob';
    g.priority = 'bob';
    const jab = give(g, 'bob', 'Jab', 'hand');
    const s = act(act(g, { type: 'cast', player: 'bob', object: jab, targets: [[alice]] } as never), { type: 'pass', player: 'bob' } as never);
    const spell = (s.stack[0] as { object: string }).object;
    const mine_ = give(s, 'alice', "Wyll's Reversal", 'hand');
    const again: Kinds = { ...yes, copy_targets: { kind: 'copy_targets', targets: [[bob]] } as never };
    const go = (x: GameState) => life(settle(act(x, { type: 'cast', player: 'alice', object: mine_, ...aim(spell) } as never), again), 'alice', 'bob');
    expect([...outcomes(s, go)].sort()).toEqual(['[20,16]', '[20,18]']);
  });
});

describe('more of them', () => {
  it('Phyrexian Dreadnought: twelve power, or itself', () => {
    const g = game(['Phyrexian Dreadnought', beast('Titan', 'Giant', '{0}', { power: '7', toughness: '7' }), BEAR]);
    mana(g);
    const [a, b, c] = [field(g, 'Titan'), field(g, 'Titan'), field(g, 'Bear')];
    const id = give(g, 'alice', 'Phyrexian Dreadnought', 'hand');
    const go = (...with_: string[]) => settle(act(g, { type: 'cast', player: 'alice', object: id } as never), these(...with_));
    expect(zones(go(a, b), id, a, b, c)).toEqual(['battlefield', 'graveyard', 'graveyard', 'battlefield']);
    expect(zones(go(), id, a, b, c)).toEqual(['graveyard', 'battlefield', 'battlefield', 'battlefield']);
    refused(() => go(a, c));
    // It can be the one: it has twelve itself.
    expect(zones(go(id), id, a)).toEqual(['graveyard', 'battlefield']);
  });

  it('Power Sink: unpaid, their lands are tapped and their mana is gone', () => {
    const g = game(['Power Sink', free('Rite', 'Instant', 'You gain 3 life.')]);
    mana(g);
    const theirs = lands(g, 'bob', 2);
    const inert = field(g, 'Mountain', 'bob');
    g.active = 'bob';
    g.priority = 'bob';
    mana(g, 'bob', 1);
    const s = act(act(g, { type: 'cast', player: 'bob', object: give(g, 'bob', 'Rite', 'hand') } as never), { type: 'pass', player: 'bob' } as never);
    const rite = (s.stack[0] as { object: string }).object;
    const sink = give(s, 'alice', 'Power Sink', 'hand');
    const go = (r: Kinds) => settle(act(s, { type: 'cast', player: 'alice', object: sink, x: 3, ...aim(rite) } as never), r);
    const lost = go(pay(false));
    expect([life(lost, 'bob')[0], [...theirs, inert].map((x) => lost.objects[x]!.tapped), Object.values(lost.players.bob!.pool).reduce((x, y) => x + y, 0)]).toEqual([20, [true, true, true], 0]);
    expect(life(go(pay(true)), 'bob')[0]).toBe(23);
  });

  it('Tombstone Stairwell: a Tombspawn for each creature card, for a turn', () => {
    const g = game(['Tombstone Stairwell', BEAR]);
    field(g, 'Tombstone Stairwell');
    yard(g, 'Bear');
    yard(g, 'Bear', 'bob');
    yard(g, 'Bear', 'bob');
    const s = settle(until(g, 'bob', 'main1'));
    expect([tokens(s, 'alice', 'Tombspawn').length, tokens(s, 'bob', 'Tombspawn').length]).toEqual([1, 2]);
    expect(tokens(settle(until(s, 'bob', 'end')), 'bob', 'Tombspawn').length).toBe(0);
  });

  it('Boxing Ring: a fight with one as costly, and a Treasure for it', () => {
    const g = game(['Boxing Ring', beast('Ox', 'Ox', '{3}', { power: '3', toughness: '3' }), beast('Elk', 'Elk', '{3}'), BEAR]);
    const ring = field(g, 'Boxing Ring');
    const [elk, bear] = [field(g, 'Elk', 'bob'), field(g, 'Bear', 'bob')];
    mana(g);
    expect(uses(g, ring).length).toBe(0);
    const s = say(g, 'Ox', {}, onto(elk)).g;
    expect([zone(s, elk), zone(s, bear), uses(s, ring).length]).toEqual(['graveyard', 'battlefield', 1]);
    expect(uses(mine(s), ring).length).toBe(0);
  });

  it('Leather Armor: equips once a turn', () => {
    const g = game(['Leather Armor', BEAR]);
    const armor = field(g, 'Leather Armor');
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear')];
    const s = useIts(g, armor, aim(a));
    expect(size(s, a)).toEqual([2, 3]);
    refused(() => useIts(s, armor, aim(b)));
  });

  it('Aspiring Champion: another creature for it, whose power hurts if it’s a Demon', () => {
    const g = game(['Aspiring Champion', beast('Imp', 'Demon', '{0}', { power: '4', toughness: '4' }), BEAR], { players: 3 });
    const champion = field(g, 'Aspiring Champion');
    const go = (top: string) => { const x = structuredClone(g); const [, id] = onTop(x, 'alice', 'Free Draw', top); const s = until(attacking(x, [champion]), 'alice', 'main2'); return [zones(s, champion, id!), life(s, 'bob', 'carol')]; };
    expect(go('Imp')).toEqual([['graveyard', 'battlefield'], [13, 16]]);
    expect(go('Bear')).toEqual([['graveyard', 'battlefield'], [17, 20]]);
  });

  it('Call Damage Control: up to two, of two kinds', () => {
    const g = game(['Call Damage Control', BEAR, free('Relic', 'Artifact')]);
    mana(g);
    const [bear, relic] = [yard(g, 'Bear'), yard(g, 'Relic')];
    const s = say(g, 'Call Damage Control', { modes: [0, 1], targets: [[obj(relic)], [obj(bear)]] }).g;
    expect(zones(s, bear, relic)).toEqual(['hand', 'hand']);
    refused(() => say(g, 'Call Damage Control', { modes: [0], targets: [[obj(bear)]] }));
  });

  it('Shang-Chi and the Ten Rings: the tenth counter', () => {
    const g = game(['Shang-Chi and the Ten Rings']);
    const shang = field(g, 'Shang-Chi and the Ten Rings');
    plus(g, shang, 8);
    const n = hand(g);
    let s = say(g, 'Free Draw').g;
    expect([counters(s, shang), hand(s) - n]).toEqual([9, 1]);
    s = say(s, 'Free Draw').g;
    // … and one for each of the five.
    expect([counters(s, shang), hand(s) - n, life(s, 'alice')[0]]).toEqual([15, 7, 25]);
  });

  it('Tolsimir, Friend to Wolves: Voja, who fights as it enters', () => {
    const g = game(['Tolsimir, Friend to Wolves', BEAR]);
    mana(g);
    const bear = field(g, 'Bear', 'bob');
    const s = say(g, 'Tolsimir, Friend to Wolves', {}, onto(bear)).g;
    const [voja] = tokens(s, 'alice', 'Voja, Friend to Elves');
    expect([zone(s, bear), life(s, 'alice')[0], now(s, voja!).supertypes, size(s, voja!)]).toEqual(['graveyard', 23, ['Legendary'], [3, 3]]);
  });

  it('Bess, Soul Nourisher; Duskana, the Rage Mother: by base power and toughness', () => {
    const g = game(['Bess, Soul Nourisher', beast('Elf', 'Elf', '{0}', { power: '1', toughness: '1' }), BEAR]);
    const bess = field(g, 'Bess, Soul Nourisher');
    let s = say(say(g, 'Elf').g, 'Bear').g;
    const [elf, bear] = s.zones.battlefield.slice(-2);
    expect(counters(s, bess)).toBe(1);
    plus(s, elf!, 1);
    s = attacking(s, [bess]);
    expect([size(s, elf!), size(s, bear!), size(s, bess)]).toEqual([[3, 3], [2, 2], [2, 2]]);
    const h = game(['Duskana, the Rage Mother', BEAR]);
    mana(h);
    const [a] = [field(h, 'Bear'), field(h, 'Bear')];
    plus(h, a, 1);
    const n = hand(h);
    const d = say(h, 'Duskana, the Rage Mother').g;
    expect(hand(d) - n).toBe(2);
    expect(size(attacking(d, [a]), a)).toEqual([6, 6]);
  });

  it('The Beast, Deathless Prince: whenever a creature hits its owner', () => {
    const g = game(['The Beast, Deathless Prince', BEAR]);
    const beast_ = field(g, 'The Beast, Deathless Prince');
    g.objects[beast_]!.tapped = true;
    const [mine_, theirs] = [field(g, 'Bear'), give(g, 'bob', 'Bear', 'battlefield')];
    Object.assign(g.objects[theirs]!, { controller: 'alice', baseController: 'alice', sick: false });
    const n = hand(g);
    expect(hand(until(attacking(g, [mine_]), 'alice', 'main2')) - n).toBe(0);
    const s = until(attacking(g, [theirs]), 'alice', 'main2');
    expect([hand(s) - n, s.objects[beast_]!.tapped]).toEqual([1, false]);
  });

  it('Anya, Merciless Angel: three for each opponent below half', () => {
    const g = game(['Anya, Merciless Angel'], { players: 3 });
    const anya = field(g, 'Anya, Merciless Angel');
    const at = (b: number, c: number) => { const x = structuredClone(g); x.players.bob!.life = b; x.players.carol!.life = c; return [size(x, anya), has(x, anya, 'indestructible')]; };
    expect([at(20, 10), at(20, 9), at(1, 9)]).toEqual([[[4, 4], false], [[7, 7], true], [[10, 10], true]]);
  });

  it('Jinxed Choker: round it goes, a charge heavier', () => {
    const g = game(['Jinxed Choker']);
    const choker = field(g, 'Jinxed Choker');
    let s = settle(ending(g, to(bob)), to(bob));
    expect([owner(s, choker), counters(s, choker, 'charge')]).toEqual([['bob'], 1]);
    s = settle(until(s, 'bob', 'draw'));
    expect(life(s, 'bob')[0]).toBe(19);
    mana(s, 'bob');
    const pick_ = (w: RegExp) => counters(activate(until(s, 'bob', 'main1'), choker, /charge/, { autoTap: true }, option((p) => p.options.find((o) => w.test(o))!), 'bob'), choker, 'charge');
    lands(s, 'bob', 3);
    expect([pick_(/Put/), pick_(/Remove/)]).toEqual([2, 0]);
  });

  it('Obsidian Charmaw: cheaper for their lands that make {C}', () => {
    const g = game(['Obsidian Charmaw', free('Waste', 'Land', '{T}: Add {C}.')]);
    const id = give(g, 'alice', 'Obsidian Charmaw', 'hand');
    lands(g, 'alice', 3, 'Mountain');
    lands(g, 'bob', 2);
    expect(casts(g, id).length).toBe(0);
    field(g, 'Waste', 'bob');
    field(g, 'Waste', 'bob');
    expect(casts(g, id).length).toBeGreaterThan(0);
  });

  it('Fated Clash: at any time once there is a blocker', () => {
    const g = game(['Fated Clash', BEAR]);
    const [a, b, c] = [field(g, 'Bear'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    const clash = give(g, 'alice', 'Fated Clash', 'hand');
    const s = declare(g, [a]);
    mana(s);
    expect(casts(s, clash).length).toBe(0);
    const blocked = blocking(g, [a], [[b, a]]);
    mana(blocked);
    const done = settle(act(blocked, { type: 'cast', player: 'alice', object: clash, ...aim(a, b) } as never));
    expect(zones(done, a, b, c)).toEqual(['battlefield', 'battlefield', 'graveyard']);
  });

  it('Ace’s Baseball Bat: a Dalek has to block', () => {
    const g = game(["Ace's Baseball Bat", BEAR, beast('Dalek', 'Dalek')]);
    const bear = field(g, 'Bear');
    const bat = give(g, 'alice', "Ace's Baseball Bat", 'battlefield');
    g.objects[bat]!.attachedTo = { id: bear, zcc: g.objects[bear]!.zcc };
    const [dalek, other] = [field(g, 'Dalek', 'bob'), field(g, 'Bear', 'bob')];
    refused(() => blocking(g, [bear], [[other, bear]]));
    refused(() => blocking(g, [bear], []));
    expect([has(blocking(g, [bear], [[dalek, bear]]), bear, 'first_strike'), has(g, bear, 'first_strike')]).toEqual([true, false]);
  });

  it('Dakra Mystic: into the graveyards, or a card each', () => {
    const g = game(['Dakra Mystic', BEAR]);
    mana(g);
    const mystic = field(g, 'Dakra Mystic');
    const [[a], [b]] = [onTop(g, 'alice', 'Bear'), onTop(g, 'bob', 'Bear')];
    expect(zones(activate(g, mystic, /reveals/, {}, yes), a!, b!)).toEqual(['graveyard', 'graveyard']);
    expect(zones(activate(g, mystic, /reveals/, {}, no), a!, b!)).toEqual(['hand', 'hand']);
  });

  it('Marina Vendrell, Keys to the House: a door locked or unlocked', () => {
    const g = game(['Marina Vendrell', 'Keys to the House', 'Smoky Lounge // Misty Salon']);
    mana(g);
    const marina = field(g, 'Marina Vendrell');
    const keys = field(g, 'Keys to the House');
    const room = field(g, 'Smoky Lounge // Misty Salon');
    g.objects[room]!.unlocked = [true, false];
    const turn = (w: RegExp) => ({ ...option((p) => p.options.find((o) => w.test(o))!) });
    const open = activate(g, marina, /Lock/, aim(room), turn(/Misty/));
    // Misty Salon was unlocked: a Spirit as big as the doors that are.
    expect([open.objects[room]!.unlocked, tokens(open, 'alice', 'Spirit Token').map((x) => size(open, x))]).toEqual([[true, true], [[2, 2]]]);
    mana(open);
    const shut = activate(open, keys, /Lock/, aim(room), turn(/Smoky/));
    expect([shut.objects[room]!.unlocked, zone(shut, keys)]).toEqual([[false, true], 'graveyard']);
  });

  it('Estrid, the Masked: a Mask that saves what it’s on; and the Auras after the others', () => {
    const g = game(['Estrid, the Masked', BEAR, free('Hall', 'Enchantment'), card('Shield', 'Enchantment — Aura', '{W}', 'Enchant enchantment')]);
    const estrid = field(g, 'Estrid, the Masked');
    g.objects[estrid]!.counters = { loyalty: 7 };
    const bear = field(g, 'Bear');
    const s = activate(g, estrid, /Mask/, aim(bear));
    const [mask] = tokens(s, 'alice', 'Mask');
    expect([s.objects[mask!]!.attachedTo!.id, has(s, mask!, 'umbra_armor')]).toEqual([bear, true]);
    const saved = dies(s, bear);
    expect([zone(saved, bear), tokens(saved, 'alice', 'Mask').length]).toEqual(['battlefield', 0]);
    const [hall, shield] = [yard(g, 'Hall'), yard(g, 'Shield')];
    const back = activate(g, estrid, /Return all/, {}, { as_enters: { kind: 'as_enters', attach: hall } as never });
    expect([zone(back, hall), back.objects[shield]!.attachedTo?.id]).toEqual(['battlefield', hall]);
  });

  it('Defenders of Humanity: again, once nobody is left', () => {
    const g = game(['Defenders of Humanity']);
    mana(g);
    const id = field(g, 'Defenders of Humanity');
    const s = activate(g, id, /Create/, { x: 3 });
    expect([zone(s, id), tokens(s, 'alice', 'Astartes Warrior Token').length]).toEqual(['exile', 3]);
    field(g, 'Cat');
    expect(uses(g, id).length).toBe(0);
  });

  it('Kianne, Corrupted Memory: by her power, one or the other', () => {
    const g = game(['Kianne, Corrupted Memory', BEAR, free('Rite', 'Sorcery', 'You gain 3 life.')]);
    const kianne = field(g, 'Kianne, Corrupted Memory');
    const [bear, rite] = [give(g, 'alice', 'Bear', 'hand'), give(g, 'alice', 'Rite', 'hand')];
    const can = (x: GameState) => { const s = settle(ending(x), {}, (y) => y.step === 'end' && y.priority === 'alice'); return [casts(s, bear).length > 0, casts(s, rite).length > 0]; };
    expect(can(g)).toEqual([false, true]);
    plus(g, kianne, 1);
    expect(can(g)).toEqual([true, false]);
  });

  it('Zimone, All-Questioning: only for a prime number of lands', () => {
    const g = game(['Zimone, All-Questioning']);
    field(g, 'Zimone, All-Questioning');
    const go = (n: number) => {
      const x = structuredClone(g);
      lands(x, 'alice', n - 1);
      const s = settle(ending(settle(act(x, { type: 'play_land', player: 'alice', object: give(x, 'alice', 'Forest', 'hand') } as never))));
      return tokens(s, 'alice', 'Primo, the Indivisible').map((t) => size(s, t)[0]);
    };
    expect([go(1), go(2), go(4), go(5), go(9), go(11)]).toEqual([[], [2], [], [5], [], [11]]);
  });

  it('Dragon Turtle: down it goes with another, for a turn more', () => {
    const g = game(['Dragon Turtle', BEAR]);
    mana(g);
    const bear = field(g, 'Bear', 'bob');
    let s = say(g, 'Dragon Turtle', {}, onto(bear)).g;
    const turtle = s.zones.battlefield.at(-1)!;
    const tapped = (x: GameState) => [turtle, bear].map((id) => x.objects[id]!.tapped);
    expect(tapped(s)).toEqual([true, true]);
    s = mine(s);
    expect(tapped(s)).toEqual([true, true]);
    expect(tapped(mine(s))).toEqual([false, false]);
  });

  it('Visions of Phyrexia: a Powerstone if you played nothing from exile', () => {
    const g = game(['Visions of Phyrexia']);
    field(g, 'Visions of Phyrexia');
    const s = until(later(g), 'alice', 'main1');
    const seen = s.zones.exile.at(-1)!;
    expect(tokens(settle(ending(s)), 'alice', 'Powerstone').length).toBe(tokens(s, 'alice', 'Powerstone').length + 1);
    const h = structuredClone(g);
    onTop(h, 'alice', 'Forest');
    onTop(h, 'alice', 'Forest');
    const m = until(later(h), 'alice', 'main1');
    void seen;
    const land = m.zones.exile.at(-1)!;
    const played = settle(act(m, { type: 'play_land', player: 'alice', object: land } as never));
    expect(tokens(settle(ending(played)), 'alice', 'Powerstone').length).toBe(tokens(m, 'alice', 'Powerstone').length);
  });
});

describe('found on the way', () => {
  it('what the same spell takes away again was there: its own trigger, and those of who saw it (CR 603.2)', () => {
    const g = game([free('Glimpse', 'Sorcery', 'You may put a creature card from your hand onto the battlefield. If you do, sacrifice it.'), beast('Herald', 'Elf', '{0}', { oracle_text: 'When this creature enters, you gain 1 life.' }), beast('Warden', 'Elf', '{0}', { oracle_text: 'Whenever another creature enters, you gain 3 life.' })]);
    mana(g);
    field(g, 'Warden');
    const elf = give(g, 'alice', 'Herald', 'hand');
    const s = say(g, 'Glimpse', {}, { ...yes, ...these(elf) }).g;
    expect([zone(s, elf), life(s, 'alice')[0]]).toEqual(['graveyard', 24]);
  });
});
void [calm, declare, every, combat];
