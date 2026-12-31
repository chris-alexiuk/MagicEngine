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

/** The most played cards that were still by hand, second round: grammar/basalt.ts. */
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

describe('choices of players, and what is done to each spell', () => {
  it('Sower of Discord: what one loses, the other loses', () => {
    const g = three(['Sower of Discord', BURN]);
    let options: string[] = [];
    const pair: Kinds = { as_enters: ((p: Asked) => { options = p.options; return { kind: 'as_enters', choice: p.options.find((x) => /Bob and Carol/.test(x)) }; }) as never };
    const { g: s } = say(g, 'Sower of Discord', {}, pair);
    expect(options.length).toBe(3);
    const a = say(s, 'Burn', at_('bob')).g;
    expect(life(a, 'alice', 'bob', 'carol')).toEqual([20, 18, 18]);
    const b = say(s, 'Burn', at_('carol')).g;
    expect(life(b, 'alice', 'bob', 'carol')).toEqual([20, 18, 18]);
    const c = say(s, 'Burn', at_('alice')).g;
    expect(life(c, 'alice', 'bob', 'carol')).toEqual([18, 20, 20]);
  });

  it('Victory Chimes: a player of your choice', () => {
    const g = game(['Victory Chimes']);
    const it_ = field(g, 'Victory Chimes');
    drain(g);
    const ways = legalActions(g, 'alice').filter((a) => a.type === 'activate_mana' && a.object === it_) as { choice?: string }[];
    expect(ways.map((a) => a.choice ?? 'me').sort()).toEqual(['bob', 'me']);
    const [own, his] = [ways.find((a) => !a.choice)!, ways.find((a) => a.choice)!].map((a) => act(g, a as never));
    expect([own!.players.alice!.pool.C, own!.players.bob!.pool.C]).toEqual([1, 0]);
    expect([his!.players.alice!.pool.C, his!.players.bob!.pool.C]).toEqual([0, 1]);
    // It untaps in each other player's untap step.
    expect(later(own!).objects[it_]!.tapped).toBe(false);
  });

  it('Whirlwind Denial: each of them, unless they pay', () => {
    const g = game(['Whirlwind Denial', ZIP]);
    const s0 = seconds(g);
    let s = s0;
    for (let i = 0; i < 2; i++) s = act(s, { type: 'cast', player: 'bob', object: give(s, 'bob', 'Zip', 'hand') } as never);
    s = seconds(s, 'alice');
    mana(s);
    const none1 = say(s, 'Whirlwind Denial', {}, NO).g;
    expect(life(none1, 'bob')).toEqual([20]);
    const paid = structuredClone(s);
    mana(paid, 'bob', 0);
    lands(paid, 'bob', 4);
    let asks = 0;
    const one = say(paid, 'Whirlwind Denial', {}, { pay: (() => ({ kind: 'pay', pay: asks++ === 0 })) as never }).g;
    expect(asks).toBe(2);
    expect(life(one, 'bob')).toEqual([21]);
  });

  it("Chef's Kiss: yours, and a copy, at whatever chance picks", () => {
    const g = three(["Chef's Kiss", BURN, BEAR]);
    const own = field(g, 'Bear');
    const his = field(g, 'Bear', 'bob');
    const s = seconds(g);
    const cast_ = act(s, { type: 'cast', player: 'bob', object: give(s, 'bob', 'Burn', 'hand'), ...aim(own) } as never);
    const now_ = seconds(cast_, 'alice');
    mana(now_);
    const seen = new Set<string>();
    for (let seed = 1; seed < 30; seed++) {
      const x = structuredClone(now_);
      (x as unknown as { rng: number }).rng = seed * 7919;
      const t = say(x, "Chef's Kiss", aim(spellOnTop(x))).g;
      expect([life(t, 'alice'), zone(t, own)]).toEqual([[20], 'battlefield']);
      const dealt = (20 - t.players.bob!.life) + (20 - t.players.carol!.life) + (zone(t, his) === 'graveyard' ? 2 : 0);
      seen.add(`${dealt} ${life(t, 'bob', 'carol').join()}`);
    }
    // Two spells of 2 each: 4 in all, unless both hit the same Bear.
    expect([...seen].every((x) => x.startsWith('4') || x.startsWith('2 20,20'))).toBe(true);
    expect(seen.size).toBeGreaterThan(3);
  });

  it('Boltbender: new targets for whichever you like', () => {
    const g = game(['Boltbender', BURN, BEAR]);
    const own = field(g, 'Bear');
    const bender = give(g, 'alice', 'Boltbender', 'hand');
    mana(g);
    let s = act(g, { type: 'cast', player: 'alice', object: bender, alt: 'disguise' } as never);
    s = settle(s);
    s = seconds(s);
    s = act(s, { type: 'cast', player: 'bob', object: give(s, 'bob', 'Burn', 'hand'), ...aim(own) } as never);
    s = seconds(s, 'alice');
    mana(s);
    const up = legalActions(s, 'alice').find((a) => a.type === 'turn_face_up')!;
    const t = settle(act(s, up), { ...yes, copy_targets: { kind: 'copy_targets', targets: [[bob]] } as never });
    expect([life(t, 'bob'), zone(t, own)]).toEqual([[18], 'battlefield']);
  });
});

