import { describe, expect, it } from 'vitest';
import { legalActions, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give } from './helpers.js';
import { lands, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at as at_, card, chapter, counters, dies, firsts, game, has, obj, option, owner, refused, say, zones } from './saying.js';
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

/** The most played cards, from 330 on: grammar/dolmen.ts. */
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

describe('spells turned to something else', () => {
  it('Exterminator Magmarch: another opponent’s permanent', () => {
    const g = game(['Exterminator Magmarch', BEAR, TITAN, BURN], { players: 3 });
    field(g, 'Exterminator Magmarch');
    const [his, hers, other] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'carol'), field(g, 'Titan', 'bob')];
    const seen: string[][] = [];
    const s = say(structuredClone(g), 'Burn', aim(his), picks((p) => (seen.push(p.candidates), [hers]))).g;
    expect([zones(s, his, hers, other), seen.flat()]).toEqual([['graveyard', 'graveyard', 'battlefield'], []]);
    field(g, 'Bear', 'carol');
    const t = say(g, 'Burn', aim(his), picks((p) => (seen.push(p.candidates), [hers]))).g;
    expect([zone(t, hers), seen[0]!.length]).toEqual(['graveyard', 2]);
    expect(life(say(structuredClone(g), 'Burn', at_('bob')).g, 'bob', 'carol')).toEqual([18, 20]);
  });

  it('Beamsplitter Mage, Feather, Radiant Arbiter: others it could target', () => {
    const g = game(['Beamsplitter Mage', 'Feather, Radiant Arbiter', BEAR, GROW, card('Wall', 'Creature — Wall', '{0}', 'Shroud', { power: '0', toughness: '4' })]);
    const [mage, a, b, wall] = [field(g, 'Beamsplitter Mage'), field(g, 'Bear'), field(g, 'Bear'), field(g, 'Wall')];
    const s = say(structuredClone(g), 'Grow', aim(mage), these(b)).g;
    expect([mage, a, b, wall].map((x) => counters(s, x))).toEqual([1, 0, 1, 0]);
    const h = game(['Feather, Radiant Arbiter', BEAR, GROW]);
    const [feather, c, d, his] = [field(h, 'Feather, Radiant Arbiter'), field(h, 'Bear'), field(h, 'Bear'), field(h, 'Bear', 'bob')];
    lands(h, 'alice', 4, 'Forest');
    const t = say(structuredClone(h), 'Grow', aim(feather), { ...these(c, his), ...pay(true) }).g;
    expect([feather, c, d, his].map((x) => counters(t, x))).toEqual([1, 1, 0, 1]);
    const u = say(h, 'Grow', aim(feather), { ...these(c, his), ...pay(false) }).g;
    expect([feather, c, d, his].map((x) => counters(u, x))).toEqual([1, 0, 0, 0]);
  });

  it('Radiate: every other permanent and player', () => {
    const g = game(['Radiate', BEAR, BURN, HILL, free('Bin', 'Instant', 'Exile target card from a graveyard.')]);
    mana(g);
    const [a, b, land] = [field(g, 'Bear'), field(g, 'Bear', 'bob'), field(g, 'Hill')];
    const burn = give(g, 'alice', 'Burn', 'hand');
    let s = act(g, { type: 'cast', player: 'alice', object: burn, targets: [[bob]] } as never);
    const t = say(structuredClone(s), 'Radiate', aim(burn)).g;
    expect([zones(t, a, b, land), life(t, 'alice', 'bob')]).toEqual([['graveyard', 'graveyard', 'battlefield'], [18, 18]]);
    const gone = yard(g, 'Bear');
    const bin_ = give(g, 'alice', 'Bin', 'hand');
    s = act(g, { type: 'cast', player: 'alice', object: bin_, targets: [[obj(gone)]] } as never);
    refused(() => say(s, 'Radiate', aim(bin_)));
  });

  it('Captured by the Consulate: at the prisoner instead', () => {
    const g = game(['Captured by the Consulate', BEAR, TITAN, card('Shot', 'Instant', '{0}', 'Shot deals 3 damage to any target.'), card('Ping', 'Instant', '{0}', 'Ping deals 3 damage to target player.')]);
    const [prisoner, bear] = [field(g, 'Titan', 'bob'), field(g, 'Bear')];
    wear(g, 'Captured by the Consulate', prisoner);
    const s = later(g);
    const t = say(structuredClone(s), 'Shot', aim(bear), {}, 'hand', 'bob').g;
    expect([zone(t, bear), t.objects[prisoner]!.damage]).toEqual(['battlefield', 3]);
    expect(life(say(s, 'Ping', at_('alice'), {}, 'hand', 'bob').g, 'alice')).toEqual([17]);
  });
});

