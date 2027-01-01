import { describe, expect, it } from 'vitest';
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

/** The most played cards that were still by hand, tenth round: grammar/garnet.ts. */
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

describe('garnet: abilities of permanents', () => {
  it('Mairsil, the Pretender', () => {
    const DRAW = card('Scribe', 'Creature — Wizard', '{1}', '{1}: You gain 1 life.\n{T}: Add {G}.', { power: '1', toughness: '1' });
    const g = game(['Mairsil, the Pretender', DRAW, BEAR]);
    const scribe = yard(g, 'Scribe');
    const { g: s, id } = say(g, 'Mairsil, the Pretender', {}, these(scribe));
    expect([zone(s, scribe), counters(s, scribe, 'cage')]).toEqual(['exile', 1]);
    mana(s);
    expect(uses(s, id).length).toBe(1);
    const t = useIts(s, id);
    expect([life(t, 'alice'), uses(t, id)]).toEqual([[21], []]);
    expect(uses(mine(t), id).length + 1).toBe(uses((() => { const x = mine(t); mana(x); return x; })(), id).length);
    // The mana ability too (Mairsil has been there for a turn).
    const u = mine(t);
    expect(legalActions(u, 'alice').filter((a) => a.type === 'activate_mana' && a.object === id).length).toBe(1);
  });

  it('The Enigma Jewel // Locus of Enlightenment; Tetzin, Gnome Champion', () => {
    const TOY = (n: number) => card(`Toy ${n}`, 'Artifact', '{1}', `{1}: You gain ${n} life.`);
    const g = game(['The Enigma Jewel // Locus of Enlightenment', TOY(1), TOY(2), TOY(3), TOY(4), ROCK, card('Plate', 'Artifact', '{1}', ''), HILLS]);
    const jewel = field(g, 'The Enigma Jewel // Locus of Enlightenment');
    const toys = [1, 2, 3].map((n) => field(g, `Toy ${n}`));
    field(g, 'Plate');
    field(g, 'Hills');
    mana(g);
    expect(uses(g, jewel)).toEqual([]);
    const fourth = yard(g, 'Toy 4');
    const s = settle(act(g, { ...uses(g, jewel)[0]!, costs: { exile: [...toys, fourth] }, autoTap: true } as never));
    expect([zone(s, jewel), zones(s, ...toys, fourth), uses(s, jewel).length]).toEqual(['battlefield', ['exile', 'exile', 'exile', 'exile'], 4]);
    // Each is copied, and there once each turn.
    const t = settle(act(s, { ...uses(s, jewel)[3]!, autoTap: true } as never), COPIES_);
    expect([life(t, 'alice'), uses(t, jewel).length]).toEqual([[28], 3]);
    const h = game(['Tetzin, Gnome Champion // The Golden-Gear Colossus', card('Plate', 'Artifact', '{1}', '')]);
    const tetzin = field(h, 'Tetzin, Gnome Champion // The Golden-Gear Colossus');
    const plates = Array.from({ length: 5 }, () => field(h, 'Plate'));
    mana(h);
    expect(uses(h, tetzin)).toEqual([]);
    plates.push(yard(h, 'Plate'));
    const u = settle(act(h, { ...uses(h, tetzin)[0]!, costs: { exile: plates }, autoTap: true } as never), calm, (x) => !x.stack.length && !x.pending);
    expect([now(u, tetzin).subtypes, zones(u, ...plates)]).toEqual([['Gnome'], plates.map(() => 'exile')]);
  });

  it('Pulmonic Sliver', () => {
    const SLIVER = beast('Plain', 'Sliver');
    const g = game(['Pulmonic Sliver', SLIVER, BEAR]);
    const [, plain, bear, his] = [field(g, 'Pulmonic Sliver'), field(g, 'Plain'), field(g, 'Bear'), field(g, 'Plain', 'bob')];
    expect(has(g, plain, 'flying')).toBe(true);
    expect([zone(dies(g, plain, YES_), plain), zone(dies(g, plain, NO_), plain), zone(dies(g, bear, YES_), bear)]).toEqual(['library', 'graveyard', 'graveyard']);
    const s = dies(g, his, YES_);
    expect([zone(s, his), deck(s, 'bob')[0]]).toEqual(['library', his]);
  });

  it('Baron Helmut Zemo', () => {
    const PRICEY = card('Pricey', 'Sorcery', '{B}{B}{B}{B}{B}', 'You gain 5 life.');
    const CHEAP = card('Cheap', 'Sorcery', '{B}{B}', 'You gain 1 life.');
    const g = game(['Baron Helmut Zemo', PRICEY, CHEAP, BEAR]);
    const zemo = field(g, 'Baron Helmut Zemo');
    const all_ = [yard(g, 'Pricey'), yard(g, 'Pricey'), yard(g, 'Cheap'), yard(g, 'Cheap')];
    expect(uses(attacking(g, [zemo]), zemo)).toEqual([]);
    all_.push(yard(g, 'Pricey'));
    const s = attacking(g, [zemo]);
    const boast = uses(s, zemo)[0]!;
    refused(() => act(s, { ...boast, costs: { exile: all_.slice(0, 4) } } as never));
    const t = settle(act(s, { ...boast, costs: { exile: all_ } } as never), { ...yes, ...these(all_[0]!, all_[1]!, all_[4]!) });
    expect([life(t, 'alice'), zones(t, ...all_)]).toEqual([[35], all_.map(() => 'exile')]);
  });

  it('Grip of Chaos', () => {
    const g = game(['Grip of Chaos', BEAR, BURN, card('Pinger', 'Creature — Wizard', '{0}', '{0}: Pinger deals 1 damage to target creature.', { power: '1', toughness: '9' })]);
    const [, a, b, ping] = [field(g, 'Grip of Chaos'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Pinger')];
    const s = rolled(g, (x) => say(x, 'Burn', aim(a)).g, (x) => zone(x, b) === 'graveyard');
    expect(zone(s, a)).toBe('battlefield');
    expect(rolled(g, (x) => say(x, 'Burn', aim(a)).g, (x) => life(x, 'bob')[0] === 18)).toBeTruthy();
    // At a player at first, and an ability.
    expect(rolled(g, (x) => say(x, 'Burn', at_('bob')).g, (x) => zone(x, b) === 'graveyard')).toBeTruthy();
    const hurt = (x: GameState, id: string) => (x.objects[id]!.damage ?? 0) > 0;
    expect(rolled(g, (x) => useIts(x, ping, aim(ping)), (x) => hurt(x, a))).toBeTruthy();
  });

  it('Uldaros Theorix', () => {
    const LIFE = (n: number) => card(`Life ${n}`, 'Sorcery', `{${n}}`, `You gain ${n} life.`);
    const ZAP = card('Zap', 'Instant', '{2}', 'You gain 20 life.');
    const g = game(['Uldaros Theorix', LIFE(3), LIFE(5), ZAP, ELF]);
    const [three_, zap, elf] = [yard(g, 'Life 3'), yard(g, 'Zap'), yard(g, 'Two')];
    const targets = [[], [], [obj(elf)], [], [obj(zap)], [], [], [obj(three_)]];
    const s = say(g, 'Uldaros Theorix', {}, { ...yes, trigger_targets: { kind: 'trigger_targets', targets } as never, ...these(three_, zap) }).g;
    expect([life(s, 'alice'), zones(s, three_, zap, elf)]).toEqual([[43], ['exile', 'exile', 'exile']]);
    expect(coins(s).length).toBe(0);
    refused(() => say(g, 'Uldaros Theorix', {}, { ...yes, trigger_targets: { kind: 'trigger_targets', targets } as never, ...objectsAll }));
    // Not cast: nothing.
    const h = structuredClone(g);
    field(h, 'Uldaros Theorix');
    expect(zone(h, three_)).toBe('graveyard');
  });

  it('Boreal Outrider', () => {
    const SNOW = free('Snowy', 'Snow Land', '{T}: Add {G}.');
    const WARM = free('Warm', 'Land', '{T}: Add {G}.');
    const CUB = (cost: string) => card(`Cub ${cost}`, 'Creature — Bear', cost, '', { power: '2', toughness: '2' });
    const by = (land: string, cost: string) => {
      const g = game(['Boreal Outrider', SNOW, WARM, CUB('{G}'), CUB('{1}')]);
      field(g, 'Boreal Outrider');
      field(g, land);
      const id = give(g, 'alice', `Cub ${cost}`, 'hand');
      return counters(settle(act(g, { type: 'cast', player: 'alice', object: id, autoTap: true } as never)), id);
    };
    expect([by('Snowy', '{G}'), by('Warm', '{G}'), by('Snowy', '{1}')]).toEqual([1, 0, 0]);
  });

  it('Eye of Ojer Taq // Apex Observatory', () => {
    const g = game(['Eye of Ojer Taq // Apex Observatory', BEAR, NINE, ELF, card('Giant', 'Creature — Giant', '{9}', '', { power: '9', toughness: '9' })]);
    const eye = field(g, 'Eye of Ojer Taq // Apex Observatory');
    const [a, b] = [yard(g, 'Bear'), yard(g, 'Bear')];
    mana(g);
    const s = settle(act(g, { ...uses(g, eye)[0]!, costs: { exile: [a, b] }, autoTap: true } as never), enters_({ choice: 'Creature' }));
    expect([s.objects[eye]!.tapped, (s.objects[eye]!.chosen as { cardType?: string }).cardType]).toEqual([true, 'Creature']);
    const t = mine(s);
    drain(t);
    const [nine, giant] = [cardIn(t, 'Nine', 'hand'), cardIn(t, 'Giant', 'hand')];
    expect([casts(t, nine), casts(t, giant)]).toEqual([[], []]);
    const u = useIts(t, eye);
    expect([casts(u, nine).length, casts(u, giant).length]).toEqual([0, 1]);
    const v = settle(act(u, casts(u, giant)[0]!));
    expect(zone(v, giant)).toBe('battlefield');
    expect(casts(v, cardIn(v, 'Giant', 'hand'))).toEqual([]);
  });

  it('Massimo, the Magician', () => {
    const ONE = card('One', 'Instant', '{1}', 'You gain 5 life.');
    const g = game(['Massimo, the Magician', ONE, BEAR]);
    field(g, 'Massimo, the Magician');
    const [one, other] = [yard(g, 'One'), yard(g, 'One')];
    const { g: s, id } = say(g, 'Bear', {}, onto(one));
    const { g: t, id: second } = say(s, 'Bear', {}, onto(other));
    expect(zones(t, one, other)).toEqual(['exile', 'exile']);
    const u = mine(t);
    expect(life(until(attacking(u, [id], yes), 'alice', 'main2', yes), 'alice')).toEqual([25]);
    expect(life(until(attacking(u, [id, second], yes), 'alice', 'main2', yes), 'alice')).toEqual([30]);
    // Nothing exiled: nothing given.
    const { g: v, id: third } = say(t, 'Bear');
    expect(now(v, third).keywords).toEqual([]);
  });

  it('Xeketh, Revenist Faithful', () => {
    const FISH = card('Whale', 'Creature — Whale', '{7}{U}', '', { power: '8', toughness: '8' });
    const g = game(['Xeketh, Revenist Faithful', FISH, NINE, card('Six', 'Creature — Ox', '{6}', '', { power: '6', toughness: '6' }), BEAR]);
    field(g, 'Xeketh, Revenist Faithful');
    const six = field(g, 'Six');
    has_(g, { U: 1, C: 1 });
    const whale = cardIn(g, 'Whale', 'hand');
    const n = hand(g);
    const how = casts(g, whale);
    expect(how.length).toBe(1);
    const s = settle(act(g, { ...how[0]!, costs: { sacrifice: [six] } } as never), { ...bin, ...first });
    expect([zone(s, six), zone(s, whale), hand(s) - n]).toEqual(['graveyard', 'battlefield', 0]);
    expect(s.zones.graveyard.alice!.length).toBe(2);
    expect(casts(g, cardIn(g, 'Nine', 'hand'))).toEqual([]);
  });

  it('Foul Emissary', () => {
    const DEEP = card('Deep', 'Creature — Eldrazi', '{7}', 'Emerge {5}{U}', { power: '5', toughness: '5' });
    const g = game(['Foul Emissary', DEEP, free('Altar', 'Artifact', 'Sacrifice a creature: You gain 1 life.')]);
    const [foul, altar] = [field(g, 'Foul Emissary'), field(g, 'Altar')];
    mana(g);
    const deep = cardIn(g, 'Deep', 'hand');
    const way = casts(g, deep).find((a) => (a as { alternative?: string; alt?: string }).alt === 'emerge')!;
    const s = settle(act(g, { ...way, costs: { sacrifice: [foul] }, autoTap: true } as never));
    expect([zone(s, foul), zone(s, deep), coins(s).map((x) => size(s, x))]).toEqual(['graveyard', 'battlefield', [[3, 2]]]);
    const t = useIts(g, altar, { costs: { sacrifice: [foul] } });
    expect([zone(t, foul), coins(t)]).toEqual(['graveyard', []]);
  });

  it('The Noble Serpent', () => {
    const g = game(['The Noble Serpent', beast('Eel', 'Serpent'), BEAR]);
    field(g, 'The Noble Serpent');
    const [eel, bear] = [yard(g, 'Eel'), yard(g, 'Bear')];
    const s = until(ending(g, onto(eel)), 'bob', 'upkeep', onto(eel));
    expect(zones(s, eel, bear)).toEqual(['battlefield', 'graveyard']);
  });

  it('Qarsi Deceiver', () => {
    const SPY = card('Spy', 'Creature — Rogue', '{2}{U}', 'Morph {1}', { power: '3', toughness: '3' });
    const HID = card('Hid', 'Creature — Rogue', '{2}{U}', 'Disguise {1}', { power: '3', toughness: '3' });
    const g = game(['Qarsi Deceiver', SPY, HID, card('Rock', 'Artifact', '{1}', '')]);
    const q = field(g, 'Qarsi Deceiver');
    const [spy, hid] = [field(g, 'Spy'), field(g, 'Hid')];
    g.objects[spy]!.faceDown = 'morph' as never;
    g.objects[hid]!.faceDown = 'disguise' as never;
    has_(g, {});
    const up = (x: GameState) => legalActions(x, 'alice').filter((a) => a.type === 'turn_face_up').map((a) => (a as { object: string }).object);
    expect(up(g)).toEqual([spy]);
    const s = act(g, legalActions(g, 'alice').find((a) => a.type === 'activate_mana' && a.object === q)!);
    expect([up(s), casts(s, cardIn(s, 'Rock', 'hand'))]).toEqual([[spy], []]);
  });

  it('Memory Crystal', () => {
    const AGAIN = (cost: string) => card(`Again ${cost}`, 'Instant', '{1}{R}', `Buyback ${cost}\nYou gain 1 life.`);
    const g = game(['Memory Crystal', AGAIN('{3}'), AGAIN('{1}')]);
    field(g, 'Memory Crystal');
    const cost = (name: string, extras: string[]) => {
      const h = structuredClone(g);
      mana(h);
      const id = give(h, 'alice', name, 'hand');
      const before = spent(h);
      return before - spent(act(h, { type: 'cast', player: 'alice', object: id, extras } as never));
    };
    expect([cost('Again {3}', []), cost('Again {3}', ['buyback']), cost('Again {1}', ['buyback'])]).toEqual([2, 3, 2]);
  });

  it('Sunglasses of Urza', () => {
    const RED = card('Red', 'Sorcery', '{R}{R}', 'You gain 2 life.');
    const GREEN = card('Green', 'Sorcery', '{G}', 'You gain 2 life.');
    const g = game(['Sunglasses of Urza', RED, GREEN]);
    const [red, green] = [cardIn(g, 'Red', 'hand'), cardIn(g, 'Green', 'hand')];
    has_(g, { W: 2 });
    expect([casts(g, red), casts(g, green)]).toEqual([[], []]);
    field(g, 'Sunglasses of Urza');
    const h = structuredClone(g);
    expect([casts(h, red).length, casts(h, green)]).toEqual([1, []]);
    expect(life(settle(act(h, casts(h, red)[0]!)), 'alice')).toEqual([22]);
    has_(h, { R: 1, W: 1 });
    expect(spent(act(structuredClone(h), { type: 'cast', player: 'alice', object: red } as never))).toBe(0);
  });

  it('Circling Vultures', () => {
    const g = game(['Circling Vultures', BURN]);
    const id = cardIn(g, 'Circling Vultures', 'hand');
    const s = act(g, uses(g, id)[0]!);
    expect([zone(s, id), s.stack.length]).toEqual(['graveyard', 0]);
    // At any time its owner has priority.
    const t = act(g, { type: 'cast', player: 'alice', object: cardIn(g, 'Burn', 'hand'), ...at_('bob') } as never);
    expect(uses(t, id).length).toBe(1);
  });

  it('Glass Asp; Nafs Asp; Sabertooth Cobra', () => {
    const g = game(['Glass Asp', 'Nafs Asp', 'Sabertooth Cobra']);
    const ids = ['Glass Asp', 'Nafs Asp', 'Sabertooth Cobra'].map((n) => field(g, n));
    const hit_ = until(attacking(g, ids), 'alice', 'main2');
    expect([life(hit_, 'bob'), hit_.players.bob!.poison]).toEqual([[20 - ids.reduce((n, x) => n + size(g, x)[0]!, 0)], 1]);
    const left_ = life(hit_, 'bob')[0]!;
    const t = until(hit_, 'bob', 'main1');
    expect([life(t, 'bob'), t.players.bob!.poison, t.zones.command ? Object.values(t.objects).filter((o) => o.zone === 'command' && o.emblem).length : 0]).toEqual([[left_ - 3], 2, 0]);
    // Paid for, on anybody's turn: nothing happens.
    const p = pass(hit_);
    mana(p, 'bob');
    expect(special(p, 'bob').length).toBe(3);
    expect(special(p, 'alice')).toEqual([]);
    let u = p;
    while (special(u, 'bob').length) u = act(u, { ...special(u, 'bob')[0]!, autoTap: true } as never);
    expect([u.stack.length, spent(p, 'bob') - spent(u, 'bob')]).toEqual([0, 5]);
    const v = until(u, 'bob', 'main1');
    expect([life(v, 'bob'), v.players.bob!.poison]).toEqual([[left_], 1]);
  });

  it('Adarkar Unicorn; Snowfall', () => {
    const FROST = free('Frost', 'Snow Land — Island', '');
    const ISLE = free('Isle', 'Land — Island', '');
    const g = game(['Adarkar Unicorn', 'Snowfall', FROST, ISLE, card('Blue', 'Sorcery', '{U}', 'You gain 1 life.')]);
    const [corn, fall] = [field(g, 'Adarkar Unicorn'), field(g, 'Snowfall')];
    has_(g, {});
    const makes = legalActions(g, 'alice').filter((a) => a.type === 'activate_mana' && a.object === corn);
    const s = act(g, makes[0]!);
    expect(casts(s, cardIn(s, 'Blue', 'hand'))).toEqual([]);
    // It pays for what Snowfall asks in the upkeep.
    const t = until(later(g), 'alice', 'main1', { ...calm, ...pay(true) });
    expect([zone(t, fall), t.objects[corn]!.tapped, counters(t, fall, 'age')]).toEqual(['battlefield', true, 1]);
    // An Island makes one more, a snow-covered one two.
    const more_ = (name: string) => {
      const h = structuredClone(g);
      const land = field(h, name);
      const x = settle(act(h, legalActions(h, 'alice').find((a) => a.type === 'activate_mana' && a.object === land)!));
      return (x.players.alice!.restricted ?? []).reduce((n, r) => n + (r.spend ? r.amount : 0), 0);
    };
    expect([more_('Isle'), more_('Frost')]).toEqual([1, 2]);
  });

  it('Tenacious Pup', () => {
    const g = game(['Tenacious Pup', BEAR, ZIP]);
    const s = say(g, 'Tenacious Pup').g;
    expect(life(s, 'alice')).toEqual([21]);
    const { g: t, id } = say(mine(say(s, 'Zip').g), 'Bear');
    expect([counters(t, id), counters(t, id, 'trample'), counters(t, id, 'vigilance'), has(t, id, 'trample')]).toEqual([1, 1, 1, true]);
    const next_ = say(t, 'Bear');
    expect(counters(next_.g, next_.id)).toBe(0);
  });

  it('Forsaken Crossroads', () => {
    const g = game(['Forsaken Crossroads']);
    const s = drop(g, 'Forsaken Crossroads');
    const end_ = (x: { g: GameState; id: string }, replies: Kinds) => settle(x.g, { ...enters_({ choice: 'R' }), scry: ((p: { objects: string[] }) => ({ kind: 'scry', top: p.objects, bottom: [] })) as never, ...replies });
    expect(end_(s, yes).objects[s.id]!.tapped).toBe(true);
    const h = later(game(['Forsaken Crossroads']));
    const t = drop(h, 'Forsaken Crossroads', 'bob');
    expect([!!end_(t, yes).objects[t.id]!.tapped, !!end_(t, NO).objects[t.id]!.tapped]).toEqual([false, true]);
  });

  it('Matoc, Lavamancer', () => {
    const g = game(['Matoc, Lavamancer', SHOT(2), SHOT(3), free('Sweep', 'Sorcery', 'Sweep deals 2 damage to each creature.'), TITAN, BEAR]);
    field(g, 'Matoc, Lavamancer');
    const top = deck(g)[0]!;
    const titan = field(g, 'Titan');
    const s = say(g, 'Shot 2', at_('bob')).g;
    expect([zone(s, top), zone(say(g, 'Shot 3', at_('bob')).g, top)]).toEqual(['exile', 'library']);
    // Two to each of several: once.
    field(g, 'Titan', 'bob');
    const n = deck(g).length;
    expect(n - deck(say(structuredClone(g), 'Sweep').g).length).toBe(1);
    expect(titan).toBeTruthy();
  });

  it('Caller of the Hunt', () => {
    const g = game(['Caller of the Hunt', BEAR, beast('Cub', 'Bear'), TITAN]);
    ['Bear', 'Cub', 'Titan'].forEach((n) => field(g, n));
    field(g, 'Bear', 'bob');
    const { g: s, id } = say(g, 'Caller of the Hunt', {}, enters_({ choice: 'Bear' }));
    expect(size(s, id)).toEqual([3, 3]);
    // Asked while it is a spell, before anybody can do anything.
    mana(g);
    const x = act(g, { type: 'cast', player: 'alice', object: cardIn(g, 'Caller of the Hunt', 'hand'), autoTap: true } as never);
    expect([x.pending?.kind, x.pending?.player]).toEqual(['as_enters', 'alice']);
  });

  it('Retriever Phoenix', () => {
    const LEARN = free('Study', 'Sorcery', 'Learn.');
    const g = game(['Retriever Phoenix', LEARN, BEAR]);
    const id = yard(g, 'Retriever Phoenix');
    expect(zone(say(g, 'Study', {}, these(id)).g, id)).toBe('battlefield');
    cardIn(g, 'Bear', 'hand');
    const n = hand(g);
    const s = say(structuredClone(g), 'Study', {}, { ...yes, ...bin, ...none_ }).g;
    expect([zone(s, id), hand(s) - n]).toEqual(['graveyard', 0]);
    expect(s.zones.graveyard.alice!.length).toBe(g.zones.graveyard.alice!.length + 2);
  });

  it('Foraging Wickermaw', () => {
    const g = game(['Foraging Wickermaw']);
    const id = field(g, 'Foraging Wickermaw');
    has_(g, { C: 1 });
    const makes = legalActions(g, 'alice').filter((a) => a.type === 'activate_mana' && a.object === id);
    const s = settle(act(g, { ...makes[0]!, choice: 'R' } as never));
    expect([now(s, id).colors, s.players.alice!.pool.R]).toEqual([['R'], 1]);
    expect(now(later(s), id).colors).toEqual([]);
  });
});

describe('garnet: spells', () => {
  it('Abstract Performance', () => {
    const g = game(['Abstract Performance', NINE, BEAR]);
    const top = onTop(g, 'alice', 'Nine', 'Bear', 'Bear', 'Bear', 'Bear', 'Nine', 'Bear', 'Bear');
    const s = say(g, 'Abstract Performance', {}, { ...yes, ...option((p) => p.options.find((o) => /face-up/.test(o)) ?? p.options[0]!), ...these(top[0]!) }).g;
    expect([life(s, 'alice'), zones(s, ...top)]).toEqual([[29], ['graveyard', 'hand', 'hand', 'hand', 'graveyard', 'graveyard', 'graveyard', 'graveyard']]);
    const t = say(g, 'Abstract Performance', {}, { ...yes, ...option((p) => p.options.find((o) => /face-down/.test(o)) ?? p.options[0]!), ...none_ }).g;
    expect([life(t, 'alice'), zones(t, ...top)]).toEqual([[20], ['graveyard', 'graveyard', 'graveyard', 'graveyard', 'hand', 'hand', 'hand', 'hand']]);
  });

  it('Goblin Game', () => {
    const g = three(['Goblin Game']);
    const by: Record<string, string> = { alice: '4', bob: '1', carol: '1' };
    const s = say(g, 'Goblin Game', {}, { choose_option: ((p: Asked) => { expect(p.options[0]).toBe('1'); return { kind: 'choose_option', choice: by[p.player]! }; }) as never }).g;
    expect(life(s, 'alice', 'bob', 'carol')).toEqual([16, 9, 9]);
  });

  it('Celestial Reunion', () => {
    const g = game(['Celestial Reunion', card('Elder', 'Creature — Elf Druid', '{3}', '', { power: '3', toughness: '3' }), card('Ox', 'Creature — Ox', '{2}', '', { power: '2', toughness: '2' }), beast('Leaf', 'Elf Druid'), beast('Twig', 'Elf Druid')]);
    const [elder, ox] = onTop(g, 'alice', 'Elder', 'Ox');
    const [leaf, twig] = [field(g, 'Leaf'), cardIn(g, 'Twig', 'hand')];
    const with_ = (which: string, choice: string, x = 3) => say(g, 'Celestial Reunion', { x, extras: ['behold'], costs: { reveal: [leaf, twig] } }, { ...find(which), ...enters_({ choice }) }).g;
    expect([zone(with_(elder!, 'Elf'), elder!), zone(with_(ox!, 'Druid'), ox!)]).toEqual(['battlefield', 'hand']);
    expect(zone(say(g, 'Celestial Reunion', { x: 3 }, find(elder!)).g, elder!)).toBe('hand');
    expect(zone(with_(elder!, 'Elf', 2), elder!)).toBe('library');
  });

  it('Research // Development', () => {
    const g = three(['Research // Development']);
    const n = hand(g);
    const said = (who: string[]): Kinds => ({ may: ((p: { player: string }) => ({ kind: 'may', yes: who.includes(p.player) })) as never });
    const go = (who: string[]) => say(structuredClone(g), 'Research // Development', { face: 1 }, said(who)).g;
    const base = go([]);
    expect([coins(base).length, size(base, coins(base)[0]!), hand(base) - n]).toEqual([3, [3, 1], 0]);
    const s = go(['carol']);
    expect([coins(s).length, hand(s) - n]).toEqual([0, 3]);
    // One of them is enough.
    const t = go(['bob', 'carol']);
    expect([coins(t).length, hand(t) - n]).toEqual([0, 3]);
  });

  it('Bounty of the Hunt; Shambling Swarm', () => {
    const g = game(['Bounty of the Hunt', 'Shambling Swarm', BEAR, TITAN]);
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear')];
    plus(g, a, 1);
    const s = say(g, 'Bounty of the Hunt', { targets: [[obj(a), obj(b)]], divide: [2, 1] }).g;
    expect([counters(s, a), counters(s, b)]).toEqual([3, 1]);
    const t = later(s);
    expect([counters(t, a), counters(t, b)]).toEqual([1, 0]);
    const [swarm, big, giant] = [field(g, 'Shambling Swarm'), field(g, 'Titan', 'bob'), field(g, 'Titan', 'bob')];
    const how: Kinds = { trigger_targets: { kind: 'trigger_targets', targets: [[obj(big), obj(giant)]], divide: [1, 2] } as never };
    const u = dies(g, swarm, how);
    expect([size(u, big), size(u, giant)]).toEqual([[6, 6], [5, 5]]);
    const v = later(u);
    expect([size(v, big), size(v, giant)]).toEqual([[7, 7], [7, 7]]);
  });

  it('Heroic Sacrifice', () => {
    const g = game(['Heroic Sacrifice', BEAR, TITAN, SHOT(3), SHOT(2)]);
    const [titan, bear] = [field(g, 'Titan'), field(g, 'Bear')];
    plus(g, titan, 1);
    const s = say(g, 'Heroic Sacrifice', aim(titan)).g;
    const t = say(say(s, 'Shot 3', at_('alice')).g, 'Shot 3', aim(bear)).g;
    expect([life(t, 'alice'), zone(t, bear), t.objects[titan]!.damage]).toEqual([[20], 'battlefield', 6]);
    const n = hand(t);
    const u = say(t, 'Shot 2', at_('alice'), onto(bear)).g;
    expect([zone(u, titan), counters(u, bear), hand(u) - n]).toEqual(['graveyard', 1, 1]);
  });

  it('Autumn Willow', () => {
    const g = three(['Autumn Willow', SHOT(2)]);
    const id = field(g, 'Autumn Willow');
    const can = (x: GameState, who: string) => {
      const y = structuredClone(x);
      while (y.priority !== who) return can(pass(x), who);
      const shot = give(y, who, 'Shot 2', 'hand');
      try { act(y, { type: 'cast', player: who, object: shot, ...aim(id) } as never); return true; } catch { return false; }
    };
    expect(['alice', 'bob', 'carol'].map((p) => can(g, p))).toEqual([false, false, false]);
    mana(g);
    const s = useIts(g, id, at_('bob'));
    expect(['alice', 'bob', 'carol'].map((p) => can(s, p))).toEqual([false, true, false]);
    expect(can(later(s), 'bob')).toBe(false);
  });

  it('Quenchable Fire', () => {
    const g = game(['Quenchable Fire']);
    const s = say(g, 'Quenchable Fire', at_('bob')).g;
    expect([life(s, 'bob'), life(later(s), 'bob'), life(mine(s), 'bob')]).toEqual([[17], [17], [14]]);
    const t = later(s);
    mana(t, 'bob');
    const u = act(t, { ...special(t, 'bob')[0]!, autoTap: true } as never);
    expect([spent(t, 'bob') - spent(u, 'bob'), life(until(u, 'alice', 'main1'), 'bob')]).toEqual([1, [17]]);
  });

  it('Martyrdom', () => {
    const g = game(['Martyrdom', BEAR, TITAN, SHOT(3)]);
    const [titan, bear] = [field(g, 'Titan'), field(g, 'Bear')];
    const s = say(g, 'Martyrdom', aim(titan)).g;
    expect([uses(s, titan).length, uses(pass(s), titan, 'bob')]).toEqual([1, []]);
    let t = s;
    for (let i = 0; i < 2; i++) t = useIts(t, titan, aim(bear));
    t = say(t, 'Shot 3', aim(bear)).g;
    expect([zone(t, bear), t.objects[bear]!.damage, t.objects[titan]!.damage]).toEqual(['battlefield', 1, 2]);
  });

  it('Ob Nixilis, the Adversary', () => {
    const g = game(['Ob Nixilis, the Adversary', TITAN]);
    const titan = field(g, 'Titan');
    const { g: s, id } = say(g, 'Ob Nixilis, the Adversary', { extras: ['casualty'], costs: { sacrifice: [titan] } });
    const [copy] = coins(s);
    expect([zone(s, titan), counters(s, id, 'loyalty'), counters(s, copy!, 'loyalty'), now(s, copy!).supertypes, s.zones.battlefield.includes(id)]).toEqual(['graveyard', 3, 7, [], true]);
    expect(coins(say(g, 'Ob Nixilis, the Adversary').g)).toEqual([]);
  });
});