describe('as something enters', () => {
  it('Displaced Dinosaurs: every historic permanent a 7/7', () => {
    const g = game(['Displaced Dinosaurs', card('Rock', 'Artifact', '{0}', '{T}: Add {C}.'), BEAR, card('Hero', 'Legendary Creature — Human', '{0}', '', { power: '1', toughness: '1' })]);
    const before = field(g, 'Rock');
    const dino = field(g, 'Displaced Dinosaurs');
    const { g: s, id } = say(g, 'Rock');
    expect([size(s, id), now(s, id).types, now(s, id).subtypes]).toEqual([[7, 7], ['Artifact', 'Creature'], ['Dinosaur']]);
    expect(now(s, before).types).toEqual(['Artifact']);
    const hero = say(s, 'Hero');
    expect([size(hero.g, hero.id), [...now(hero.g, hero.id).subtypes].sort()]).toEqual([[7, 7], ['Dinosaur', 'Human']]);
    const bear = say(s, 'Bear');
    expect(size(bear.g, bear.id)).toEqual([2, 2]);
    // It stays one without Displaced Dinosaurs.
    expect(size(dies(s, dino), id)).toEqual([7, 7]);
  });

  it("Greymond, Avacyn's Stalwart: two abilities for your Humans", () => {
    const g = game(["Greymond, Avacyn's Stalwart", card('Monk', 'Creature — Human', '{0}', '', { power: '1', toughness: '1' }), BEAR]);
    const [monk, bear] = [field(g, 'Monk'), field(g, 'Bear')];
    const { g: s, id } = say(g, "Greymond, Avacyn's Stalwart", {}, { as_enters: { kind: 'as_enters', choice: 'vigilance and lifelink' } as never });
    expect(['first_strike', 'vigilance', 'lifelink'].map((k) => has(s, monk, k))).toEqual([false, true, true]);
    expect([has(s, id, 'lifelink'), has(s, bear, 'lifelink')]).toEqual([true, false]);
  });

  it('Hulking Metamorph: the size it was cast with', () => {
    const g = game(['Hulking Metamorph', card('Flier', 'Creature — Bird', '{0}', 'Flying', { power: '1', toughness: '1' })]);
    const bird = field(g, 'Flier');
    const as_: Kinds = { as_enters: { kind: 'as_enters', copy: bird } as never };
    const big = say(g, 'Hulking Metamorph', {}, as_);
    expect([size(big.g, big.id), has(big.g, big.id, 'flying'), now(big.g, big.id).types.slice().sort()]).toEqual([[7, 7], true, ['Artifact', 'Creature']]);
    const small = say(g, 'Hulking Metamorph', { alt: 'prototype' }, as_);
    expect([size(small.g, small.id), has(small.g, small.id, 'flying')]).toEqual([[3, 3], true]);
  });

  it('Valki, God of Lies: a creature from each hand, and its shape', () => {
    const g = three(['Valki, God of Lies // Tibalt, Cosmic Impostor', TITAN, ZIP, card('Ogre', 'Creature — Ogre', '{3}', 'Trample', { power: '4', toughness: '4' })]);
    ['bob', 'carol'].forEach((p) => emptied(g, p));
    const [titan, ogre] = [give(g, 'bob', 'Titan', 'hand'), give(g, 'bob', 'Ogre', 'hand')];
    const hers = give(g, 'carol', 'Zip', 'hand');
    const { g: s, id } = say(g, 'Valki, God of Lies // Tibalt, Cosmic Impostor', {}, { ...these(ogre) });
    expect(zones(s, titan, ogre, hers)).toEqual(['hand', 'exile', 'hand']);
    mana(s);
    const t = activate(s, id, /Choose a creature card/, { x: 3 }, { ...these(ogre) });
    expect([size(t, id), has(t, id, 'trample')]).toEqual([[4, 4], true]);
    // Until Valki leaves.
    expect(zones(dies(s, id), ogre)).toEqual(['hand']);
  });

  it('Tibalt, Cosmic Impostor: an emblem to play what he exiled', () => {
    const g = game(['Valki, God of Lies // Tibalt, Cosmic Impostor', card('Blue One', 'Creature — Fish', '{U}{U}', '', { power: '1', toughness: '1' })]);
    const [hers] = onTop(g, 'bob', 'Blue One');
    const { g: s, id } = say(g, 'Valki, God of Lies // Tibalt, Cosmic Impostor', { face: 1 });
    expect(s.objects[id]!.counters.loyalty).toBe(5);
    const t = activate(s, id, /Exile the top card/);
    expect([zone(t, hers!), t.objects[id]!.counters.loyalty]).toEqual(['exile', 7]);
    drain(t);
    lands(t, 'alice', 2);
    const cast_ = casts(t, hers!);
    expect(cast_.length).toBeGreaterThan(0);
    const u = settle(act(t, cast_[0]!));
    expect(owner(u, hers!)).toEqual(['alice']);
    // The emblem outlasts him.
    const gone = structuredClone(t);
    gone.objects[id]!.counters.loyalty = 0;
    expect(casts(settle(pass(pass(gone))), hers!).length + casts(mine(gone), hers!).length).toBeGreaterThan(0);
  });

  it('Rootpath Purifier: basic, in play and in the library', () => {
    const g = game(['Rootpath Purifier', HILL, free('Seek', 'Sorcery', 'Search your library for a basic land card, put it onto the battlefield, then shuffle.'), free('Waste', 'Instant', 'Destroy target nonbasic land.')]);
    const hill = field(g, 'Hill');
    const [deep] = onTop(g, 'alice', 'Hill');
    refused(() => say(g, 'Seek', {}, { search: { kind: 'search', objects: [deep] } as never }));
    field(g, 'Rootpath Purifier');
    const s = say(g, 'Seek', {}, find(deep!)).g;
    expect(zone(s, deep!)).toBe('battlefield');
    refused(() => say(s, 'Waste', aim(hill)));
    const his = field(s, 'Hill', 'bob');
    expect(zone(say(s, 'Waste', aim(his)).g, his)).toBe('graveyard');
  });
});