describe('counters, phasing and turn order', () => {
  it('Me, the Immortal, Skullbriar: what they keep', () => {
    const g = game(['Skullbriar, the Walking Grave', free('Back', 'Sorcery', 'Return target creature card from a graveyard to the battlefield.'), free('Lift', 'Instant', "Return target creature to its owner's hand."), free('Hush', 'Instant', 'Target creature loses all abilities until end of turn.')]);
    const skull = field(g, 'Skullbriar, the Walking Grave');
    plus(g, skull, 3);
    const s = dies(structuredClone(g), skull);
    expect([zone(s, skull), counters(s, skull)]).toEqual(['graveyard', 3]);
    const t = say(s, 'Back', aim(skull)).g;
    expect([counters(t, skull), size(t, skull)]).toEqual([3, [4, 4]]);
    expect(counters(say(t, 'Lift', aim(skull)).g, skull)).toBe(0);
    expect(counters(dies(say(g, 'Hush', aim(skull)).g, skull), skull)).toBe(0);
  });

  it('The Pandorica: shut until it untaps', () => {
    const g = game(['The Pandorica', TITAN]);
    mana(g);
    const [box, titan] = [field(g, 'The Pandorica'), field(g, 'Titan', 'bob')];
    g.objects[titan]!.tapped = true;
    const s = activate(g, box, /phases out/, aim(titan));
    const out = (x: GameState) => !!x.objects[titan]!.phasedOut;
    expect(out(s)).toBe(true);
    const held = mine(s, { may: { kind: 'may', yes: false }, keep_tapped: { kind: 'keep_tapped', objects: [box] } as never });
    expect(out(later(s))).toBe(true);
    expect([held.objects[box]!.tapped, out(held)]).toEqual([true, true]);
    expect(out(mine(s, { keep_tapped: { kind: 'keep_tapped', objects: [] } as never }))).toBe(false);
    const t = say(later(s), 'Smash', aim(box), {}, 'hand', 'bob').g;
    expect([out(t), t.objects[titan]!.tapped]).toEqual([false, false]);
  });

  it('Aeon Engine: the other way round', () => {
    const g = game(['Aeon Engine'], { players: 3 });
    const engine = field(g, 'Aeon Engine');
    g.objects[engine]!.tapped = false;
    const s = activate(g, engine, /Reverse/);
    expect(zone(s, engine)).toBe('exile');
    const seen: string[] = [];
    let t = s;
    for (let i = 0; i < 3; i++) {
      const was = t.active;
      t = settle(t, calm, (x) => x.active !== was);
      seen.push(t.active);
    }
    expect(seen).toEqual(['carol', 'bob', 'alice']);
  });

  it('Inniaz, the Gale Force: to the left', () => {
    const g = game(['Inniaz, the Gale Force', beast('Bird', 'Bird', '{0}', { oracle_text: 'Flying', keywords: ['Flying'] }), BEAR, TITAN], { players: 3 });
    const inniaz = field(g, 'Inniaz, the Gale Force');
    const birds = [field(g, 'Bird'), field(g, 'Bird')];
    const [his, hers, mine_] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'carol'), field(g, 'Titan')];
    const s = attacking(g, [inniaz, ...birds], these(his, hers, mine_));
    expect(owner(s, mine_, his, hers)).toEqual(['bob', 'carol', 'alice']);
  });

  it('Aetherborn Marauder: as many as you like from each', () => {
    const g = game(['Aetherborn Marauder', BEAR]);
    mana(g);
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear')];
    plus(g, a, 3);
    plus(g, b, 2);
    const { g: s, id } = say(g, 'Aetherborn Marauder', {}, option((p) => p.options.at(-1)!));
    expect([counters(s, id), counters(s, a), counters(s, b)]).toEqual([5, 0, 0]);
  });

  it('Stumpsquall Hydra: among it and commanders', () => {
    const g = game(['Stumpsquall Hydra', BEAR]);
    mana(g);
    const [boss, bear] = [field(g, 'Bear', 'bob'), field(g, 'Bear')];
    g.objects[boss]!.commander = true;
    const seen: string[][] = [];
    const { g: s, id } = say(g, 'Stumpsquall Hydra', { x: 3 }, picks((p) => (seen.push(p.candidates), [p.candidates[(seen.length - 1) % p.candidates.length]!])));
    expect([counters(s, id) + counters(s, boss), counters(s, bear), seen[0]!.includes(boss)]).toEqual([3, 0, true]);
  });
});

