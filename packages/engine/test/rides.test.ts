import { describe, expect, it } from 'vitest';
import { createGame, legalActions, viewFor, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, actWithEvents, give, start } from './helpers.js';
import { CARD, lands, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at as at_, card, chapter, counters, dies, firsts, game, has, obj, option, owner, refused, say as say_, zones } from './saying.js';
import { attacking, beast, declare, blocking, bob, casts, ending, every, first, free, later, mine, now, onto, pass, picks, plus, these, upkeep, useIts, uses, yard } from './turns.js';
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

/** The most played cards that were still by hand, ninth round: grammar/rides.ts. */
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

/** Attractions (CR 717): a deck of their own, opened from the top, visited by a roll as each precombat main phase begins. */
const ALL = Array.from({ length: 6 }, (_, i) => i + 1);
/** An Attraction as printed, with these numbers lit up. */
const ride = (name: string, lights: number[] = ALL) => ({ ...CARD[name]!, lights });
const OPEN = free('Open Up', 'Instant', 'Open an Attraction.');
const VISIT = free('Ride On', 'Instant', 'Roll to visit your Attractions.');
/** The Attraction deck of each player: exactly these, in this order. */
const park = (names: Parameters<typeof game>[0], rides: (string | ReturnType<typeof ride>)[], opts: { players?: number } = {}) => {
  const defs = rides.map((r) => (typeof r === 'string' ? ride(r) : r));
  const g = game([...names, OPEN, VISIT, ...defs], opts);
  Object.values(g.players).forEach((p) => { p.attractions = defs.map((d) => d.name); });
  // (The test's own setup puts one of each card into the decks: not of these.)
  for (const zone_ of [g.zones.library, g.zones.hand]) {
    for (const [p, list] of Object.entries(zone_)) {
      zone_[p] = list.filter((x) => !defs.some((d) => d.name === g.cards[g.objects[x]!.card]!.name) || !delete g.objects[x]);
    }
  }
  return g;
};
const there = (g: GameState, name: string, who = 'alice') => g.zones.battlefield.find((x) => g.cards[g.objects[x]!.card]!.name === name && g.objects[x]!.controller === who)!;
/** Open the first, then visit it. */
const visit = (g: GameState, replies: Kinds = {}) => say(say(g, 'Open Up').g, 'Ride On', {}, replies).g;

describe('rides: the Attraction deck', () => {
  it('opening one puts the top card of the deck onto the battlefield; nobody sees what is left', () => {
    const g = park([], ['Information Booth', 'Fortune Teller']);
    const s = say(g, 'Open Up').g;
    expect([zone(s, there(s, 'Information Booth')), s.players.alice!.attractions]).toEqual(['battlefield', ['Fortune Teller']]);
    expect(viewFor(s, 'alice').players.alice!.attractions).toEqual(['?']);
    const t = say(say(s, 'Open Up').g, 'Open Up').g;
    expect(t.players.alice!.attractions ?? []).toEqual([]);
    expect(there(t, 'Fortune Teller')).toBeTruthy();
  });

  it('CR 717.2: every Attraction there is, for a deck that opens them; or the ten named', () => {
    const ten = ['Information Booth', 'Fortune Teller', 'Kiddie Coaster', 'Roller Coaster', 'Clown Extruder', 'Concession Stand', 'Foam Weapons Kiosk', 'Hall of Mirrors', 'Haunted House', 'Trash Bin'];
    const cards = Object.fromEntries([...ten, 'Rad Rascal', 'Bumper Cars'].map((n) => [n, ride(n)]));
    const make = (deck: string[], attractions?: string[]) =>
      createGame({ players: ['alice', 'bob'].map((id) => ({ id, name: id, deck: [...Array.from({ length: 20 }, () => 'Forest'), ...deck], ...(attractions ? { attractions } : {}) })), cards: { Forest: start().cards.Forest!, ...cards }, seed: 'x', firstPlayer: 'alice' }).state;
    expect(make(['Rad Rascal']).players.alice!.attractions!.sort()).toEqual([...ten, 'Bumper Cars'].sort());
    expect(make([]).players.alice!.attractions ?? []).toEqual([]);
    expect(make([], ten).players.alice!.attractions!.sort()).toEqual([...ten].sort());
    expect(() => make([], ten.slice(1))).toThrow(/ten Attractions/);
    expect(() => make([], [...ten.slice(1), ten[1]!])).toThrow(/ten Attractions/);
  });

  it('CR 717.4: rolled for as the precombat main phase begins, and only then', () => {
    const g = park([], ['Information Booth']);
    const s = say(g, 'Open Up').g;
    const n = hand(s);
    const his = later(s);
    expect(hand(his)).toBe(n);
    const mine_ = mine(s);
    expect(hand(mine_)).toBe(n + 2);
    expect(hand(until(mine_, 'alice', 'main2'))).toBe(n + 2);
    // A number that isn't lit up: nothing.
    const h = park([], [ride('Information Booth', [])]);
    const t = say(h, 'Open Up').g;
    expect(hand(mine(t))).toBe(hand(t) + 1);
  });

  it('CR 717.6: one that leaves for anywhere but exile is put into the command zone', () => {
    const g = park([free('Back', 'Instant', "Return target permanent to its owner's hand."), free('Away', 'Instant', 'Exile target permanent.'), card('Mourn', 'Enchantment', '{0}', 'Whenever an artifact is put into a graveyard from the battlefield, you gain 5 life.')], ['Information Booth']);
    field(g, 'Mourn');
    const s = say(g, 'Open Up').g;
    const booth = there(s, 'Information Booth');
    const t = say(s, 'Smash', aim(booth)).g;
    expect([zone(t, booth), life(t, 'alice')]).toEqual(['command', [20]]);
    expect(zone(say(s, 'Back', aim(booth)).g, booth)).toBe('command');
    expect(zone(say(s, 'Away', aim(booth)).g, booth)).toBe('exile');
    expect(legalActions(t, 'alice').filter((a) => (a as { object?: string }).object === booth)).toEqual([]);
  });
});

