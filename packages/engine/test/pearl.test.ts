import { describe, expect, it } from 'vitest';
import { legalActions, viewFor, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give, start } from './helpers.js';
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

/** The most played cards that were still by hand, seventh round: grammar/pearl.ts. */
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

describe('pearl: entering as a copy', () => {
  it('Mystic Reflection: all that enter together next, and nothing after', () => {
    const g = game(['Mystic Reflection', BEAR, TITAN, WISP, TWINS, card('Six', 'Artifact', '{6}')]);
    const [wisp] = [field(g, 'Wisp', 'bob')];
    const s = say(g, 'Mystic Reflection', aim(wisp)).g;
    const t = say(s, 'Twins').g;
    expect(coins(t).map((id) => [now(t, id).name, size(t, id)])).toEqual([['Wisp', [2, 3]], ['Wisp', [2, 3]]]);
    // (What it copies has "when this creature enters".)
    expect(life(t, 'alice')).toEqual([26]);
    const u = say(t, 'Bear');
    expect(size(u.g, u.id)).toEqual([2, 2]);
    // Whoever's it is; an artifact doesn't use it up; it lasts for the turn.
    const v = say(s, 'Six', {}, {});
    const w = say(v.g, 'Bear');
    expect(size(w.g, w.id)).toEqual([2, 3]);
    const later_ = say(mine(s), 'Bear');
    expect(size(later_.g, later_.id)).toEqual([2, 2]);
    // It is gone by then: as it last was.
    const gone = say(dies(s, wisp), 'Titan');
    expect([size(gone.g, gone.id), has(gone.g, gone.id, 'flying')]).toEqual([[2, 3], true]);
  });

  it('Essence of the Wild', () => {
    const g = game(['Essence of the Wild', BEAR, TWINS, WISP]);
    const id = field(g, 'Essence of the Wild');
    const s = say(g, 'Wisp');
    expect([size(s.g, s.id), life(s.g, 'alice'), has(s.g, s.id, 'flying')]).toEqual([[6, 6], [20], false]);
    // The copies say so too.
    const t = say(dies(s.g, id), 'Twins').g;
    expect(coins(t).map((x) => size(t, x))).toEqual([[6, 6], [6, 6]]);
    const bobs = field(g, 'Bear', 'bob');
    expect(size(g, bobs)).toEqual([2, 2]);
  });

  it('Infinite Reflection: those there, those to come, and no tokens', () => {
    const g = game(['Infinite Reflection', BEAR, TITAN, WISP, TWINS]);
    const [wisp, bear, his] = [field(g, 'Wisp'), field(g, 'Bear'), field(g, 'Bear', 'bob')];
    const s = say(say(g, 'Twins').g, 'Infinite Reflection', aim(wisp)).g;
    expect([size(s, bear), size(s, his), ...coins(s).map((x) => size(s, x))]).toEqual([[2, 3], [2, 2], [1, 1], [1, 1]]);
    const t = say(s, 'Titan');
    expect([size(t.g, t.id), life(t.g, 'alice')]).toEqual([[2, 3], [23]]);
    const before = coins(t.g).length;
    const u = say(t.g, 'Twins').g;
    expect(coins(u).slice(before).map((x) => size(u, x))).toEqual([[1, 1], [1, 1]]);
  });

  it('Vizier of Many Faces: embalmed', () => {
    const g = game(['Vizier of Many Faces', TITAN, BEAR]);
    const titan = field(g, 'Titan', 'bob');
    const copy: Kinds = { as_enters: { kind: 'as_enters', copy: titan } as never };
    const s = say(g, 'Vizier of Many Faces', {}, copy);
    expect([size(s.g, s.id), now(s.g, s.id).subtypes, now(s.g, s.id).colors]).toEqual([[7, 7], ['Giant'], []]);
    const id = yard(g, 'Vizier of Many Faces');
    mana(g);
    const t = settle(act(g, { ...uses(g, id)[0]!, autoTap: true } as never), copy);
    const [token] = coins(t);
    expect([size(t, token!), now(t, token!).subtypes, now(t, token!).colors, zone(t, id)]).toEqual([[7, 7], ['Giant', 'Zombie'], ['W'], 'exile']);
    // Nothing copied: a 0/0, white, Zombie, and gone.
    const u = settle(act(g, { ...uses(g, id)[0]!, autoTap: true } as never), { as_enters: { kind: 'as_enters', copy: null } as never });
    expect(coins(u)).toEqual([]);
  });
});