describe('searching, exiling and coming back', () => {
  it('Burning-Rune Demon: two cards, and an opponent picks', () => {
    const g = game(['Burning-Rune Demon', ZIP, GROW]);
    const [zip, grow, zip2] = onTop(g, 'alice', 'Zip', 'Grow', 'Zip');
    let asked = '';
    const his: Kinds = { choose_objects: ((p: Asked) => { asked = p.player; return { kind: 'choose_objects', objects: [grow] }; }) as never };
    const s = say(g, 'Burning-Rune Demon', {}, { ...yes, ...find(zip!, grow!), ...his }).g;
    expect([asked, ...zones(s, zip!, grow!)]).toEqual(['bob', 'graveyard', 'hand']);
    refused(() => say(g, 'Burning-Rune Demon', {}, { ...yes, search: { kind: 'search', objects: [zip] } as never }));
    refused(() => say(g, 'Burning-Rune Demon', {}, { ...yes, search: { kind: 'search', objects: [zip, zip2] } as never }));
  });

  it('Signal the Clans: three names, one at random', () => {
    const g = game(['Signal the Clans', BEAR, TITAN, WALL]);
    const l = onTop(g, 'alice', 'Bear', 'Titan', 'Wall', 'Bear');
    const got = new Set<string>();
    for (let seed = 1; seed < 25; seed++) {
      const x = structuredClone(g);
      (x as unknown as { rng: number }).rng = seed * 7919;
      const s = say(x, 'Signal the Clans', {}, find(l[0]!, l[1]!, l[2]!)).g;
      const now_ = l.filter((id) => zone(s, id) === 'hand');
      expect(now_.length).toBe(1);
      got.add(now_[0]!);
    }
    expect(got.size).toBe(3);
    const same = say(g, 'Signal the Clans', {}, find(l[0]!, l[1]!, l[3]!)).g;
    expect(zones(same, ...l).includes('hand')).toBe(false);
  });

  it("Calix, Destiny's Hand: until your enchantment leaves", () => {
    const g = game(["Calix, Destiny's Hand", BEAR, card('Glow', 'Enchantment', '{0}', ''), free('Undo', 'Instant', 'Destroy target enchantment.')]);
    const [calix, bear, glow] = [field(g, "Calix, Destiny's Hand"), field(g, 'Bear', 'bob'), field(g, 'Glow')];
    g.objects[calix]!.counters.loyalty = 4;
    const s = activate(g, calix, /Exile target creature or enchantment/, { targets: [[obj(bear)], [obj(glow)]] });
    expect([zone(s, bear), s.objects[calix]!.counters.loyalty]).toEqual(['exile', 1]);
    expect(zone(say(s, 'Undo', aim(glow)).g, bear)).toBe('battlefield');
  });

  it('Abstruse Appropriation: colorless mana for its colors', () => {
    const g = game(['Abstruse Appropriation', card('Mermaid', 'Creature — Merfolk', '{U}{U}', '', { power: '2', toughness: '2' })]);
    const fish = field(g, 'Mermaid', 'bob');
    const s = say(g, 'Abstruse Appropriation', aim(fish)).g;
    expect(zone(s, fish)).toBe('exile');
    const only = (c: string) => { const x = structuredClone(s); drain(x); (x.players.alice!.pool as Record<string, number>)[c] = 2; return casts(x, fish).length; };
    expect([only('C') > 0, only('U') > 0, only('G')]).toEqual([true, true, 0]);
  });

  it('Hofri Ghostforge: a Spirit in its place, until it goes', () => {
    const g = game(['Hofri Ghostforge', BEAR]);
    field(g, 'Hofri Ghostforge');
    const bear = field(g, 'Bear');
    const s = dies(g, bear);
    expect(zone(s, bear)).toBe('exile');
    const [spirit] = tokens(s, 'alice', 'Bear');
    expect([now(s, spirit!).subtypes.slice().sort(), size(s, spirit!)]).toEqual([['Bear', 'Spirit'], [3, 3]]);
    const t = dies(s, spirit!);
    expect([zone(t, bear), tokens(t, 'alice', 'Bear').length]).toEqual(['graveyard', 0]);
  });

  it('Retether: Auras, on creatures only', () => {
    const g = game(['Retether', BEAR, card('Mark', 'Enchantment — Aura', '{0}', 'Enchant creature\nEnchanted creature gets +1/+1.'), card('Pit', 'Enchantment — Aura', '{0}', 'Enchant land'), card('Tag', 'Enchantment — Aura', '{0}', 'Enchant permanent'), HILL]);
    field(g, 'Hill');
    const bear = field(g, 'Bear');
    const [mark, pit, tag] = [yard(g, 'Mark'), yard(g, 'Pit'), yard(g, 'Tag')];
    const s = say(g, 'Retether').g;
    expect(zones(s, mark, pit, tag)).toEqual(['battlefield', 'graveyard', 'battlefield']);
    expect([s.objects[mark]!.attachedTo?.id, s.objects[tag]!.attachedTo?.id]).toEqual([bear, bear]);
  });

  it('Missy: Cybermen, and a choice', () => {
    const g = game(['Missy', BEAR, card('Bot', 'Artifact Creature — Construct', '{0}', '', { power: '1', toughness: '1' })]);
    field(g, 'Missy');
    const [bear, bot] = [field(g, 'Bear', 'bob'), field(g, 'Bot', 'bob')];
    const s = dies(g, bear);
    expect([zone(s, bear), owner(s, bear), s.objects[bear]!.tapped, size(s, bear), now(s, bear).subtypes]).toEqual(['battlefield', ['alice'], true, [2, 2], ['Cyberman']]);
    expect(zone(dies(s, bot), bot)).toBe('graveyard');
    const [hurt, card_] = [/deals 1 damage/, /draw a card/].map((w) => ending(s, pick(w)));
    expect([life(hurt!, 'bob'), hand(hurt!) - hand(s)]).toEqual([[19], 0]);
    expect([life(card_!, 'bob'), hand(card_!) - hand(s)]).toEqual([[20], 1]);
  });

  it('Lightstall Inquisitor: a card of theirs, dearer', () => {
    const g = three(['Lightstall Inquisitor', HILL, card('Two', 'Creature — Elf', '{2}', '', { power: '1', toughness: '1' })]);
    ['bob', 'carol'].forEach((p) => emptied(g, p));
    const [two, hill] = [give(g, 'bob', 'Two', 'hand'), give(g, 'carol', 'Hill', 'hand')];
    const s = say(g, 'Lightstall Inquisitor', {}, every).g;
    expect(zones(s, two, hill)).toEqual(['exile', 'exile']);
    const b = until(s, 'bob', 'main1');
    drain(b, 'bob');
    lands(b, 'bob', 2);
    expect(casts(b, two, 'bob')).toEqual([]);
    lands(b, 'bob', 1);
    const [way] = casts(b, two, 'bob');
    const t = settle(act(b, way!));
    expect([zone(t, two), t.objects[two]!.tapped ?? false]).toEqual(['battlefield', false]);
    const c = until(t, 'carol', 'main1');
    const u = settle(act(c, casts(c, hill, 'carol')[0]!));
    expect([zone(u, hill), u.objects[hill]!.tapped]).toEqual(['battlefield', true]);
  });
});