describe('rides: what each does when visited', () => {
  it('Information Booth; Fortune Teller; Trash Bin; Clown Extruder; Concession Stand', () => {
    const at_ = (name: string, more: Kinds = {}) => { const g = park([BEAR], [name]); yard(g, 'Bear'); return { n: hand(g), g, s: visit(g, { ...more, scry: { kind: 'scry', top: [], bottom: [] } as never }) }; };
    const booth = at_('Information Booth');
    expect(hand(booth.s) - booth.n).toBe(1);
    const bin_ = at_('Trash Bin');
    expect([hand(bin_.s) - bin_.n, deck(bin_.g).length - deck(bin_.s).length]).toEqual([1, 2]);
    expect(coins(at_('Clown Extruder').s).map((x) => now(at_('Clown Extruder').s, x).subtypes)).toEqual([['Clown', 'Robot']]);
    expect(coins(at_('Concession Stand').s)).toHaveLength(1);
  });

  it('Balloon Stand', () => {
    const g = park([BEAR], ['Balloon Stand']);
    const bear = field(g, 'Bear');
    const mode = (n: number, ...targets: string[]): Kinds => ({ trigger_targets: { kind: 'trigger_targets', modes: [n], targets: targets.length ? [targets.map(obj)] : [] } as never });
    const s = visit(g, mode(0));
    expect(coins(s).map((x) => [now(s, x).subtypes, has(s, x, 'flying')])).toEqual([[['Balloon'], true]]);
    const t = say(s, 'Ride On', {}, { ...mode(1, bear), ...firsts }).g;
    expect([coins(t), has(t, bear, 'flying')]).toEqual([[], true]);
  });

  it('Bounce Chamber; Bumper Cars; Spinny Ride', () => {
    const g = park([BEAR, TITAN, WISP], ['Bounce Chamber', 'Spinny Ride']);
    const [bear, titan, wisp] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob'), field(g, 'Wisp', 'bob')];
    expect(zones(visit(g, first), bear, titan, wisp)).toEqual(['hand', 'battlefield', 'battlefield']);
    const h = park([TITAN], ['Spinny Ride']);
    const his = field(h, 'Titan', 'bob');
    expect(visit(h, onto(his)).objects[his]!.tapped).toBe(true);
    const c = park([BEAR], ['Bumper Cars']);
    const [mine_, blocker] = [field(c, 'Bear'), field(c, 'Bear', 'bob')];
    const s = visit(c, onto(mine_));
    refused(() => block(s, [mine_], []));
    expect(block(s, [mine_], [[blocker, mine_]]).step).toBeTruthy();
  });

  it('Drop Tower: until any player rolls a 1', () => {
    const ROLL = free('Toss', 'Instant', 'Roll a six-sided die.');
    const g = park([BEAR, ROLL], ['Drop Tower']);
    const bear = field(g, 'Bear');
    const s = rolled(say(g, 'Open Up').g, (x) => say(x, 'Ride On', {}, onto(bear)).g, (x) => has(x, bear, 'flying'));
    const results: boolean[] = [];
    for (let seed = 1; seed < 40; seed++) {
      const x = structuredClone(s);
      (x as unknown as { rng: number }).rng = seed * 7919;
      const id = give(x, 'alice', 'Toss', 'hand');
      const { events } = actWithEvents(act(act(x, { type: 'cast', player: 'alice', object: id } as never), { type: 'pass', player: 'alice' } as never), { type: 'pass', player: 'bob' } as never);
      const die = events.find((e) => e.type === 'die_rolled') as unknown as { result: number };
      const after = settle(act(act(act(structuredClone(x), { type: 'cast', player: 'alice', object: id } as never), { type: 'pass', player: 'alice' } as never), { type: 'pass', player: 'bob' } as never));
      expect(has(after, bear, 'flying')).toBe(die.result !== 1);
      results.push(die.result === 1);
    }
    expect(new Set(results).size).toBe(2);
    expect(has(later(s), bear, 'flying')).toBe(false);
  });

  it('Ferris Wheel', () => {
    const g = park([BEAR, TITAN], [ride('Ferris Wheel', [6])]);
    const [bear, titan] = [field(g, 'Bear'), field(g, 'Titan')];
    const open = say(g, 'Open Up').g;
    const s = rolled(open, (x) => say(x, 'Ride On', {}, onto(bear)).g, (x) => !!x.objects[bear]!.phasedOut);
    // A six again: that one can't be chosen once more (it isn't even there), and stays away through untap steps.
    const t = rolled(s, (x) => say(x, 'Ride On', {}, onto(titan)).g, (x) => !!x.objects[titan]!.phasedOut);
    expect(!!t.objects[bear]!.phasedOut).toBe(true);
    const u = rolled(t, (x) => say(x, 'Ride On', {}).g, (x) => !x.objects[bear]!.phasedOut);
    expect([!!u.objects[bear]!.phasedOut, !!u.objects[titan]!.phasedOut]).toEqual([false, false]);
    // Both have been out with it: nothing left to choose.
    expect(rolled(u, (x) => say(x, 'Ride On', {}).g, (x) => (x.turnLog.visited ?? []).length > 0).objects[bear]!.phasedOut).toBeFalsy();
  });

  it('Foam Weapons Kiosk; Kiddie Coaster; Roller Coaster; Merry-Go-Round; Hall of Mirrors', () => {
    const one = (name: string, more: (b: string, t: string) => Kinds = () => ({})) => {
      const g = park([BEAR, TITAN], [name]);
      const [bear, titan] = [field(g, 'Bear'), field(g, 'Titan')];
      return { s: visit(g, more(bear, titan)), bear, titan };
    };
    const kiosk = one('Foam Weapons Kiosk', (b) => onto(b));
    expect([size(kiosk.s, kiosk.bear), has(kiosk.s, kiosk.bear, 'vigilance')]).toEqual([[3, 3], true]);
    const kiddie = one('Kiddie Coaster');
    expect([size(kiddie.s, kiddie.bear), size(kiddie.s, kiddie.titan)]).toEqual([[3, 2], [8, 7]]);
    const roller = one('Roller Coaster');
    expect(size(roller.s, roller.bear)).toEqual([4, 2]);
    const merry = one('Merry-Go-Round');
    expect([has(merry.s, merry.bear, 'horsemanship'), has(merry.s, merry.titan, 'horsemanship')]).toEqual([true, false]);
    const hall = one('Hall of Mirrors', (_, t) => onto(t));
    expect(size(hall.s, hall.bear)).toEqual([7, 7]);
  });

  it('Haunted House', () => {
    const g = park([TITAN], ['Haunted House']);
    const titan = yard(g, 'Titan');
    const s = visit(g, onto(titan));
    expect([zone(s, titan), has(s, titan, 'haste')]).toEqual(['battlefield', true]);
    expect(zone(later(s), titan)).toBe('exile');
  });

  it('Storybook Ride', () => {
    const g = park([ZIP, NINE, BEAR], ['Fortune Teller', 'Storybook Ride']);
    const s = say(say(g, 'Open Up').g, 'Open Up').g;
    const [zip, bear] = onTop(s, 'alice', 'Zip', 'Bear', 'Forest');
    // Two visited: two cards.
    const t = say(s, 'Ride On', {}, { scry: ((p: { objects: string[] }) => ({ kind: 'scry', top: p.objects, bottom: [] })) as never }).g;
    expect(zones(t, zip!, bear!)).toEqual(['exile', 'exile']);
    const u = settle(act(t, casts(t, zip!)[0]!));
    expect(life(u, 'alice')).toEqual([21]);
    const v = later(u);
    expect([zone(v, bear!), deck(v).at(-1)]).toEqual(['library', bear]);
  });

  it('Swinging Ship', () => {
    const g = park([BEAR], ['Swinging Ship']);
    const bear = field(g, 'Bear');
    const s = visit(g);
    const attack = (x: GameState) => attacking(x, [bear]);
    const one = attack(s);
    const again_ = settle(one, {}, (x) => x.pending?.kind === 'declare_attackers');
    expect([again_.objects[bear]!.tapped, life(again_, 'bob')]).toEqual([false, [18]]);
    const two = until(attacking(again_, [bear]), 'alice', 'main2');
    expect(life(two, 'bob')).toEqual([16]);
    // Visited after that combat: there is no first one to come after.
    expect(life(until(say(two, 'Ride On').g, 'bob', 'upkeep', calm), 'bob')).toEqual([16]);
  });

  it('Tunnel of Love', () => {
    const g = park([BEAR, WISP], ['Tunnel of Love']);
    const [bear, wisp] = [field(g, 'Bear'), field(g, 'Wisp', 'bob')];
    const s = visit(g, { ...first, ...yes });
    expect(zones(s, bear, wisp)).toEqual(['exile', 'exile']);
    const t = later(s);
    expect([zones(t, bear, wisp), owner(t, bear, wisp)]).toEqual([['battlefield', 'battlefield'], ['alice', 'bob']]);
    const u = visit(g, { ...first, ...no_ });
    expect([zone(u, bear), u.objects[wisp]!.damage]).toEqual(['graveyard', 2]);
  });

  it('Pick-a-Beeble', () => {
    const g = park([BEAR, 'The Most Dangerous Gamer'], ['Pick-a-Beeble', 'Information Booth']);
    const [gamer, his] = [field(g, 'The Most Dangerous Gamer'), field(g, 'Bear', 'bob')];
    const s = rolled(say(g, 'Open Up').g, (x) => say(x, 'Ride On', {}, onto(his)).g, (x) => !!there(x, 'Pick-a-Beeble') && counters(x, there(x, 'Pick-a-Beeble'), 'luck') === 3);
    expect(coins(s)).toHaveLength(1);
    const t = rolled(s, (x) => say(x, 'Ride On', {}, onto(his)).g, (x) => !there(x, 'Pick-a-Beeble'));
    // One Treasure for the visit, two for the prize; the next Attraction; the Gamer's bigger, and has shot something.
    expect([coins(t).length, !!there(t, 'Information Booth'), zone(t, his), counters(t, gamer)]).toEqual([4, true, 'graveyard', 2]);
  });
});