describe('exile, suspend and the like', () => {
  it('Kang Prime: a nonland card, suspended', () => {
    const g = game(['Kang Prime', HILL, NINE]);
    mana(g);
    const [hill, nine] = onTop(g, 'alice', 'Hill', 'Nine');
    const { g: s } = say(g, 'Kang Prime');
    expect([zones(s, hill!, nine!), counters(s, nine!, 'time')]).toEqual([['exile', 'exile'], 2]);
    const t = mine(s, yes);
    expect([counters(t, nine!, 'time'), life(t, 'alice')]).toEqual([1, [20]]);
    expect(life(mine(t, yes), 'alice')).toEqual([29]);
  });

  it('Rory Williams: first a while in exile', () => {
    const g = game(['Rory Williams']);
    mana(g);
    const { g: s, id } = say(g, 'Rory Williams');
    expect([zone(s, id), counters(s, id, 'time'), tokens(s, 'alice', 'Clue').length]).toEqual(['exile', 3, 1]);
    const t = mine(mine(mine(s, yes), yes), { ...yes, ...to(alice), ...find() });
    expect([zone(t, id), tokens(t, 'alice', 'Clue').length]).toEqual(['battlefield', 1]);
  });

  it('Taster of Wares: theirs to choose from, yours to cast', () => {
    const g = game(['Taster of Wares', ZIP, NINE, BEAR]);
    mana(g);
    g.zones.hand.bob = [];
    const [zip, nine] = [give(g, 'bob', 'Zip', 'hand'), give(g, 'bob', 'Nine', 'hand')];
    const { g: s, id } = say(g, 'Taster of Wares', {}, { ...to(bob), ...picks((p) => [p.candidates.includes(nine) ? nine : p.candidates[0]!]) });
    expect([zones(s, zip, nine), casts(s, nine).length]).toEqual([['hand', 'exile'], 1]);
    expect(casts(dies(s, id), nine).length).toBe(0);
  });

  it('Feral Encounter: a card, then a blow', () => {
    const g = game(['Feral Encounter', BEAR, TITAN, ZIP]);
    mana(g);
    const [titan, his] = [field(g, 'Titan'), field(g, 'Titan', 'bob')];
    const [a, bear] = onTop(g, 'alice', 'Zip', 'Bear', 'Zip', 'Zip', 'Zip');
    const { g: s } = say(g, 'Feral Encounter', {}, these(bear!));
    expect([zones(s, a!, bear!), casts(s, bear!).length]).toEqual([['library', 'exile'], 1]);
    const t = until(s, 'alice', 'main2', onto(titan, his));
    expect(zone(t, his)).toBe('graveyard');
  });

  it('Cloak and Dagger, Entwined: a card in hand or the creature', () => {
    const g = game(['Cloak and Dagger, Entwined', TITAN, NINE, HILL]);
    mana(g);
    const his = field(g, 'Titan', 'bob');
    g.zones.hand.bob = [];
    const [nine, hill] = [give(g, 'bob', 'Nine', 'hand'), give(g, 'bob', 'Hill', 'hand')];
    const go = (what: string) => {
      const seen: string[][] = [];
      const replies = { trigger_targets: { kind: 'trigger_targets', targets: [[bob], [obj(his)]] } as never, look: undefined, choose_objects: ((p: { candidates: string[] }) => (seen.push(p.candidates), { kind: 'choose_objects', objects: p.candidates.includes(what) ? [what] : [] })) as never } as Kinds;
      const { g: s, id } = say(structuredClone(g), 'Cloak and Dagger, Entwined', {}, replies);
      return [zones(s, his, nine), zones(dies(s, id), his, nine), seen.flat().includes(hill)];
    };
    expect(go(his)).toEqual([['exile', 'hand'], ['battlefield', 'hand'], false]);
    expect(go(nine)).toEqual([['battlefield', 'exile'], ['battlefield', 'hand'], false]);
  });

  it('Evelyn, the Covetous: one a turn, of what hers took', () => {
    const g = game(['Evelyn, the Covetous', ZIP, HILL], { players: 3 });
    mana(g);
    const [his] = onTop(g, 'bob', 'Zip');
    const [hers] = onTop(g, 'carol', 'Hill');
    const [my] = onTop(g, 'alice', 'Zip');
    const { g: s } = say(g, 'Evelyn, the Covetous');
    expect([zones(s, his!, hers!, my!), counters(s, his!, 'collection'), casts(s, his!).length, casts(s, hers!).length]).toEqual([['exile', 'exile', 'exile'], 1, 1, 1]);
    const t = settle(act(s, casts(s, his!)[0]!));
    expect([life(t, 'alice'), casts(t, hers!).length, casts(t, my!).length]).toEqual([[21], 0, 0]);
    expect(casts(until(t, 'bob', 'main1'), hers!, 'bob').length).toBe(0);
  });

  it('Shared Fate: from an opponent’s library', () => {
    const g = game(['Shared Fate', ZIP, HILL, free('Shatter', 'Instant', 'Destroy target enchantment.')]);
    const fate = field(g, 'Shared Fate');
    const [his] = onTop(g, 'bob', 'Zip');
    const [my] = onTop(g, 'alice', 'Hill');
    const was = hand(g, 'bob');
    const s = later(g);
    expect([zone(s, my!), hand(s, 'bob'), casts(s, my!, 'bob').length]).toEqual(['exile', was, 1]);
    const t = mine(s);
    expect([zone(t, his!), casts(t, his!).length, casts(t, my!).length]).toEqual(['exile', 1, 0]);
    expect(casts(say(t, 'Shatter', aim(fate)).g, his!).length).toBe(0);
  });

  it('Parallel Thoughts: the pile instead of a draw', () => {
    const g = game(['Parallel Thoughts', ZIP, HILL]);
    mana(g);
    const { g: s } = say(g, 'Parallel Thoughts', {}, { search: ((p: { candidates: string[] }) => ({ kind: 'search', objects: p.candidates.slice(0, 7) })) as never });
    const pile = s.zones.exile.length;
    expect(pile).toBe(7);
    expect(s.zones.exile.every((x) => s.objects[x]!.hiddenFor === '')).toBe(true);
    const n = deck(s).length;
    const t = mine(s, option((p) => p.options.at(-1)!));
    expect([t.zones.exile.length, deck(t).length]).toEqual([6, n]);
    const u = mine(structuredClone(s), option((p) => p.options[0]!));
    expect([u.zones.exile.length, deck(u).length]).toEqual([7, n - 1]);
  });

  it('The Master, Formed Anew: a body of yours', () => {
    const g = game(['The Master, Formed Anew', TITAN]);
    mana(g);
    const titan = field(g, 'Titan');
    const { g: s, id } = say(g, 'The Master, Formed Anew', {}, { ...these(titan), ...enters_({ copy: titan }) });
    expect([zone(s, titan), counters(s, titan, 'takeover'), now(s, id).name, size(s, id)]).toEqual(['exile', 1, 'Titan', [7, 7]]);
  });

  it('Skyway Robber: only if it escaped', () => {
    const g = game(['Skyway Robber', ZIP, BEAR]);
    mana(g);
    const robber = yard(g, 'Skyway Robber');
    const five = ['Zip', 'Zip', 'Bear', 'Bear', 'Bear'].map((n) => yard(g, n));
    const a = casts(g, robber)[0]!;
    const s = settle(act(g, { ...a, costs: { exile: five } } as never));
    expect([zone(s, robber), zones(s, ...five).every((z) => z === 'exile')]).toEqual(['battlefield', true]);
    const t = at2(mine(s), [robber], { ...yes, ...first });
    expect(life(t, 'alice')).toEqual([21]);
    const h = game(['Skyway Robber', ZIP]);
    const plain = field(h, 'Skyway Robber');
    expect(life(at2(h, [plain], yes), 'alice')).toEqual([20]);
  });

  it('Queen Kayla bin-Kroog: one, two and three', () => {
    const cost = (n: number) => beast(`Mv${n}`, 'Bear', `{${n}}`);
    const g = game(['Queen Kayla bin-Kroog', cost(1), cost(2), cost(3), cost(4)]);
    mana(g);
    const queen = field(g, 'Queen Kayla bin-Kroog');
    g.zones.hand.alice = [];
    const ids = ['Mv1', 'Mv1', 'Mv2', 'Mv3', 'Mv4'].map((n) => give(g, 'alice', n, 'hand'));
    const s = activate(g, queen, /Discard all/, {}, first);
    expect([zones(s, ...ids).filter((z) => z === 'battlefield').length, zone(s, ids[4]!), hand(s)]).toEqual([3, 'graveyard', 5]);
  });

  it('Evolving Door: one color more', () => {
    const colored = (name: string, colors: string[], cost: string) => card(name, 'Creature — Bear', cost, '', { power: '2', toughness: '2', colors });
    const g = game(['Evolving Door', colored('Green', ['G'], '{G}'), colored('Two', ['G', 'W'], '{G}{W}'), colored('Three', ['G', 'W', 'U'], '{G}{W}{U}')]);
    mana(g);
    const [door, bear] = [field(g, 'Evolving Door'), field(g, 'Green')];
    const [one, two, three] = onTop(g, 'alice', 'Green', 'Two', 'Three');
    const seen: string[][] = [];
    const s = activate(g, door, /Count the colors/, { costs: { sacrifice: [bear] } }, { ...yes, ...pay(true), search: ((p: { candidates: string[] }) => (seen.push(p.candidates), { kind: 'search', objects: [two] })) as never });
    expect([seen[0]!.includes(two!), seen[0]!.includes(one!), seen[0]!.includes(three!), zone(s, two!)]).toEqual([true, false, false, 'battlefield']);
  });
});