describe('damage and life', () => {
  it("Olórin's Searing Light: the strongest of each, and its power", () => {
    const g = three(["Olórin's Searing Light", BEAR, TITAN, ZIP]);
    const [bear, titan, hers] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob'), field(g, 'Bear', 'carol')];
    const plain = say(g, "Olórin's Searing Light").g;
    expect([zones(plain, bear, titan, hers), life(plain, 'bob', 'carol')]).toEqual([['battlefield', 'exile', 'exile'], [20, 20]]);
    yard(g, 'Zip'); yard(g, 'Zip');
    expect(life(say(g, "Olórin's Searing Light").g, 'alice', 'bob', 'carol')).toEqual([20, 13, 18]);
  });

  it('Plague of Vermin: round after round', () => {
    const g = game(['Plague of Vermin']);
    const said = ['2', '3', '0', '1', '0', '0'];
    const asked: string[] = [];
    const bids: Kinds = { choose_option: ((p: Asked) => { asked.push(p.player); return { kind: 'choose_option', choice: said.shift()! }; }) as never };
    const s = say(g, 'Plague of Vermin', {}, bids).g;
    expect(asked).toEqual(['alice', 'bob', 'alice', 'bob', 'alice', 'bob']);
    expect(life(s, 'alice', 'bob')).toEqual([18, 16]);
    expect([tokens(s, 'alice', 'Rat').length, tokens(s, 'bob', 'Rat').length]).toEqual([2, 4]);
  });

  it('Genesis of the Daleks: IV', () => {
    const g = three(['Genesis of the Daleks', BEAR, card('Dalek', 'Artifact Creature — Dalek', '{0}', '', { power: '3', toughness: '3' })]);
    const [bear, one] = [field(g, 'Bear', 'bob'), field(g, 'Dalek')];
    field(g, 'Dalek', 'bob');
    const go = (w: RegExp) => chapter(g, 'Genesis of the Daleks', 4, { ...to(bob), ...pick(w) }).g;
    const a = go(/Destroy all Dalek/);
    expect([zones(a, bear, one), life(a, 'alice', 'bob', 'carol')]).toEqual([['battlefield', 'graveyard'], [20, 14, 14]]);
    const b = go(/non-Dalek/);
    expect([zones(b, bear, one), life(b, 'alice', 'bob', 'carol')]).toEqual([['graveyard', 'battlefield'], [20, 20, 20]]);
  });

  it('Imodane, the Pyrohammer: a spell at one creature', () => {
    const BOTH = free('Both', 'Instant', 'Both deals 2 damage to each of up to two target creatures.');
    const g = three(['Imodane, the Pyrohammer', BURN, BOTH, TITAN]);
    field(g, 'Imodane, the Pyrohammer');
    const [t1, t2] = [field(g, 'Titan', 'bob'), field(g, 'Titan', 'bob')];
    expect(life(say(g, 'Burn', aim(t1)).g, 'alice', 'bob', 'carol')).toEqual([20, 18, 18]);
    expect(life(say(g, 'Both', { targets: [[obj(t1), obj(t2)]] }).g, 'bob', 'carol')).toEqual([20, 20]);
    expect(life(say(g, 'Both', { targets: [[obj(t1)]] }).g, 'bob', 'carol')).toEqual([18, 18]);
    expect(life(say(g, 'Burn', at_('bob')).g, 'bob', 'carol')).toEqual([18, 20]);
  });

  it('Enduring Angel: 3 life, once', () => {
    const g = game(['Enduring Angel // Angelic Enforcer', TITAN, BURN]);
    const angel = field(g, 'Enduring Angel // Angelic Enforcer');
    const [a, b] = [field(g, 'Titan', 'bob'), field(g, 'Titan', 'bob')];
    g.players.alice!.life = 10;
    const s = raid(g, [a, b]);
    expect([life(s, 'alice'), now(s, angel).name]).toEqual([[3], 'Angelic Enforcer']);
    expect(size(s, angel)).toEqual([3, 3]);
    expect(() => raid(s, [a], alice)).toThrow('The game is over');
    // Paid down to nothing, it is the same.
    const low = structuredClone(g);
    low.players.alice!.life = 2;
    const t = say(low, 'Burn', at_('alice')).g;
    expect(life(t, 'alice')).toEqual([3]);
  });

  it('Midnight Crusader Shuttle: theirs to choose', () => {
    const g = game(['Midnight Crusader Shuttle', BEAR, TITAN]);
    const cart = field(g, 'Midnight Crusader Shuttle');
    const [bear, titan, pilot] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob'), field(g, 'Titan')];
    const crewed = crew(g, cart, pilot);
    const give_: Kinds = { sacrifice: { kind: 'sacrifice', objects: [bear] } as never };
    const a = at2(crewed, [cart], { ...pick(/sacrifices a creature/), ...give_ });
    expect([zones(a, bear, titan), life(a, 'bob')]).toEqual([['graveyard', 'battlefield'], [17]]);
    const b = at2(crewed, [cart], { ...pick(/gain control/), ...these(titan) });
    expect([owner(b, titan), b.objects[titan]!.tapped, life(b, 'bob')]).toEqual([['alice'], true, [10]]);
    expect(owner(later(b), titan)).toEqual(['bob']);
  });

  it('Admiral Beckett Brass: three Pirates', () => {
    const PIRATE = beast('Pirate', 'Pirate');
    const g = game(['Admiral Beckett Brass', PIRATE, TITAN]);
    field(g, 'Admiral Beckett Brass');
    const l = [1, 2, 3].map(() => field(g, 'Pirate'));
    const titan = field(g, 'Titan', 'bob');
    const three_ = ending(at2(g, l), onto(titan));
    expect(owner(three_, titan)).toEqual(['alice']);
    const two = ending(at2(g, l.slice(0, 2)), onto(titan));
    expect(owner(two, titan)).toEqual(['bob']);
  });

  it('Unstable Glyphbridge: one small creature each; Sandswirl Wanderglyph: no spell and an attack', () => {
    const g = game(['Unstable Glyphbridge // Sandswirl Wanderglyph', BEAR, TITAN, ZIP]);
    const [b1, b2, titan, his] = [field(g, 'Bear'), field(g, 'Bear'), field(g, 'Titan'), field(g, 'Bear', 'bob')];
    const s = say(g, 'Unstable Glyphbridge // Sandswirl Wanderglyph', {}, these(b2, his)).g;
    expect(zones(s, b1, b2, titan, his)).toEqual(['graveyard', 'battlefield', 'graveyard', 'battlefield']);
    const h = game(['Unstable Glyphbridge // Sandswirl Wanderglyph', BEAR, ZIP]);
    const golem = field(h, 'Unstable Glyphbridge // Sandswirl Wanderglyph');
    h.objects[golem]!.face = 1;
    const bear = field(h, 'Bear', 'bob');
    const t = until(h, 'bob', 'main1');
    const zip = give(t, 'bob', 'Zip', 'hand');
    // Having cast one, he can't attack …
    const spoke = settle(act(t, casts(t, zip, 'bob')[0]!));
    refused(() => attacks(settle(spoke, {}, (x) => x.pending?.kind === 'declare_attackers'), [[bear, alice]]));
    // … and having attacked, he can't cast one.
    const went = settle(attacks(facing(h), [[bear, alice]]), calm, (x) => x.active === 'bob' && x.step === 'main2');
    expect(casts(went, give(went, 'bob', 'Zip', 'hand'), 'bob')).toEqual([]);
  });
});