describe('pearl: the first card drawn each turn', () => {
  it('God-Eternal Kefnet', () => {
    const g = game(['God-Eternal Kefnet', NINE, ZIP, BEAR]);
    field(g, 'God-Eternal Kefnet');
    lands(g, 'alice', 7);
    const [nine] = onTop(g, 'alice', 'Nine');
    const s = mine(g, yes);
    // The copy costs {2} less; the card stays in hand.
    expect([life(s, 'alice'), zone(s, nine!)]).toEqual([[29], 'hand']);
    expect(life(mine(g, no_), 'alice')).toEqual([20]);
    const poor = game(['God-Eternal Kefnet', NINE]);
    field(poor, 'God-Eternal Kefnet');
    lands(poor, 'alice', 6);
    onTop(poor, 'alice', 'Nine');
    refused(() => mine(poor, yes));
    // A creature card: revealed, no more. The second card drawn: not at all.
    const h = game(['God-Eternal Kefnet', ZIP, BEAR, card('Two Cards', 'Instant', '{0}', 'Draw two cards.')]);
    field(h, 'God-Eternal Kefnet');
    // (In Bob's turn: what is in her opening hand here counts as drawn this turn.)
    const his = until(h, 'bob', 'main1');
    const two = (...top: string[]) => {
      const x = structuredClone(his);
      onTop(x, 'alice', ...top);
      give(x, 'alice', 'Two Cards', 'hand');
      return x;
    };
    const cast = (x: GameState, stop?: (y: GameState) => boolean) =>
      settle(act(x.priority === 'alice' ? x : act(x, { type: 'pass', player: 'bob' } as never), { type: 'cast', player: 'alice', object: x.zones.hand.alice!.at(-1)! } as never), yes, stop);
    const before = life(his, 'alice')[0]!;
    expect(life(cast(two('Bear', 'Zip')), 'alice')).toEqual([before]);
    const k = two('Zip', 'Zip');
    expect(life(cast(k), 'alice')).toEqual([before + 1]);
    // It is asked as the first is drawn, the second still in the library; and nobody else is told which card it is.
    const n = hand(k);
    const asked = cast(k, (x) => x.pending?.kind === 'may');
    expect(hand(asked) - n).toBe(0);
    expect(JSON.stringify(viewFor(asked, 'bob')).includes(`"${asked.zones.hand.alice!.at(-1)}"`)).toBe(false);
  });

  it('Inquisitor Eisenhorn', () => {
    const g = game(['Inquisitor Eisenhorn', ZIP]);
    field(g, 'Inquisitor Eisenhorn');
    onTop(g, 'alice', 'Zip');
    const s = mine(g, yes);
    expect(coins(s).map((x) => [now(s, x).subtypes, size(s, x), has(s, x, 'flying')])).toEqual([[['Demon'], [4, 4], true]]);
    expect(coins(mine(g, no_))).toEqual([]);
  });
});