describe('combat', () => {
  it('Seeker of Slaanesh: at least one attacks', () => {
    const g = game(['Seeker of Slaanesh', BEAR]);
    field(g, 'Seeker of Slaanesh');
    const [a, b] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    const s = facing(g);
    refused(() => attacks(structuredClone(s), []));
    expect(attacks(structuredClone(s), [[a, alice]])).toBeTruthy();
    expect(attacks(s, [[a, alice], [b, alice]])).toBeTruthy();
  });

  it('Meandering Towershell, Noctis: back in the next attack', () => {
    const g = game(['Meandering Towershell', 'Noctis, Heir Apparent', TITAN]);
    mana(g);
    const shell = field(g, 'Meandering Towershell');
    const s = attacking(g, [shell]);
    expect(zone(s, shell)).toBe('exile');
    const t = until(later(s), 'alice', 'declare_attackers');
    const u = settle(t, calm, (x) => x.step === 'main2');
    expect([zone(u, shell), u.objects[shell]!.tapped, life(u, 'bob')[0]! < 20]).toEqual(['battlefield', true, true]);
    const h = game(['Noctis, Heir Apparent', TITAN]);
    mana(h);
    const noctis = field(h, 'Noctis, Heir Apparent');
    field(h, 'Titan', 'bob');
    const v = activate(h, noctis, /Exile/);
    expect(zone(v, noctis)).toBe('exile');
    const w = until(v, 'alice', 'main2');
    expect([zone(w, noctis), life(w, 'bob')[0]! < 20]).toEqual(['battlefield', true]);
  });

  it('Balthier and Fran, Sulu, Heart of Kiran: crews', () => {
    const CART = card('Cart', 'Artifact — Vehicle', '{0}', 'Crew 3', { power: '3', toughness: '3' });
    const g = game(['Balthier and Fran', CART, BEAR]);
    const [fran, cart, bear] = [field(g, 'Balthier and Fran'), field(g, 'Cart'), field(g, 'Bear')];
    lands(g, 'alice', 3, 'Mountain');
    refused(() => crew(structuredClone(g), cart, bear));
    g.players.alice!.pool = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 } as never;
    const s = attacking(crew(g, cart, fran), [cart], { ...pay(false) });
    expect(s.step).toBe('declare_attackers');
    const h = game(['Sulu, Heroic Helmsman', CART]);
    const [sulu, cart2] = [field(h, 'Sulu, Heroic Helmsman'), field(h, 'Cart')];
    expect(now(crew(h, cart2, sulu), cart2).types).toContain('Creature');
    const k = game(['Heart of Kiran', card('Jace', 'Legendary Planeswalker — Jace', '{0}', '+1: Draw a card.', { loyalty: '3' })]);
    const [heart, jace] = [field(k, 'Heart of Kiran'), field(k, 'Jace')];
    k.objects[jace]!.counters.loyalty = 3;
    const t = activate(k, heart, /loyalty counter/, { costs: { removed: [{ object: jace, counter: 'loyalty', n: 1 }] } });
    expect([[...now(t, heart).types].includes('Creature'), counters(t, jace, 'loyalty')]).toEqual([true, 2]);
  });

  it('Balthier and Fran: a second combat, once', () => {
    const CART = card('Cart', 'Artifact — Vehicle', '{0}', 'Crew 1', { power: '3', toughness: '3' });
    const g = game(['Balthier and Fran', CART]);
    const [fran, cart] = [field(g, 'Balthier and Fran'), field(g, 'Cart')];
    const s = crew(g, cart, fran);
    const asked: string[] = [];
    let t = attacking(s, [cart], { pay: ((p: { player: string }) => (asked.push(p.player), { kind: 'pay', pay: false })) as never });
    t = until(t, 'alice', 'main2');
    expect(asked).toEqual(['alice']);
  });

  it('Portal Manipulator: at somebody else', () => {
    const g = game(['Portal Manipulator', BEAR], { players: 3 });
    const [a, b] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    let s = attacks(facing(g), [[a, alice], [b, alice]]);
    s = seconds(s, 'alice');
    mana(s);
    const { g: t } = say(s, 'Portal Manipulator', {}, { trigger_targets: { kind: 'trigger_targets', targets: [[carol], [obj(a), obj(b)]] } as never });
    expect(life(settle(t, calm, (x) => x.step === 'main2'), 'alice', 'carol')).toEqual([20, 16]);
  });

  it('Total War: whoever stayed home', () => {
    const g = game(['Total War', BEAR, card('Wall', 'Creature — Wall', '{0}', '', { power: '0', toughness: '4' })]);
    field(g, 'Total War');
    const [a, home, tapped, wall] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Wall', 'bob')];
    const s = facing(g);
    s.objects[tapped]!.tapped = true;
    const fresh = give(s, 'bob', 'Bear', 'battlefield');
    s.objects[fresh]!.sick = true;
    const t = settle(attacks(s, [[a, alice]]), calm, (x) => x.step === 'main2');
    expect(zones(t, a, home, tapped, wall, fresh)).toEqual(['battlefield', 'graveyard', 'battlefield', 'battlefield', 'battlefield']);
  });

  it('Ascent of the Worthy: one takes it all', () => {
    const g = game(['Ascent of the Worthy', TITAN, BEAR, BURN]);
    mana(g);
    const [titan, bear] = [field(g, 'Titan'), field(g, 'Bear')];
    const { g: s } = say(g, 'Ascent of the Worthy', {}, these(titan));
    const t = say(s, 'Burn', aim(bear)).g;
    expect([zone(t, bear), t.objects[titan]!.damage]).toEqual(['battlefield', 2]);
    expect(life(say(t, 'Burn', at_('alice')).g, 'alice')).toEqual([18]);
  });

  it('Spiny Starfish: as often as it regenerated', () => {
    const g = game(['Spiny Starfish']);
    mana(g);
    const star = field(g, 'Spiny Starfish');
    let s = activate(activate(g, star, /Regenerate/), star, /Regenerate/);
    s = dies(dies(s, star), star);
    expect(zone(s, star)).toBe('battlefield');
    expect(tokens(later(s), 'alice', 'Starfish Token').length).toBe(2);
    const quiet = game(['Spiny Starfish']);
    field(quiet, 'Spiny Starfish');
    expect(tokens(later(quiet), 'alice', 'Starfish Token').length).toBe(0);
  });
});