describe('costs and permissions', () => {
  it("Wizard's Rockets: X mana of any colors", () => {
    const g = game(["Wizard's Rockets"]);
    const it_ = field(g, "Wizard's Rockets");
    drain(g);
    (g.players.alice!.pool as Record<string, number>).C = 3;
    const ways = legalActions(g, 'alice').filter((a) => a.type === 'activate_mana' && a.object === it_);
    expect(ways.length).toBeGreaterThan(0);
  });

  it('Moxite Refinery: counters turned to others', () => {
    const g = game(['Moxite Refinery', BEAR, card('Box', 'Artifact', '{0}', '')]);
    const [it_, bear, box] = [field(g, 'Moxite Refinery'), field(g, 'Bear'), field(g, 'Box')];
    plus(g, bear, 3); plus(g, box, 1, 'charge');
    mana(g);
    const off = (object: string, counter: string, n: number) => ({ costs: { removed: [{ object, counter, n }] }, x: n });
    const s = activate(g, it_, /Remove X counters/, { ...off(bear, '+1/+1', 2), modes: [0], ...aim(box) });
    expect([counters(s, bear), counters(s, box, 'charge')]).toEqual([1, 3]);
    refused(() => activate(g, it_, /Remove X counters/, { costs: { removed: [{ object: bear, counter: '+1/+1', n: 1 }, { object: box, counter: 'charge', n: 1 }] }, x: 2, modes: [1], ...aim(bear) }));
  });

  it('Hierophant Bio-Titan, Explosive Singularity: paid with counters, or by tapping', () => {
    const g = game(['Hierophant Bio-Titan', 'Explosive Singularity', BEAR]);
    const l = [1, 2, 3].map(() => field(g, 'Bear'));
    plus(g, l[0]!, 5);
    drain(g);
    Object.assign(g.players.alice!.pool, { G: 2 });
    const titan = give(g, 'alice', 'Hierophant Bio-Titan', 'hand');
    refused(() => act(g, { type: 'cast', player: 'alice', object: titan, costs: { removed: [{ object: l[0], counter: '+1/+1', n: 4 }] } } as never));
    const s = settle(act(g, { type: 'cast', player: 'alice', object: titan, costs: { removed: [{ object: l[0], counter: '+1/+1', n: 5 }] } } as never));
    expect([zone(s, titan), counters(s, l[0]!)]).toEqual(['battlefield', 0]);
    Object.assign(g.players.alice!.pool, { G: 0, R: 7 });
    const boom = give(g, 'alice', 'Explosive Singularity', 'hand');
    refused(() => act(g, { type: 'cast', player: 'alice', object: boom, ...at_('bob'), costs: { crew: l.slice(0, 2) } } as never));
    const t = settle(act(g, { type: 'cast', player: 'alice', object: boom, ...at_('bob'), costs: { crew: l } } as never));
    expect([life(t, 'bob'), t.objects[l[2]!]!.tapped]).toEqual([[10], true]);
    // Offered as one to cast, with what it takes tapped.
    expect(casts(g, boom).length).toBeGreaterThan(0);
  });

  it('Way of the Mind Sculptor: two loyalty or more', () => {
    const g = game(['Way of the Mind Sculptor', card('Sage', 'Planeswalker — Sage', '{0}', '−1: You gain 1 life.\n−2: You gain 2 life.\n+1: You gain 1 life.', { loyalty: '5' })]);
    field(g, 'Way of the Mind Sculptor');
    const sage = field(g, 'Sage');
    g.objects[sage]!.counters.loyalty = 5;
    const n = (w: RegExp) => { const s = activate(g, sage, w); return [hand(s) - hand(g), s.objects[sage]!.counters.loyalty]; };
    expect([n(/−1/), n(/−2/), n(/\+1/)]).toEqual([[0, 4], [1, 3], [0, 6]]);
  });

  it('Erdwal Illuminator: one more, the first time', () => {
    const g = game(['Erdwal Illuminator', free('Look', 'Instant', 'Investigate.'), free('Clue Maker', 'Instant', 'Create a Clue token.')]);
    field(g, 'Erdwal Illuminator');
    const one = say(g, 'Look').g;
    expect(tokens(one, 'alice', 'Clue').length).toBe(2);
    expect(tokens(say(one, 'Look').g, 'alice', 'Clue').length).toBe(3);
    expect(tokens(say(g, 'Clue Maker').g, 'alice', 'Clue').length).toBe(1);
  });

  it('Aluren: small creatures, any time, for anybody', () => {
    const g = game(['Aluren', card('Small', 'Creature — Elf', '{2}{G}', '', { power: '1', toughness: '1' }), card('Big', 'Creature — Elf', '{3}{G}', '', { power: '1', toughness: '1' }), ZIP]);
    field(g, 'Aluren');
    const s = seconds(act(g, casts(g, give(g, 'alice', 'Zip', 'hand'))[0]!));
    drain(s, 'bob');
    const [small, big] = [give(s, 'bob', 'Small', 'hand'), give(s, 'bob', 'Big', 'hand')];
    const [way] = casts(s, small, 'bob');
    expect(casts(s, big, 'bob')).toEqual([]);
    const t = settle(act(s, way!));
    expect([zone(t, small), owner(t, small)]).toEqual(['battlefield', ['bob']]);
    // For its mana cost it has no flash.
    mana(s, 'bob');
    refused(() => act(s, { type: 'cast', player: 'bob', object: small } as never));
  });
});