describe('pearl: abilities of others', () => {
  const PINGER = card('Pinger', 'Creature — Wizard', '{0}', '{U}{U}, {T}: This creature deals 2 damage to any target.\nWhenever this creature attacks, you gain 4 life.', { power: '1', toughness: '1' });

  it('Scheming Fence', () => {
    const g = game(['Scheming Fence', PINGER, card('Signet', 'Artifact', '{0}', '{U}, {T}: Add {B}{B}.'), card('Sage', 'Planeswalker — Sage', '{0}', '+1: You gain 5 life.', { loyalty: '3' })]);
    const [pinger, signet, sage] = [field(g, 'Pinger', 'bob'), field(g, 'Signet', 'bob'), loyal(g, 'Sage', 3, 'bob')];
    const s = say(g, 'Scheming Fence', {}, { ...yes, ...these(pinger) });
    const own = mine(s.g, calm);
    lands(own, 'alice', 2);
    expect(life(useIts(own, s.id, at_('bob')), 'bob')).toEqual([18]);
    const bobs = later(s.g);
    mana(bobs, 'bob');
    expect(uses(bobs, pinger, 'bob')).toEqual([]);
    // What makes mana, paid for with any color too; and none of a loyalty ability.
    const t = say(g, 'Scheming Fence', {}, { ...yes, ...these(signet) });
    const tapping = mine(t.g);
    lands(tapping, 'alice', 1);
    const u = act(tapping, { type: 'activate_mana', player: 'alice', object: t.id, ability: 0, autoTap: true } as never);
    expect(u.players.alice!.pool.B).toBe(2);
    const v = say(g, 'Scheming Fence', {}, { ...yes, ...these(sage) });
    expect([uses(mine(v.g), v.id), uses(later(v.g), sage, 'bob')]).toEqual([[], []]);
    // It needn't be.
    const w = say(g, 'Scheming Fence', {}, no_);
    expect(uses(mine(w.g), w.id)).toEqual([]);
  });

  it('Grell Philosopher: blue mana for them, only for them', () => {
    const ROD = card('Rod', 'Artifact', '{0}', '{R}: You gain 5 life.');
    const g = game(['Grell Philosopher', ROD, beast('Horror', 'Horror'), BEAR, card('Forge', 'Creature — Horror', '{0}', '{R}: You gain 1 life.', { power: '1', toughness: '1' })]);
    const [rod, horror, bear, forge] = [field(g, 'Rod', 'bob'), field(g, 'Horror'), field(g, 'Bear'), field(g, 'Forge')];
    const s = say(g, 'Grell Philosopher', {}, onto(rod));
    drain(s.g);
    expect([uses(s.g, horror).length, uses(s.g, s.id).length]).toEqual([0, 0]);
    const t = structuredClone(s.g);
    lands(t, 'alice', 1, 'Island');
    expect([uses(t, horror).length, uses(t, s.id).length, uses(t, bear).length, uses(t, forge).length]).toEqual([1, 1, 0, 1]);
    expect(life(useIts(t, horror), 'alice')).toEqual([25]);
    expect(life(useIts(t, forge), 'alice')).toEqual([25]);
    expect(uses(later(t), horror)).toEqual([]);
  });

  it('Koh, the Face Stealer', () => {
    const g = game(['Koh, the Face Stealer', PINGER, BEAR, WISP]);
    const [pinger, wisp] = [field(g, 'Pinger', 'bob'), field(g, 'Wisp', 'bob')];
    const s = say(g, 'Koh, the Face Stealer', {}, onto(pinger));
    expect(zone(s.g, pinger)).toBe('exile');
    // Nothing until one is chosen.
    const koh = s.id;
    const t = mine(s.g);
    lands(t, 'alice', 2, 'Island');
    expect(uses(t, koh)).toHaveLength(1);
    const u = useIts(t, koh, {}, these(pinger));
    expect([life(u, 'alice'), uses(u, koh)]).toEqual([[19], expect.arrayContaining([expect.anything(), expect.anything()])]);
    expect(life(attacking(u, [koh]), 'alice')).toEqual([23]);
    // The last chosen: another creature that died.
    const v = dies(u, wisp, yes);
    expect(zone(v, wisp)).toBe('exile');
    const w = useIts(v, koh, {}, these(wisp));
    expect([uses(w, koh).length, life(attacking(w, [koh]), 'alice')]).toEqual([1, [18]]);
  });

  it('Idris, Soul of the TARDIS', () => {
    const TOTEM = card('Totem', 'Artifact', '{4}', '{0}: You gain 1 life.\nWhenever you cast a creature spell, you gain 10 life.');
    const g = game(['Idris, Soul of the TARDIS', TOTEM, BEAR]);
    const totem = field(g, 'Totem');
    const s = say(g, 'Idris, Soul of the TARDIS', {}, these(totem));
    expect([zone(s.g, totem), size(s.g, s.id)]).toEqual(['exile', [7, 7]]);
    const t = useIts(s.g, s.id);
    expect(life(t, 'alice')).toEqual([31]);
    expect(life(say(t, 'Bear').g, 'alice')).toEqual([41]);
    const u = dies(t, s.id);
    expect([zone(u, totem), life(say(u, 'Bear').g, 'alice')]).toEqual(['battlefield', [41]]);
    // With nothing to exile it is what it is.
    const v = say(game(['Idris, Soul of the TARDIS']), 'Idris, Soul of the TARDIS');
    expect(size(v.g, v.id)).toEqual([3, 3]);
  });

  it('Lwaxana Troi: once more, while she is tapped', () => {
    const g = game(['Lwaxana Troi, Charming Guest', PINGER]);
    const [id, a, b] = [field(g, 'Lwaxana Troi, Charming Guest'), field(g, 'Pinger'), field(g, 'Pinger')];
    mana(g);
    const s = useIts(g, id, aim(a));
    expect(life(attacking(s, [a, b]), 'alice')).toEqual([32]);
    // Kept tapped, or not.
    const stay: Kinds = { keep_tapped: { kind: 'keep_tapped', objects: [id] } as never };
    expect(life(attacking(mine(s, stay), [a, b]), 'alice')).toEqual([32]);
    expect(life(attacking(mine(s, { keep_tapped: { kind: 'keep_tapped', objects: [] } as never }), [a, b]), 'alice')).toEqual([28]);
  });
});