describe('what may be cast, and for what', () => {
  it('Cobra Trap, Summoning Trap: after what an opponent did', () => {
    const RUIN = free('Ruin', 'Instant', 'Destroy target land.');
    const NO_ = free('No', 'Instant', 'Counter target spell.');
    const g = game(['Cobra Trap', 'Summoning Trap', RUIN, NO_, BEAR]);
    const [land] = lands(g, 'alice', 3);
    const cobra = give(g, 'alice', 'Cobra Trap', 'hand');
    expect(casts(g, cobra).length).toBe(0);
    const own = say(structuredClone(g), 'Ruin', aim(land!)).g;
    expect(casts(own, cobra).length).toBe(0);
    const s = seconds(say(seconds(structuredClone(g)), 'Ruin', aim(land!), {}, 'hand', 'bob').g, 'alice');
    expect(casts(s, cobra).length).toBe(1);
    expect(tokens(settle(act(s, casts(s, cobra)[0]!)), 'alice', 'Snake Token').length).toBe(4);
    const trap = give(g, 'alice', 'Summoning Trap', 'hand');
    expect(casts(g, trap).length).toBe(0);
    const bear = give(g, 'alice', 'Bear', 'hand');
    let t = act(g, { type: 'cast', player: 'alice', object: bear } as never);
    t = say(seconds(t), 'No', aim(bear), {}, 'hand', 'bob').g;
    t = seconds(t, 'alice');
    expect([zone(t, bear), casts(t, trap).length]).toEqual(['graveyard', 1]);
  });

  it('Weftwalking: the first of each on their turn', () => {
    const g = game(['Weftwalking', NINE, ZIP]);
    field(g, 'Weftwalking');
    const [a, b] = [give(g, 'alice', 'Nine', 'hand'), give(g, 'alice', 'Nine', 'hand')];
    const s = settle(act(g, casts(g, a)[0]!));
    expect([life(s, 'alice'), casts(s, b).length]).toEqual([[29], 0]);
    const his = give(s, 'bob', 'Nine', 'hand');
    const t = later(s);
    expect(casts(t, his, 'bob').length).toBe(1);
    const zip = say(t, 'Zip', {}, {}, 'hand', 'bob').g;
    expect(casts(zip, his, 'bob').length).toBe(0);
  });

  it('Dragon’s Smile: what it takes, for nothing', () => {
    const g = game(["Dragon's Smile", NINE, TITAN]);
    const [ship, titan] = [field(g, "Dragon's Smile"), field(g, 'Titan')];
    const top = onTop(g, 'bob', ...Array.from({ length: 6 }, () => 'Nine'));
    const s = at2(crew(g, ship, titan), [ship]);
    const n = size(s, ship)[0]!;
    expect(zones(s, ...top).filter((z) => z === 'exile').length).toBe(n);
    expect(casts(s, top[0]!).length).toBe(1);
    const t = settle(act(s, casts(s, top[0]!)[0]!));
    expect([life(t, 'alice'), casts(t, top[1]!).length]).toEqual([[29], 0]);
  });

  it('Elvish Refueler: exhausted, and once more', () => {
    const g = game(['Elvish Refueler', card('Rig', 'Artifact', '{0}', 'Exhaust — {1}: You gain 5 life.')]);
    mana(g);
    const [, rig] = [field(g, 'Elvish Refueler'), field(g, 'Rig')];
    const s = activate(g, rig, /gain 5/);
    expect(uses(s, rig).length).toBe(0);
    const t = mine(s);
    mana(t);
    expect(uses(t, rig).length).toBe(1);
    const u = activate(t, rig, /gain 5/);
    expect([life(u, 'alice'), uses(u, rig).length]).toEqual([[30], 0]);
    expect(uses(later(u), rig).length).toBe(0);
  });

  it('Monstrous Emergence: as big as the one you chose is now', () => {
    const g = game(['Monstrous Emergence', TITAN, BEAR, beast('Wurm', 'Wurm', '{6}', { power: '6', toughness: '6' })]);
    mana(g);
    const [bear, his] = [field(g, 'Bear'), field(g, 'Titan', 'bob')];
    const wurm = give(g, 'alice', 'Wurm', 'hand');
    expect(say(structuredClone(g), 'Monstrous Emergence', { ...aim(his), costs: { reveal: [wurm] } }).g.objects[his]!.damage).toBe(6);
    expect(say(structuredClone(g), 'Monstrous Emergence', { ...aim(his), costs: { reveal: [bear] } }).g.objects[his]!.damage).toBe(2);
    plus(g, bear, 1);
    expect(say(g, 'Monstrous Emergence', { ...aim(his), costs: { reveal: [bear] } }).g.objects[his]!.damage).toBe(3);
  });

  it('Rosheen, Roaring Prophet: for each card with an X', () => {
    const g = game(['Rosheen, Roaring Prophet', card('Blast', 'Sorcery', '{X}', 'You gain X life.'), ZIP]);
    const rosheen = field(g, 'Rosheen, Roaring Prophet');
    g.zones.hand.alice = [];
    const ids = ['Blast', 'Blast', 'Zip'].map((n) => give(g, 'alice', n, 'hand'));
    const a = legalActions(g, 'alice').find((x) => x.type === 'activate_mana' && x.object === rosheen)!;
    const s = settle(act(g, a), every);
    const four = [...(s.players.alice!.restricted ?? [])].length + spent(s);
    expect(four).toBe(4);
    const t = settle(act(s, { type: 'cast', player: 'alice', object: ids[0]!, x: 4, autoTap: true } as never));
    expect(life(t, 'alice')).toEqual([24]);
  });
});