describe('rides: the cards that open and visit them', () => {
  it('each as it enters', () => {
    for (const name of ['Complaints Clerk', 'Deadbeat Attendant', 'Dee Kay, Finder of the Lost', 'Discourtesy Clerk', 'Petting Zookeeper', 'Rad Rascal', 'Ride Guide', 'Seasoned Buttoneer', 'Soul Swindler', 'Spinnerette, Arachnobat', 'Squirrel Squatters', 'The Most Dangerous Gamer']) {
      const g = park([name], ['Information Booth']);
      expect(there(say(g, name).g, 'Information Booth')).toBeTruthy();
    }
    const g = park(['Step Right Up', 'Coming Attraction', 'Draconian Gate-Bot', 'Line Cutter'], ['Information Booth', 'Fortune Teller', 'Kiddie Coaster']);
    const s = say(g, 'Step Right Up').g;
    expect([!!there(s, 'Information Booth'), !!there(s, 'Fortune Teller'), !!there(s, 'Kiddie Coaster')]).toEqual([true, true, false]);
    const t = say(g, 'Coming Attraction', {}, find(deck(g)[0]!)).g;
    expect(there(t, 'Information Booth')).toBeTruthy();
    const n = hand(g);
    const u = say(say(g, 'Open Up').g, 'Line Cutter').g;
    expect(hand(u) - n).toBe(1);
    const mode = (n: number, ...x: string[]): Kinds => ({ trigger_targets: { kind: 'trigger_targets', modes: [n], targets: x.length ? [x.map(obj)] : [] } as never });
    expect(there(say(g, 'Draconian Gate-Bot', {}, mode(0)).g, 'Information Booth')).toBeTruthy();
    const v = say(g, 'Open Up').g;
    const booth = there(v, 'Information Booth');
    expect(zone(say(v, 'Draconian Gate-Bot', {}, mode(1, booth)).g, booth)).toBe('command');
  });

  it('Quick Fixer; "Lifetime" Pass Holder', () => {
    const g = park(['Quick Fixer', '"Lifetime" Pass Holder'], ['Kiddie Coaster', 'Fortune Teller']);
    const [fixer, pass_] = [field(g, 'Quick Fixer'), field(g, '"Lifetime" Pass Holder')];
    expect(there(at2(g, [fixer]), 'Kiddie Coaster')).toBeTruthy();
    const s = dies(g, pass_);
    expect([!!there(s, 'Kiddie Coaster'), zone(s, pass_)]).toEqual([true, 'graveyard']);
    const back = (x: GameState) => say(x, 'Ride On', {}, yes).g;
    const six = rolled(s, back, (x) => zone(x, pass_) === 'battlefield');
    expect(six.objects[pass_]!.tapped).toBe(true);
    expect(rolled(s, back, (x) => zone(x, pass_) === 'graveyard')).toBeTruthy();
  });

  it('Soul Swindler; Discourtesy Clerk; Spinnerette; Squirrel Squatters; Black Hole', () => {
    const g = park(['Soul Swindler', 'Discourtesy Clerk', 'Spinnerette, Arachnobat', 'Squirrel Squatters', 'Black Hole', BEAR, TITAN], ['Kiddie Coaster', 'Fortune Teller', ride('Information Booth', [])]);
    const [swindler, squatters] = [field(g, 'Soul Swindler'), field(g, 'Squirrel Squatters')];
    const three_ = say(say(say(g, 'Open Up').g, 'Open Up').g, 'Open Up').g;
    const s = say(three_, 'Ride On', {}, { scry: ((p: { objects: string[] }) => ({ kind: 'scry', top: p.objects, bottom: [] })) as never }).g;
    expect([has(three_, swindler, 'indestructible'), has(s, swindler, 'indestructible'), has(later(s), swindler, 'indestructible')]).toEqual([false, true, false]);
    // Two were visited.
    const t = attacking(s, [squatters]);
    expect(coins(t).map((x) => [now(t, x).subtypes, !!t.combat!.attackers[x]])).toEqual([[['Squirrel'], true], [['Squirrel'], true]]);
    const [a, b, c, d] = [field(s, 'Titan', 'bob'), field(s, 'Titan', 'bob'), field(s, 'Titan', 'bob'), field(s, 'Titan', 'bob')];
    expect(zones(say(s, 'Black Hole', { targets: [[obj(a)], [obj(b), obj(c)]] }).g, a, b, c, d)).toEqual(['graveyard', 'graveyard', 'graveyard', 'battlefield']);
    refused(() => say(s, 'Black Hole', { targets: [[obj(a)], [obj(b), obj(c), obj(d)]] }));
    const [clerk, spider] = [field(three_, 'Discourtesy Clerk'), field(three_, 'Spinnerette, Arachnobat')];
    expect([size(three_, spider)[0]! - 2, has(three_, spider, 'menace'), !!clerk]).toEqual([Number(CARD['Spinnerette, Arachnobat']!.faces[0]!.power), true, true]);
    const n = hand(three_);
    const end = settle(until(three_, 'alice', 'end'));
    expect([hand(end) - n, life(end, 'alice')]).toEqual([1, [19]]);
  });

  it('Dee Kay; Complaints Clerk: by the number rolled', () => {
    const g = park(['Dee Kay, Finder of the Lost', 'Complaints Clerk', BEAR], [ride('Information Booth', [])]);
    [field(g, 'Dee Kay, Finder of the Lost'), field(g, 'Complaints Clerk')];
    const bear = yard(g, 'Bear');
    const s = say(g, 'Open Up').g;
    const roll = (x: GameState) => say(x, 'Ride On', {}, { ...no_, ...onto(bear) }).g;
    expect(coins(rolled(s, roll, (x) => coins(x).length > 0)).length).toBe(1);
    expect(life(rolled(s, roll, (x) => life(x, 'bob')[0] === 19), 'alice')).toEqual([21]);
    expect(zone(rolled(s, roll, (x) => zone(x, bear) === 'hand'), bear)).toBe('hand');
  });

  it('Motion Sickness', () => {
    const g = park(['Motion Sickness', BEAR, TITAN], ['Kiddie Coaster']);
    const [bear, titan] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob')];
    const s = say(g, 'Motion Sickness', aim(bear));
    expect(s.g.objects[bear]!.tapped).toBe(true);
    s.g.objects[titan]!.tapped = true;
    const t = visit(structuredClone(s.g), { ...onto(titan), ...yes });
    expect(t.objects[s.id]!.attachedTo).toMatchObject({ id: titan });
  });
});