describe('pearl: what is attached', () => {
  it('Sanctuary Blade: the last chosen color', () => {
    const g = game(['Sanctuary Blade', BEAR, TITAN, card('Red', 'Instant', '{R}', 'Red deals 1 damage to target creature.'), card('Black', 'Instant', '{B}', 'Black deals 1 damage to target creature.')]);
    const [blade, bear, titan] = [field(g, 'Sanctuary Blade'), field(g, 'Bear'), field(g, 'Titan')];
    mana(g);
    const s = useIts(g, blade, aim(bear), COLOR('R'));
    expect(size(s, bear)).toEqual([4, 2]);
    refused(() => say(s, 'Red', aim(bear)));
    expect(say(s, 'Black', aim(bear)).g.objects[bear]!.damage).toBe(1);
    const t = useIts(s, blade, aim(titan), COLOR('B'));
    refused(() => say(t, 'Black', aim(titan)));
    expect([say(t, 'Red', aim(titan)).g.objects[titan]!.damage, say(t, 'Black', aim(bear)).g.objects[bear]!.damage]).toEqual([1, 1]);
  });

  it('Psychic Paper: a name and a type', () => {
    const g = game(['Psychic Paper', BEAR, TITAN, BURN]);
    const [paper, bear] = [field(g, 'Psychic Paper'), field(g, 'Bear')];
    mana(g);
    const s = useIts(g, paper, aim(bear), says('Titan', 'Elf'));
    expect([now(s, bear).name, now(s, bear).subtypes, has(s, bear, 'ward')]).toEqual(['Titan', ['Elf'], true]);
    const t = say(seconds(s), 'Burn', { targets: [[obj(bear)]] }, NO, 'hand', 'bob').g;
    expect(zone(t, bear)).toBe('battlefield');
  });

  it("Traveler's Cloak: landwalk of the chosen type", () => {
    const g = game(["Traveler's Cloak", BEAR]);
    const [bear, his] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    const chosen = (t: string) => say(g, "Traveler's Cloak", aim(bear), enters_({ choice: t })).g;
    const goes = (x: GameState) => { const y = structuredClone(x); lands(y, 'bob', 1); return () => blocking(y, [bear], [[his, bear]]); };
    refused(goes(chosen('Forest')));
    expect(goes(chosen('Island'))().step).toBeTruthy();
  });
});

describe('pearl: what was spent on it', () => {
  const only = (g: GameState, pool: Record<string, number>) => { drain(g); Object.assign(g.players.alice!.pool, pool); return g; };

  it('Bladecoil Serpent', () => {
    const g = game(['Bladecoil Serpent', BEAR]);
    give(g, 'bob', 'Bear', 'hand');
    const with_ = (pool: Record<string, number>, x: number) => {
      const h = only(structuredClone(g), pool);
      const n = hand(h);
      const s = say_(h, 'Bladecoil Serpent', { x }, firsts);
      return [size(s.g, s.id), hand(s.g) - n, hand(s.g, 'bob') - hand(g, 'bob'), has(s.g, s.id, 'haste')];
    };
    expect(with_({ U: 5, B: 1 }, 0)).toEqual([[5, 4], 2, 0, false]);
    expect(with_({ R: 4, B: 3 }, 1)).toEqual([[7, 4], 0, -1, true]);
    expect(with_({ G: 8 }, 2)).toEqual([[5, 4], 0, 0, false]);
  });

  it('Clay Champion', () => {
    const g = game(['Clay Champion', BEAR]);
    const [a, b, c] = [field(g, 'Bear'), field(g, 'Bear'), field(g, 'Bear')];
    const s = say_(only(structuredClone(g), { G: 5, W: 4 }), 'Clay Champion', { x: 5 }, { trigger_targets: { kind: 'trigger_targets', targets: [[obj(a), obj(b)]] } as never });
    expect([size(s.g, s.id), size(s.g, a), size(s.g, b), size(s.g, c)]).toEqual([[8, 8], [4, 4], [4, 4], [2, 2]]);
  });
});