describe('one of a kind', () => {
  it('Soulgorger Orgg: all but one, and back', () => {
    const g = game(['Soulgorger Orgg']);
    mana(g);
    const { g: s, id } = say(g, 'Soulgorger Orgg');
    expect(life(s, 'alice')).toEqual([1]);
    expect(life(dies(s, id), 'alice')).toEqual([20]);
  });

  it('Seek Thrills: adventures to the hand', () => {
    const g = game(['Beluna Grandsquall // Seek Thrills', ZIP]);
    mana(g);
    g.zones.library.alice = [];
    const top = onTop(g, 'alice', 'Beluna Grandsquall // Seek Thrills', 'Zip', 'Zip', 'Zip', 'Zip', 'Zip', 'Zip');
    const id = give(g, 'alice', 'Beluna Grandsquall // Seek Thrills', 'hand');
    const s = settle(act(g, casts(g, id).find((a) => (a as { face?: number }).face === 1)!));
    expect(zones(s, top[0]!, top[1]!)).toEqual(['hand', 'graveyard']);
  });

  it('Aurelia’s Vindicator: X of them, here or gone', () => {
    const g = game(["Aurelia's Vindicator", TITAN]);
    mana(g);
    const id = give(g, 'alice', "Aurelia's Vindicator", 'hand');
    const [his, gone, more] = [field(g, 'Titan', 'bob'), yard(g, 'Titan', 'bob'), yard(g, 'Titan')];
    const down = casts(g, id).find((a) => /disguise/.test(JSON.stringify(a)))!;
    const s = settle(act(g, down));
    mana(s);
    const replies = (n: string[]) => ({ trigger_targets: { kind: 'trigger_targets', targets: [n.map(obj)] } as never }) as Kinds;
    const up = (x: number, n: string[]) => settle(act(structuredClone(s), { type: 'turn_face_up', player: 'alice', object: id, x } as never), replies(n));
    const t = up(2, [his, gone]);
    expect(zones(t, his, gone, more)).toEqual(['exile', 'exile', 'graveyard']);
    refused(() => up(1, [his, gone]));
    expect(zones(dies(t, id), his, gone)).toEqual(['hand', 'hand']);
  });

  it('Liar’s Pendulum: a guess', () => {
    const g = game(["Liar's Pendulum", ZIP, NINE]);
    mana(g);
    const pendulum = field(g, "Liar's Pendulum");
    give(g, 'alice', 'Zip', 'hand');
    const go = (name: string, says: RegExp) => {
      const x = structuredClone(g);
      const s = activate(x, pendulum, /Choose a card name/, at_('bob'), { ...SEE, choose_option: ((p: { player: string; options: string[] }) => ({ kind: 'choose_option', choice: p.player === 'bob' ? p.options.find((o) => says.test(o))! : name })) as never });
      return hand(s) - hand(g);
    };
    expect([go('Zip', /isn't/), go('Zip', /is in/), go('Nine', /is in/), go('Nine', /isn't/)]).toEqual([1, 0, 1, 0]);
  });

  it('Explosion of Riches: for each card', () => {
    const g = game(['Explosion of Riches'], { players: 3 });
    mana(g);
    const all_ = say(structuredClone(g), 'Explosion of Riches', {}, yes).g;
    expect(life(all_, 'alice', 'bob', 'carol').reduce((a, b) => a + b, 0)).toBe(45);
    expect(life(all_, 'alice')).toEqual([20]);
    const one = say(g, 'Explosion of Riches', {}, NO).g;
    expect(life(one, 'alice', 'bob', 'carol').reduce((a, b) => a + b, 0)).toBe(55);
  });

  it('Hired Giant: a land for the others', () => {
    const g = game(['Hired Giant', HILL]);
    mana(g);
    const [hill] = onTop(g, 'bob', 'Hill');
    const { g: s } = say(g, 'Hired Giant', {}, { ...yes, ...find(hill!) });
    expect([zone(s, hill!), owner(s, hill!)]).toEqual(['battlefield', ['bob']]);
  });

  it('Cmdr. Troi: they cast, you copy', () => {
    const g = game(['Cmdr. Troi, Outgoing Empath', NINE]);
    const troi = field(g, 'Cmdr. Troi, Outgoing Empath');
    g.zones.hand.bob = [];
    const nine = give(g, 'bob', 'Nine', 'hand');
    refused(() => activate(structuredClone(g), troi, /Target opponent/, at_('bob')));
    const s = seconds(until(g, 'bob', 'upkeep'), 'alice');
    const t = activate(structuredClone(s), troi, /Target opponent/, at_('bob'), { ...yes, ...these(nine) });
    expect([life(t, 'alice', 'bob'), zone(t, nine), hand(t) - hand(s)]).toEqual([[29, 29], 'graveyard', 0]);
    const u = activate(s, troi, /Target opponent/, at_('bob'), { ...no_, ...none_ });
    expect([life(u, 'alice', 'bob'), hand(u) - hand(s)]).toEqual([[20, 20], 1]);
  });

  it('Celestial Judgment: one of each size', () => {
    const g = game(['Celestial Judgment', BEAR, TITAN]);
    mana(g);
    const [a, b, titan] = [field(g, 'Bear'), field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob')];
    const { g: s } = say(g, 'Celestial Judgment', {}, these(a, titan));
    expect(zones(s, a, b, titan)).toEqual(['battlefield', 'graveyard', 'battlefield']);
    refused(() => say(structuredClone(g), 'Celestial Judgment', {}, these(a)));
  });

  it('Jester’s Mask: a new hand of your choosing', () => {
    const g = game(["Jester's Mask", ZIP, HILL]);
    mana(g);
    const mask = field(g, "Jester's Mask");
    g.zones.hand.bob = [];
    const old = [give(g, 'bob', 'Zip', 'hand'), give(g, 'bob', 'Zip', 'hand')];
    const [x, y] = onTop(g, 'bob', 'Hill', 'Hill');
    const s = activate(g, mask, /Search that player/, at_('bob'), find(x!, y!));
    expect([s.zones.hand.bob!.slice().sort(), zones(s, ...old)]).toEqual([[x, y].sort(), ['library', 'library']]);
  });

  it('Drain Life: no more than there was', () => {
    const g = game(['Drain Life', BEAR]);
    mana(g);
    const bear = field(g, 'Bear', 'bob');
    expect(life(say(structuredClone(g), 'Drain Life', { x: 5, ...aim(bear) }).g, 'alice')).toEqual([22]);
    g.players.bob!.life = 3;
    expect(life(say(structuredClone(g), 'Drain Life', { x: 5, ...at_('bob') }).g, 'alice')).toEqual([23]);
    expect(life(say(g, 'Drain Life', { x: 2, ...at_('bob') }).g, 'alice', 'bob')).toEqual([22, 1]);
  });

  it('Savage Punch, Lethal Throwdown: what came before', () => {
    const g = game(['Savage Punch', 'Lethal Throwdown', BEAR, beast('Ogre', 'Ogre', '{0}', { power: '4', toughness: '4' })]);
    mana(g);
    const [bear, ogre] = [field(g, 'Bear'), field(g, 'Ogre', 'bob')];
    const s = say(structuredClone(g), 'Savage Punch', aim(bear, ogre)).g;
    expect([zone(s, bear), s.objects[ogre]!.damage]).toEqual(['graveyard', 2]);
    field(g, 'Ogre');
    const t = say(structuredClone(g), 'Savage Punch', aim(bear, ogre)).g;
    expect([zone(t, bear), zone(t, ogre)]).toEqual(['graveyard', 'graveyard']);
    const n = hand(g);
    const plain = say(structuredClone(g), 'Lethal Throwdown', { ...aim(ogre), extras: ['choice1'], costs: { sacrifice: [bear] } }).g;
    expect([zone(plain, ogre), hand(plain) - n]).toEqual(['graveyard', 0]);
    plus(g, bear, 1);
    const drew_ = say(g, 'Lethal Throwdown', { ...aim(ogre), extras: ['choice2'], costs: { sacrifice: [bear] } }).g;
    expect([zone(drew_, ogre), hand(drew_) - n]).toEqual(['graveyard', 1]);
  });

  it('Breathstealer’s Crypt: creatures cost life', () => {
    const g = game(["Breathstealer's Crypt", BEAR, ZIP]);
    field(g, "Breathstealer's Crypt");
    const go = (name: string, pays: boolean) => {
      const x = structuredClone(g);
      const [top] = onTop(x, 'bob', name);
      const s = later(x, { ...calm, ...pay(pays) });
      return [zone(s, top!), life(s, 'bob')[0]];
    };
    expect([go('Bear', true), go('Bear', false), go('Zip', false)]).toEqual([['hand', 17], ['graveyard', 20], ['hand', 20]]);
  });

  it('Monument to Perfection: nine names', () => {
    const names = Array.from({ length: 9 }, (_, i) => `Orb${i}`);
    const g = game(['Monument to Perfection', ...names.map((n) => card(n, 'Land — Sphere', '', '{T}: Add {C}.')), HILL]);
    mana(g);
    const m = field(g, 'Monument to Perfection');
    const [orb, hill] = onTop(g, 'alice', 'Orb0', 'Hill');
    const seen: string[][] = [];
    const s = activate(structuredClone(g), m, /Search/, {}, { search: ((p: { candidates: string[] }) => (seen.push(p.candidates), { kind: 'search', objects: [orb] })) as never });
    expect([zone(s, orb!), seen[0]!.includes(hill!)]).toEqual(['hand', false]);
    names.slice(1).forEach((n) => field(g, n));
    refused(() => activate(structuredClone(g), m, /becomes a 9/));
    field(g, 'Orb0');
    const t = activate(g, m, /becomes a 9/);
    expect([size(t, m), has(t, m, 'indestructible'), has(t, m, 'toxic'), uses(t, m).length]).toEqual([[9, 9], true, true, 0]);
  });

  it('Tsabo’s Web, Roots of Life, Hold for Ransom', () => {
    const g = game(["Tsabo's Web", 'Roots of Life', 'Hold for Ransom', card('Keep', 'Land', '', '{T}: Add {C}.\n{1}: You gain 1 life.'), TITAN]);
    const web = field(g, "Tsabo's Web");
    const [keep, plain] = [field(g, 'Keep'), lands(g, 'alice', 1)[0]!];
    g.objects[keep]!.tapped = g.objects[plain]!.tapped = true;
    const s = mine(g);
    expect([s.objects[keep]!.tapped, s.objects[plain]!.tapped, zone(s, web)]).toEqual([true, false, 'battlefield']);
    // What it asks about each land isn't what each land is with everything at work, this among it.
    const k = game(["Tsabo's Web", card('Keep', 'Land', '', '{T}: Add {C}.\n{1}: You gain 1 life.'), card('Shelter', 'Enchantment', '{1}', 'All permanents have hexproof.')]);
    field(k, "Tsabo's Web");
    field(k, 'Shelter');
    const held = field(k, 'Keep');
    k.objects[held]!.tapped = true;
    expect(mine(k).objects[held]!.tapped).toBe(true);
    const h = game(['Hold for Ransom', TITAN]);
    const his = field(h, 'Titan', 'bob');
    const aura = wear(h, 'Hold for Ransom', his);
    const t = later(h);
    mana(t, 'bob');
    const n = hand(t);
    const u = useIts(t, his, {}, {}, 'bob');
    expect([zone(u, aura), hand(u) - n]).toEqual(['graveyard', 1]);
  });

  it('Mudslide, Fraying Line: each upkeep', () => {
    const g = game(['Mudslide', BEAR]);
    field(g, 'Mudslide');
    const [a, b] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    g.objects[a]!.tapped = g.objects[b]!.tapped = true;
    lands(g, 'bob', 2);
    const s = until(g, 'bob', 'draw', { ...these(a), ...pay(true) });
    expect([s.objects[a]!.tapped, s.objects[b]!.tapped]).toEqual([false, true]);
    const h = game(['Fraying Line', BEAR]);
    mana(h);
    const [bear, his] = [field(h, 'Bear'), field(h, 'Bear', 'bob')];
    const { g: t, id: line } = say(h, 'Fraying Line', {}, onto(bear));
    expect(counters(t, bear, 'rope')).toBe(1);
    lands(t, 'bob', 2);
    const paid = until(structuredClone(t), 'bob', 'draw', { ...these(his), ...pay(true) });
    expect([counters(paid, his, 'rope'), zone(paid, line)]).toEqual([1, 'battlefield']);
    const cut = until(t, 'bob', 'draw', pay(false));
    expect([zones(cut, line, his, bear), counters(cut, bear, 'rope')]).toEqual([['exile', 'exile', 'battlefield'], 0]);
  });
});