describe('pearl: the rest', () => {
  it('Comet, Stellar Pup', () => {
    const g = game(['Comet, Stellar Pup', TITAN, BEAR, TWINS]);
    const comet = loyal(g, 'Comet, Stellar Pup', 5);
    const [titan, two] = [field(g, 'Titan', 'bob'), yard(g, 'Bear')];
    const go = (replies: Kinds) => (x: GameState) => useIts(x, comet, {}, { ...these(two), ...says('Player'), ...replies });
    const n = (x: GameState) => counters(x, comet, 'loyalty');
    const squirrels = rolled(g, go({}), (x) => coins(x).length > 0);
    expect([n(squirrels), coins(squirrels).map((x) => has(squirrels, x, 'haste')), uses(squirrels, comet)]).toEqual([7, [true, true], []]);
    const back = rolled(g, go(these(two)), (x) => zone(x, two) === 'hand');
    expect([n(back), uses(back, comet)]).toEqual([4, []]);
    const hit = rolled(g, go(says('Player')), (x) => n(x) === 3);
    expect(hit.players.bob!.life + hit.players.alice!.life).toBe(35);
    const bite = rolled(g, go({ ...says('Creature'), ...these(titan) }), (x) => n(x) === 3);
    expect(bite.objects[titan]!.damage).toBe(5);
    // A six: two more times this turn.
    let s = rolled(g, go({}), (x) => n(x) === 6);
    expect(uses(s, comet)).toHaveLength(1);
    s = rolled(s, go({}), (x) => n(x) === 8);
    expect(uses(s, comet)).toHaveLength(1);
    s = rolled(s, go({}), (x) => n(x) === 10);
    expect([uses(s, comet), uses(mine(s), comet).length]).toEqual([[], 1]);
  });

  it('Fblthp, Lost on the Range: plotted from the top', () => {
    const g = game(['Fblthp, Lost on the Range', NINE, FOREST]);
    field(g, 'Fblthp, Lost on the Range');
    const [nine] = onTop(g, 'alice', 'Nine');
    const plots = (x: GameState) => legalActions(x, 'alice').filter((a) => a.type === 'plot');
    expect(plots(g)).toEqual([]);
    mana(g);
    expect(plots(g).map((a) => (a as { object: string }).object)).toEqual([nine]);
    const s = act(g, plots(g)[0]!);
    expect([zone(s, nine!), spent(s)]).toEqual(['exile', 111]);
    expect(casts(s, nine!)).toEqual([]);
    const t = mine(s);
    drain(t);
    expect(life(settle(act(t, casts(t, nine!)[0]! as never)), 'alice')).toEqual([29]);
    // Not a land; not on their turn.
    const h = structuredClone(g);
    onTop(h, 'alice', 'Woods');
    expect(plots(h)).toEqual([]);
    const his = later(g);
    mana(his);
    expect(plots(seconds(his, 'alice'))).toEqual([]);
  });

  it('Market Gnome: exiled to craft, from the battlefield', () => {
    const g = game(['Market Gnome', 'Throne of the Grim Captain // The Grim Captain', 'Dire Flail // Dire Blunderbuss']);
    const [gnome, flail] = [field(g, 'Market Gnome'), field(g, 'Dire Flail // Dire Blunderbuss')];
    const n = hand(g);
    const s = dies(g, gnome);
    expect([life(s, 'alice'), hand(s) - n]).toEqual([[21], 1]);
    mana(g);
    const m = hand(g);
    const craft = uses(g, flail).at(-1)!;
    const t = settle(act(g, { ...craft, costs: { exile: [gnome] }, autoTap: true } as never));
    expect([zone(t, gnome), life(t, 'alice'), hand(t) - m]).toEqual(['exile', [21], 1]);
    // From the graveyard it is no use.
    const h = game(['Market Gnome', 'Dire Flail // Dire Blunderbuss']);
    const [dead, other] = [yard(h, 'Market Gnome'), field(h, 'Dire Flail // Dire Blunderbuss')];
    mana(h);
    const u = settle(act(h, { ...uses(h, other).at(-1)!, costs: { exile: [dead] }, autoTap: true } as never));
    expect([zone(u, dead), life(u, 'alice')]).toEqual(['exile', [20]]);
  });

  it('Squall, Gunblade Duelist', () => {
    const g = three(['Squall, Gunblade Duelist', BEAR, TITAN, ELF]);
    const s = say(g, 'Squall, Gunblade Duelist', {}, enters_({ choice: '7' }));
    const [bear, titan] = [field(s.g, 'Bear'), field(s.g, 'Titan')];
    const at = (list: [string, object][]) => settle(attacks(settle(mine(s.g), {}, (x) => x.pending?.kind === 'declare_attackers'), list, 'alice'), {}, (x) => !x.pending && !x.stack.length);
    expect(life(at([[bear, bob]]), 'bob', 'carol')).toEqual([20, 20]);
    expect(life(at([[titan, bob], [bear, carol]]), 'bob', 'carol')).toEqual([17, 20]);
    expect(life(at([[titan, carol], [bear, carol]]), 'bob', 'carol')).toEqual([20, 17]);
    // Theirs count as well, against another; not against you.
    const his = structuredClone(s.g);
    const big = field(his, 'Titan', 'bob');
    const f = facing(his);
    const from = (target: object) => settle(attacks(f, [[big, target]]), {}, (x) => !x.pending && !x.stack.length);
    expect([life(from(carol), 'alice', 'carol'), life(from(alice), 'alice', 'carol')]).toEqual([[20, 17], [20, 20]]);
  });

  it('Loathsome Troll: a d20 from the graveyard', () => {
    const g = game(['Loathsome Troll']);
    const id = yard(g, 'Loathsome Troll');
    mana(g);
    const go = (x: GameState) => useIts(x, id);
    expect(rolled(g, go, (x) => zone(x, id) === 'library').zones.library.alice![0]).toBe(id);
    expect(hand(rolled(g, go, (x) => zone(x, id) === 'hand')) - hand(g)).toBe(1);
    expect(rolled(g, go, (x) => zone(x, id) === 'battlefield').objects[id]!.tapped).toBe(true);
    const h = game(['Loathsome Troll']);
    const there = field(h, 'Loathsome Troll');
    mana(h);
    expect(uses(h, there)).toEqual([]);
  });

  it('Nihiloor', () => {
    const g = three(['Nihiloor', BEAR, TITAN, ELF, card('Big', 'Creature — Ox', '{0}', '', { power: '9', toughness: '9' })]);
    const [big, elf, bear, ox, theirs] = [field(g, 'Titan'), field(g, 'Two'), field(g, 'Bear', 'bob'), field(g, 'Big', 'bob'), field(g, 'Titan', 'carol')];
    const asks: Kinds = {
      choose_objects: ((p: Asked, x: GameState) => ({ kind: 'choose_objects', objects: [big, elf].filter((y) => p.candidates.includes(y) && !x.objects[y]!.tapped).slice(0, 1) })) as never,
      trigger_targets: ((p: { prompts: { candidates: { object: string }[] }[] }) => ({ kind: 'trigger_targets', targets: [[p.prompts[0]!.candidates[0]!]] })) as never,
    };
    const s = say(g, 'Nihiloor', {}, asks).g;
    // Titan (7) for Bob's Bear, not the Ox; the Elf (1) is too small for Carol's Titan.
    expect([owner(s, bear, ox, theirs), s.objects[big]!.tapped, s.objects[elf]!.tapped]).toEqual([['alice', 'bob', 'carol'], true, true]);
    const t = attacking(mine(s), [bear, elf], {}, carol);
    expect(life(t, 'alice', 'bob', 'carol')).toEqual([22, 18, 20]);
    // For as long as she controls Nihiloor.
    const n = s.zones.battlefield.find((x) => s.objects[x]!.card === 'Nihiloor')!;
    expect(owner(dies(s, n), bear)).toEqual(['bob']);
  });

  it('The Prismatic Piper, Faceless One, Clara Oswald: a color before the game begins', () => {
    const extra = ['The Prismatic Piper', 'Faceless One', 'Clara Oswald'].map((n) => CARD[n]!);
    const deck_ = (n: string) => [...Array.from({ length: 40 }, () => 'Forest'), n];
    const begin = (n: string, m?: string) => start({ format: 'commander', extra, mulligan: true, decks: { alice: deck_(n), ...(m ? { bob: deck_(m) } : {}) }, commanders: { alice: [n], ...(m ? { bob: [m] } : {}) } });
    const color = (g: GameState, who: string, c: string) => act(g, { type: 'choose', player: who, answer: { kind: 'choose_option', choice: c } } as never);
    const g = begin('The Prismatic Piper', 'Clara Oswald');
    expect([g.pending?.kind, g.pending?.player]).toEqual(['choose_option', 'alice']);
    refused(() => color(g, 'alice', 'C'));
    refused(() => color(g, 'bob', 'U'));
    const s = color(g, 'alice', 'U');
    expect(s.pending?.player).toBe('bob');
    const t = color(s, 'bob', 'R');
    expect(t.pending?.kind).toBe('mulligan');
    const [piper, clara] = ['alice', 'bob'].map((p) => t.zones.command.find((x) => t.objects[x]!.owner === p)!);
    expect([now(t, piper!).colors, now(t, clara!).colors]).toEqual([['U'], ['R']]);
    // Its color identity too (CR 903.4), and it stays that color.
    expect(t.cards[t.objects[piper!]!.card]!.colorIdentity).toEqual(['U']);
    const one = color(begin('Faceless One'), 'alice', 'G');
    expect(now(one, one.zones.command[0]!).colors).toEqual(['G']);
    // In the deck it is colorless.
    const plain = start({ extra });
    const id = field(plain, 'The Prismatic Piper');
    expect(now(plain, id).colors).toEqual([]);
  });
});

describe('hybrid mana (CR 107.4e): any of its colors, whichever can be made', () => {
  const PRICE = { a: '{R/U}', b: '{R/U}{R/U}', c: '{R/U}{U/B}', d: '{2/W}{2/W}', e: '{1}{G/W}{G/W}{G/W}' };
  const CARDS = Object.entries(PRICE).map(([n, cost]) => card(n, 'Instant', cost, 'You gain 1 life.'));
  const listed = (name: string, sources: Record<string, number>, pool: Record<string, number> = {}) => {
    const g = game([...CARDS, PLAIN, card('Swamp', 'Basic Land — Swamp', '', ''), card('User', 'Creature — Elf', '{0}', '{R/U}: You gain 1 life.', { power: '1', toughness: '1' })]);
    for (const [l, n] of Object.entries(sources)) lands(g, 'alice', n, l);
    Object.assign(g.players.alice!.pool, pool);
    const id = name === 'User' ? field(g, 'User') : give(g, 'alice', name, 'hand');
    const [way] = name === 'User' ? uses(g, id) : casts(g, id);
    if (!way) return null;
    const s = settle(act(g, { ...way, autoTap: true } as never));
    expect(life(s, 'alice')).toEqual([21]);
    return s.zones.battlefield.filter((x) => s.objects[x]!.tapped).length;
  };

  it('from lands', () => {
    expect([listed('a', { Island: 1 }), listed('a', { Mountain: 1 }), listed('a', { Forest: 3 }), listed('User', { Island: 1 })]).toEqual([1, 1, null, 1]);
    expect([listed('b', { Island: 1, Mountain: 1 }), listed('b', { Island: 2 }), listed('b', { Island: 1, Forest: 1 })]).toEqual([2, 2, null]);
    expect([listed('c', { Mountain: 1, Island: 1 }), listed('c', { Island: 1, Swamp: 1 }), listed('c', { Mountain: 2, Forest: 1 })]).toEqual([2, 2, null]);
    expect([listed('e', { Plains: 2, Forest: 1, Island: 1 }), listed('e', { Plains: 1, Forest: 1, Island: 2 })]).toEqual([4, null]);
  });

  it('two generic mana only if there is no white', () => {
    expect([listed('d', { Plains: 2 }), listed('d', { Plains: 1, Island: 2 }), listed('d', { Island: 4 }), listed('d', { Island: 3 }), listed('d', { Plains: 2, Island: 4 })]).toEqual([2, 3, 4, null, 2]);
  });

  it('from the pool: the one the other symbol has no use for', () => {
    expect([listed('c', {}, { U: 1, R: 1 }), listed('c', {}, { U: 1, B: 1 }), listed('c', {}, { U: 2 }), listed('c', {}, { R: 1, G: 1 })]).toEqual([0, 0, 0, null]);
    expect(listed('c', { Mountain: 1 }, { U: 1 })).toBe(1);
  });
});
