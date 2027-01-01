import { describe, expect, it } from 'vitest';
import type { CardDef } from '@mtg/schema';
import { defaultCastChoice, legalActions, type Action, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give } from './helpers.js';
import { CARD, free as gratis, onTop, tap, tokens, zone, type Kinds } from './printed.js';
import { aim, at, card, counters, dies, firsts, game, has, obj, option, refused, say as say_ } from './saying.js';
import { attacking, beast, blocking, bob, casts, declare, every, first, free, later, mine, no, now, onto, pass, picks, plus, SHARE, these, upkeep, useIts, uses, yard } from './turns.js';
import { calm, field, hand, life, mana, player, size, until, wear } from './scenes.js';

/** The very last of the cards people play: grammar/ebony.ts. */
const BEAR = beast('Bear', 'Bear', '{1}{G}');
const TITAN = beast('Titan', 'Giant', '{0}', { power: '7', toughness: '7' });
const WALL = beast('Wall', 'Wall', '{0}', { power: '0', toughness: '8' });
const TIM = card('Tim', 'Creature — Human Wizard', '{2}{U}', '{T}: This creature deals 1 damage to any target.', { power: '1', toughness: '1' });
const BOLT = free('Bolt', 'Instant', 'Bolt deals 3 damage to any target.');
const GROWTH = free('Growth', 'Instant', 'Target creature gets +3/+3 until end of turn.');
const ZIP = free('Zip', 'Instant', 'You gain 1 life.');
const PLAINS = card('Plains', 'Basic Land — Plains', '', '({T}: Add {W}.)');
const yes: Kinds = {
  may: { kind: 'may', yes: true },
  pay: { kind: 'pay', pay: true } as never,
  cast_free: ((p: { player: string; object: string }, g: GameState) => ({ kind: 'cast_free', cast: true, ...defaultCastChoice(g, p.player, p.object) })) as never,
};
const no_ = { ...no, pay: { kind: 'pay', pay: false } as never };
const play = (...names: (string | CardDef)[]): GameState => game([...names, BEAR, TITAN, WALL, BOLT, GROWTH, ZIP, PLAINS]);
const toThree = (...names: (string | CardDef)[]): GameState => game([...names, BEAR, TITAN, WALL, BOLT, GROWTH, ZIP, PLAINS], { players: 3 });
/** That player's turn to do something. */
const hand_ = (g: GameState, who = 'bob') => (g.priority === who || g.stack.length ? g : pass(g));
const say = (g: GameState, name: string, more: object = {}, replies: Kinds = {}, who = 'alice') => {
  mana(g, who);
  return say_(hand_(g, who), name, { autoTap: true, ...more }, { ...calm, ...replies }, 'hand', who);
};
const quiet = (x: GameState) => !x.stack.length && !x.pending;
const asks = (g: GameState, object: string, helper = 'bob', more: object = {}) => act(g, { type: 'cast', player: 'alice', object, autoTap: true, costs: { assist: helper }, ...more } as unknown as Action);
const gives = (n: number): Kinds => ({ pay: { kind: 'pay', pay: n > 0, x: n } as never });
const choice = (says: RegExp): Kinds => ({ choose_option: ((p: { options: string[] }) => ({ kind: 'choose_option', choice: p.options.find((o) => says.test(o)) ?? p.options[0]! })) as never });
const MOUNTAIN = 'Mountain';

describe('chance', () => {
  it('Centaur of Attention: five results stored, as strong as the most of a kind, and some rolled again', () => {
    const g = play('Centaur of Attention');
    const s = say(g, 'Centaur of Attention').g;
    const id = s.zones.battlefield.find((x) => s.objects[x]!.card === 'Centaur of Attention')!;
    const most = (x: GameState) => {
      const l = x.objects[id]!.chosen!.numbers!;
      expect(l).toHaveLength(5);
      return Math.max(...l.map((n) => l.filter((m) => m === n).length));
    };
    expect(size(s, id)).toEqual([3 + most(s), 3 + most(s)]);
    const before = s.objects[id]!.chosen!.numbers!;
    let asked = 0;
    const two = { choose_option: ((p: { options: string[] }) => ({ kind: 'choose_option', choice: asked++ < 2 ? p.options[1]! : 'Done' })) as never };
    const t = settle(s, { ...calm, ...two }, (x) => x.step === 'beginning_of_combat' && quiet(x) && asked > 2);
    expect(t.objects[id]!.chosen!.numbers!.slice(0, 3)).toEqual(before.slice(2));
    expect(size(t, id)).toEqual([3 + most(t), 3 + most(t)]);
  });
  const TUMBLE = free('Tumble', 'Instant', 'Roll a six-sided die. You gain life equal to the result.');
  it('Monitor Monitor: {1} to roll again, once each turn', () => {
    const g = play('Monitor Monitor', TUMBLE);
    const id = field(g, 'Monitor Monitor');
    const seen: string[][] = [];
    const again: Kinds = { choose_option: ((p: { options: string[] }) => (seen.push(p.options), { kind: 'choose_option', choice: p.options.at(-1)! })) as never };
    const s = say(g, 'Tumble', {}, again).g;
    expect(seen).toHaveLength(1);
    expect(seen[0]![0]).toBe('Done');
    expect([s.objects[id]!.adjustedOn, s.players.alice!.pool.C]).toEqual([s.turn, g.players.alice!.pool.C - 1]);
    expect(say(s, 'Tumble', {}, again).g.turn).toBe(s.turn);
    expect(seen).toHaveLength(1);
    const done = say(g, 'Tumble', {}, { choose_option: { kind: 'choose_option', choice: 'Done' } as never }).g;
    expect(done.objects[id]!.adjustedOn).toBeUndefined();
  });
  it('Vedalken Squirrel-Whacker: two dice are its size, and a result may take their place', () => {
    const g = play('Vedalken Squirrel-Whacker', TUMBLE);
    const s = say(g, 'Vedalken Squirrel-Whacker', {}, { choose_option: { kind: 'choose_option', choice: 'No exchange' } as never }).g;
    const id = s.zones.battlefield.find((x) => s.objects[x]!.card === 'Vedalken Squirrel-Whacker')!;
    expect(size(s, id)).toEqual(s.objects[id]!.chosen!.numbers);
    const [power, toughness] = size(s, id);
    let word = '';
    const t = say(s, 'Tumble', {}, option((p) => (word = p.options[1]!))).g;
    const rolled = Number(word.split(' ')[0]);
    expect([size(t, id), life(t, 'alice')[0]]).toEqual([[rolled, toughness], 20 + power!]);
  });
  it('Chira: once for each instruction that leaves something to chance', () => {
    const FIVE = free('Five', 'Instant', 'Roll five six-sided dice.');
    const COIN = free('Coin', 'Instant', 'Flip a coin. If you win the flip, you gain 1 life.');
    const LOSE = free('Lose', 'Instant', 'Discard two cards at random.');
    const PLAINLY = free('Plainly', 'Instant', 'Discard a card.');
    const g = play('Chira, All In', FIVE, COIN, LOSE, PLAINLY, 'Goblin Test Pilot', 'Cult of Skaro');
    const id = field(g, 'Chira, All In');
    const n = (x: GameState) => [counters(x, id), tokens(x, 'alice', 'Treasure').length];
    for (const name of ['Five', 'Coin', 'Lose']) expect([name, n(say(g, name).g)]).toEqual([name, [1, 1]]);
    expect(n(say(g, 'Plainly', {}, firsts).g)).toEqual([0, 0]);
    const pilot = field(g, 'Goblin Test Pilot');
    expect(n(useIts(g, pilot))).toEqual([1, 1]);
    const cult = field(g, 'Cult of Skaro');
    expect(n(settle(declare(g, [cult], calm), { ...calm, ...SHARE }, (x) => x.step === 'main2' && quiet(x)))).toEqual([1, 1]);
  });
});

describe('costs and copies', () => {
  it('Sahir: 1 damage a turn, and a counter for each loss of exactly 1, once for damage', () => {
    const PING = free('Ping', 'Instant', 'Ping deals 1 damage to any target.');
    const BLEED = free('Bleed', 'Instant', 'You lose 1 life.');
    const MORE = free('More', 'Instant', 'You lose 2 life.');
    const g = play('Sahir, Visitor in Darkness', PING, BLEED, MORE);
    const id = field(g, 'Sahir, Visitor in Darkness');
    const n = hand(g);
    const s = say(g, 'Ping', at('alice')).g;
    expect([counters(s, id), hand(s)]).toEqual([1, n]);
    const t = say(s, 'Bleed').g;
    expect([counters(t, id), hand(t)]).toEqual([2, n + 1]);
    expect(counters(say(t, 'More').g, id)).toBe(2);
    expect(counters(say(t, 'Ping', at('bob')).g, id)).toBe(2);
    const his = later(g);
    expect(counters(say(his, 'Ping', at('alice'), {}, 'bob').g, id)).toBe(0);
    const u = upkeep(g);
    expect([life(u, 'alice')[0], counters(u, id)]).toEqual([19, 1]);
  });
  it('Chorus of the Conclave: any amount more for a creature, as many counters', () => {
    const g = play('Chorus of the Conclave');
    field(g, 'Chorus of the Conclave');
    const bear = give(g, 'alice', 'Bear', 'hand');
    mana(g);
    const all = { ...g.players.alice!.pool };
    const s = settle(act(g, { type: 'cast', player: 'alice', object: bear, autoTap: true, extras: ['chorus', 'chorus', 'chorus'] } as unknown as Action), calm, quiet);
    const spent = (x: GameState) => Object.entries(all).reduce((n, [c, v]) => n + v - (x.players.alice!.pool as Record<string, number>)[c]!, 0);
    expect([counters(s, bear), spent(s)]).toEqual([3, 5]);
    const t = settle(act(g, { type: 'cast', player: 'alice', object: bear, autoTap: true } as Action), calm, quiet);
    expect([counters(t, bear), spent(t)]).toEqual([0, 2]);
    refused(() => act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Zip', 'hand'), extras: ['chorus'] } as unknown as Action));
  });
  it('Urgent Necropsy: evidence for as much as it destroys', () => {
    const THREE = card('Three', 'Creature — Ogre', '{3}', '', { power: '3', toughness: '3' });
    const TWO = card('Two', 'Artifact', '{2}', '');
    const FOUR = card('Four', 'Sorcery', '{4}', 'You gain 1 life.');
    const g = play('Urgent Necropsy', THREE, TWO, FOUR);
    const [three, two] = [field(g, 'Three', 'bob'), field(g, 'Two', 'bob')];
    const both = { targets: [[obj(two)], [obj(three)], [], []] };
    refused(() => say(g, 'Urgent Necropsy', both));
    const [a, b] = [yard(g, 'Four'), yard(g, 'Four')];
    refused(() => say(g, 'Urgent Necropsy', { ...both, costs: { exile: [a] } }));
    const s = say(g, 'Urgent Necropsy', { ...both, costs: { exile: [a, b] } }).g;
    expect([three, two, a, b].map((x) => zone(s, x))).toEqual(['graveyard', 'graveyard', 'exile', 'exile']);
    const t = say(g, 'Urgent Necropsy', { targets: [[], [obj(three)], [], []], costs: { exile: [a] } }).g;
    expect([three, two, a, b].map((x) => zone(t, x))).toEqual(['graveyard', 'battlefield', 'exile', 'graveyard']);
    expect(zone(say(g, 'Urgent Necropsy', { targets: [[], [], [], []] }).g, a)).toBe('graveyard');
  });
  it('Zevlor: the next spell aimed at one opponent is aimed at the others too', () => {
    const g = toThree('Zevlor, Elturel Exile');
    const id = field(g, 'Zevlor, Elturel Exile');
    const [his, hers] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'carol')];
    mana(g);
    const s = useIts(g, id);
    const t = say(s, 'Bolt', aim(his), these(hers)).g;
    expect([zone(t, his), zone(t, hers)]).toEqual(['graveyard', 'graveyard']);
    expect(zone(say(t, 'Bolt', at('bob')).g, hers)).toBe('graveyard');
    const u = say(s, 'Bolt', at('bob'), { choose_objects: { kind: 'choose_objects', objects: [] } as never }).g;
    expect([life(u, 'bob', 'carol'), life(say(u, 'Bolt', at('bob')).g, 'bob', 'carol')]).toEqual([[17, 17], [14, 17]]);
    // What its text couldn't target isn't copied; nor is a spell aimed at your own.
    const mineToo = field(s, 'Bear');
    expect(life(say(say(s, 'Growth', aim(mineToo)).g, 'Bolt', at('carol'), { choose_objects: { kind: 'choose_objects', objects: [] } as never }).g, 'bob', 'carol')).toEqual([17, 17]);
  });
});

describe('enchantments, lands and graveyards', () => {
  it('Dracoplasm: as strong and as tough as what was sacrificed for it, together', () => {
    const THREE = beast('Three', 'Ogre', '{3}', { power: '3', toughness: '1' });
    const g = play('Dracoplasm', THREE);
    const [a, b, c] = [field(g, 'Three'), field(g, 'Bear'), field(g, 'Bear')];
    const s = say(g, 'Dracoplasm', {}, these(a, b)).g;
    const id = s.zones.battlefield.find((x) => s.objects[x]!.card === 'Dracoplasm')!;
    expect([size(s, id), [a, b, c].map((x) => zone(s, x))]).toEqual([[5, 3], ['graveyard', 'graveyard', 'battlefield']]);
    const none = say(g, 'Dracoplasm', {}, { choose_objects: { kind: 'choose_objects', objects: [] } as never }).g;
    expect(none.zones.battlefield.some((x) => none.objects[x]!.card === 'Dracoplasm')).toBe(false);
  });
  it('Snowblind: -X/-X for snow lands, but its last toughness stays', () => {
    const g = play('Snowblind', 'Snow-Covered Forest');
    const titan = field(g, 'Titan');
    wear(g, 'Snowblind', titan);
    for (const who of ['alice', 'alice', 'alice', 'bob', 'bob', 'bob', 'bob']) field(g, 'Snow-Covered Forest', who);
    expect(size(g, titan)).toEqual([4, 4]);
    for (let i = 0; i < 6; i++) field(g, 'Snow-Covered Forest');
    expect(size(g, titan)).toEqual([-2, 1]);
    plus(g, titan, 1);
    expect(size({ ...g }, titan)).toEqual([-1, 1]);
    const s = attacking(g, [titan], calm);
    expect(size(s, titan)).toEqual([4, 4]);
  });
  it('Soul Echo: an opponent may have counters go instead of life, until the next upkeep', () => {
    const g = play('Soul Echo');
    const s = say(g, 'Soul Echo', { x: 4 }).g;
    const id = s.zones.battlefield.find((x) => s.objects[x]!.card === 'Soul Echo')!;
    expect(counters(s, id, 'echo')).toBe(4);
    const t = upkeep(s, yes);
    const u = say(t, 'Bolt', at('alice')).g;
    expect([life(u, 'alice')[0], counters(u, id, 'echo')]).toEqual([20, 1]);
    const v = say(u, 'Bolt', at('alice')).g;
    expect([life(v, 'alice')[0], counters(v, id, 'echo')]).toEqual([20, 0]);
    expect(life(say(v, 'Bolt', at('alice')).g, 'alice')).toEqual([20]);
    const w = upkeep(v, yes);
    expect([zone(w, id), life(say(w, 'Bolt', at('alice')).g, 'alice')[0]]).toEqual(['graveyard', 17]);
    const not = upkeep(s, { ...calm, may: { kind: 'may', yes: false } });
    expect(life(say(not, 'Bolt', at('alice')).g, 'alice')).toEqual([17]);
    not.players.alice!.life = 2;
    expect(say(not, 'Bolt', at('alice')).g.players.alice!.lost).toBeFalsy();
  });
  it('Backdraft: half of what one sorcery of the turn dealt, to whoever cast it', () => {
    const BLAZE = free('Blaze', 'Sorcery', 'Blaze deals 7 damage to any target.');
    const SPARK = free('Spark', 'Sorcery', 'Spark deals 2 damage to any target.');
    const g = play('Backdraft', BLAZE, SPARK);
    const s = say(say(say(g, 'Blaze', at('bob')).g, 'Spark', at('bob')).g, 'Bolt', at('bob')).g;
    const seen: string[][] = [];
    const t = say(s, 'Backdraft', {}, option((p) => (seen.push(p.options), p.options.find((o) => /Blaze/.test(o))!)), 'bob').g;
    expect([seen.length, seen[0]!.length, life(t, 'alice')[0]]).toEqual([1, 2, 17]);
    expect(life(say(s, 'Backdraft', {}, choice(/Spark/), 'bob').g, 'alice')).toEqual([19]);
    expect(life(say(g, 'Backdraft', {}, {}, 'bob').g, 'alice', 'bob')).toEqual([20, 20]);
  });
  it('Protective Sphere: from a source of a color of the mana it was paid with', () => {
    const RED = card('Red', 'Creature — Goblin', '{R}', '{T}: This creature deals 1 damage to any target.', { power: '1', toughness: '1' });
    const BLUE = card('Blue', 'Creature — Wizard', '{U}', '{T}: This creature deals 1 damage to any target.', { power: '1', toughness: '1' });
    const g = play('Protective Sphere', RED, BLUE);
    const id = field(g, 'Protective Sphere');
    const [r, u] = [field(g, 'Red', 'bob'), field(g, 'Blue', 'bob')];
    Object.assign(g.players.alice!.pool, { R: 1 });
    let asked: string[] = [];
    const s = useIts(g, id, {}, picks((p) => (asked = p.candidates).slice(0, 1)));
    expect([asked, life(s, 'alice')[0]]).toEqual([[r], 19]);
    const at_ = at('alice');
    const t = useIts(hand_(useIts(hand_(s), r, at_, {}, 'bob')), u, at_, {}, 'bob');
    expect(life(t, 'alice')).toEqual([18]);
    Object.assign(g.players.alice!.pool, { R: 0, C: 1 });
    asked = [];
    expect([life(useIts(hand_(useIts(g, id, {}, picks((p) => (asked = p.candidates).slice(0, 1)))), r, at_, {}, 'bob'), 'alice')[0], asked]).toEqual([18, []]);
  });
  it('Balduvian Fallen: +1/+0 for each {B} or {R} of its upkeep', () => {
    const g = play('Balduvian Fallen', 'Swamp', MOUNTAIN, 'Island');
    const id = field(g, 'Balduvian Fallen');
    plus(g, id, 2, 'age');
    for (const n of ['Swamp', MOUNTAIN, 'Island']) field(g, n);
    const s = upkeep(g, { ...calm, ...yes });
    expect([counters(s, id, 'age'), size(s, id)]).toEqual([3, [5, 5]]);
    expect(size(until(s, 'bob', 'upkeep'), id)).toEqual([3, 5]);
  });
  it('Torrent of Lava: while it is on the stack a creature can tap to take 1 less from it', () => {
    const g = play('Torrent of Lava');
    const [a, b] = [field(g, 'Wall'), field(g, 'Wall')];
    mana(g);
    expect(uses(g, a)).toHaveLength(0);
    const s = act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Torrent of Lava', 'hand'), x: 3, autoTap: true } as Action);
    const t = useIts(s, a);
    expect([t.stack.length, t.objects[a]!.damage, t.objects[b]!.damage]).toEqual([0, 2, 3]);
    expect(uses(t, b)).toHaveLength(0);
  });
  it('Lightning Storm: anyone may discard a land for two more, and aim it anew', () => {
    const g = play('Lightning Storm', MOUNTAIN);
    mana(g);
    const his = give(g, 'bob', MOUNTAIN, 'hand');
    const hers = give(g, 'alice', MOUNTAIN, 'hand');
    const storm = give(g, 'alice', 'Lightning Storm', 'hand');
    expect(uses(g, storm)).toHaveLength(0);
    const s = act(g, { type: 'cast', player: 'alice', object: storm, ...at('bob'), autoTap: true } as Action);
    expect(uses(s, storm)).toHaveLength(1);
    const passed = act(s, { type: 'pass', player: 'alice' } as Action);
    const one = act(passed, { ...uses(passed, storm, 'bob')[0]!, costs: { discard: [his] } } as Action);
    const u = settle(one, { ...calm, ...yes, copy_targets: { kind: 'copy_targets', targets: at('alice').targets } as never }, (x) => x.stack.length === 1 && !x.pending);
    expect([counters(u, storm, 'charge'), zone(u, his)]).toEqual([2, 'graveyard']);
    const v = settle(u, calm, quiet);
    expect(life(v, 'alice', 'bob')).toEqual([15, 20]);
    expect(zone(v, hers)).toBe('hand');
  });
  it('Ghostly Flame: what is red deals damage as if it were colorless', () => {
    const SAFE = card('Safe', 'Creature — Knight', '{W}', 'Protection from red', { power: '1', toughness: '9' });
    const RED = card('Red', 'Creature — Goblin', '{R}', '', { power: '2', toughness: '2' });
    const QUAKE = card('Quake', 'Sorcery', '{R}', 'Quake deals 2 damage to each creature.');
    const g = play('Ghostly Flame', SAFE, RED, QUAKE);
    const safe = field(g, 'Safe', 'bob');
    expect(say(g, 'Quake').g.objects[safe]!.damage).toBe(0);
    field(g, 'Ghostly Flame');
    expect(say(g, 'Quake').g.objects[safe]!.damage).toBe(2);
    // It is still red otherwise.
    const red = field(g, 'Red');
    expect(now(g, red).colors).toEqual(['R']);
  });
  it('Glyph of Reincarnation: what the Wall blocked dies, and something comes back for each', () => {
    const g = play('Glyph of Reincarnation', TIM);
    const wall = field(g, 'Wall', 'bob');
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear')];
    const tim = yard(g, 'Tim');
    const s = blocking(g, [a, b], [[wall, a]], calm);
    const t = settle(s, { ...calm, ...SHARE }, (x) => x.step === 'main2' && quiet(x));
    const u = say(t, 'Glyph of Reincarnation', aim(wall), these(tim), 'bob').g;
    expect([a, b, tim, wall].map((x) => zone(u, x))).toEqual(['graveyard', 'battlefield', 'battlefield', 'battlefield']);
    expect(u.objects[tim]!.controller).toBe('alice');
    refused(() => say(g, 'Glyph of Reincarnation', aim(wall), {}, 'bob'));
  });
  it('Cyclopean Tomb: its Swamps come back one each upkeep once it is gone', () => {
    const g = play('Cyclopean Tomb', 'Forest');
    const id = field(g, 'Cyclopean Tomb');
    const [x, y, z] = [field(g, 'Forest'), field(g, 'Forest', 'bob'), field(g, 'Forest', 'bob')];
    plus(g, z, 1, 'mire');
    const at_ = (s: GameState, land: string) => {
      const u = until(later(s), 'alice', 'upkeep');
      mana(u);
      return useIts(u, id, aim(land));
    };
    const s = at_(at_(g, x), y);
    expect([x, y].map((l) => [now(s, l).subtypes, counters(s, l, 'mire')])).toEqual([[['Swamp'], 1], [['Swamp'], 1]]);
    const gone = say(s, 'Smash', aim(id)).g;
    const one = upkeep(gone, these(y));
    expect([x, y, z].map((l) => counters(one, l, 'mire'))).toEqual([1, 0, 1]);
    expect([x, y].map((l) => now(one, l).subtypes)).toEqual([['Swamp'], ['Forest']]);
    const two = upkeep(one);
    expect([x, y, z].map((l) => counters(two, l, 'mire'))).toEqual([0, 0, 1]);
    expect(quiet(upkeep(two))).toBe(true);
  });
  it('Emblazoned Golem: X of as many colors, one mana each', () => {
    const g = play('Emblazoned Golem', 'Forest', MOUNTAIN);
    const golem = give(g, 'alice', 'Emblazoned Golem', 'hand');
    const kick = (s: GameState, x: number) => settle(act(s, { type: 'cast', player: 'alice', object: golem, x, extras: ['kicker'], autoTap: true } as unknown as Action), calm, quiet);
    for (const n of ['Forest', 'Forest', 'Forest', MOUNTAIN]) field(g, n);
    const s = kick(g, 2);
    expect(size(s, golem)).toEqual([3, 4]);
    refused(() => kick(g, 3));
    mana(g);
    expect(size(kick(g, 5), golem)).toEqual([6, 7]);
    refused(() => kick(g, 6));
    const plain = settle(act(g, { type: 'cast', player: 'alice', object: golem, autoTap: true } as Action), calm, quiet);
    expect(size(plain, golem)).toEqual([1, 2]);
  });
  it('Piracy: any land may be tapped this turn, for spells only', () => {
    const PING = card('Pinger', 'Artifact', '{0}', '{1}: You gain 1 life.');
    const g = play('Piracy', 'Forest', MOUNTAIN, PING);
    const [his, hers] = [field(g, 'Forest', 'bob'), field(g, MOUNTAIN, 'bob')];
    const bear = give(g, 'alice', 'Bear', 'hand');
    const pinger = field(g, 'Pinger');
    const s = say(g, 'Piracy').g;
    Object.assign(s.players.alice!.pool, { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
    expect(legalActions(s, 'alice').some((a) => a.type === 'cast' && a.object === bear)).toBe(true);
    const t = settle(act(s, { type: 'cast', player: 'alice', object: bear, autoTap: true } as Action), calm, quiet);
    expect([zone(t, bear), t.objects[his]!.tapped, t.objects[hers]!.tapped]).toEqual(['battlefield', true, true]);
    expect(uses(s, pinger)).toHaveLength(0);
    const u = tap(s, 'alice', his);
    expect(u.objects[his]!.tapped).toBe(true);
    expect(uses(u, pinger)).toHaveLength(0);
    refused(() => tap(g, 'alice', his));
    refused(() => tap(later(s), 'alice', his));
  });
  it('North Star: one spell with any mana, but not what it costs besides', () => {
    const RED = card('Red', 'Creature — Goblin', '{R}{R}', '', { power: '2', toughness: '2' });
    const KICK = card('Kick', 'Sorcery', '{W}', 'Kicker {R} (You may pay an additional {R} as you cast this spell.)\nYou gain 1 life. If this spell was kicked, you gain 4 life.');
    const g = play('North Star', RED, KICK, 'Forest');
    const id = field(g, 'North Star');
    Object.assign(g.players.alice!.pool, { C: 4 });
    const red = () => give(g, 'alice', 'Red', 'hand');
    const [a, b] = [red(), red()];
    const kick = give(g, 'alice', 'Kick', 'hand');
    refused(() => act(g, { type: 'cast', player: 'alice', object: a, autoTap: true } as Action));
    const s = useIts(g, id);
    Object.assign(s.players.alice!.pool, { C: 0, G: 4 });
    const t = settle(act(s, { type: 'cast', player: 'alice', object: a, autoTap: true } as Action), calm, quiet);
    expect([zone(t, a), t.players.alice!.pool.G]).toEqual(['battlefield', 2]);
    refused(() => act(t, { type: 'cast', player: 'alice', object: b, autoTap: true } as Action));
    refused(() => act(s, { type: 'cast', player: 'alice', object: kick, extras: ['kicker'], autoTap: true } as Action));
    expect(life(settle(act(s, { type: 'cast', player: 'alice', object: kick, autoTap: true } as Action), calm, quiet), 'alice')).toEqual([21]);
  });
  it('Yixlid Jailer: what is in a graveyard has nothing left to say', () => {
    const g = play('Yixlid Jailer', 'Deeproot Historian', 'Anger', 'Deep Analysis', 'Merfolk Looter', 'Solemn Simulacrum', MOUNTAIN, 'Snapcaster Mage');
    for (const n of [MOUNTAIN]) field(g, n);
    mana(g);
    const analysis = yard(g, 'Deep Analysis');
    yard(g, 'Anger');
    const bear = field(g, 'Bear');
    expect([has(g, bear, 'haste'), casts(g, analysis).length]).toEqual([true, 1]);
    const looter = yard(g, 'Merfolk Looter');
    give(g, 'alice', MOUNTAIN, 'hand');
    field(g, 'Deeproot Historian');
    expect(casts(g, looter)).toHaveLength(1);
    const s = say(g, 'Yixlid Jailer').g;
    const jailer = s.zones.battlefield.find((x) => s.objects[x]!.card === 'Yixlid Jailer')!;
    mana(s);
    expect([has(s, bear, 'haste'), casts(s, analysis).length, casts(s, looter).length]).toEqual([false, 0, 0]);
    // What was given to them later they have.
    const later_ = say(s, 'Deeproot Historian').g;
    mana(later_);
    expect(casts(later_, looter)).toHaveLength(1);
    const snap = say(s, 'Snapcaster Mage', {}, onto(analysis)).g;
    mana(snap);
    expect(casts(snap, analysis)).toHaveLength(1);
    // It left the battlefield with its abilities (CR 603.10a).
    const robot = field(s, 'Solemn Simulacrum');
    const n = hand(s);
    expect(hand(dies(s, robot, yes))).toBe(n + 1);
    const free_ = dies(s, jailer);
    mana(free_);
    expect([has(free_, bear, 'haste'), casts(free_, analysis).length, casts(free_, looter).length]).toEqual([true, 1, 1]);
  });
  it('Yixlid Jailer: without abilities itself, it takes none', () => {
    const MUTE = free('Mute', 'Instant', 'Target creature loses all abilities until end of turn.');
    const g = play('Yixlid Jailer', 'Deep Analysis', 'Anger', MOUNTAIN, MUTE);
    field(g, MOUNTAIN);
    const jailer = field(g, 'Yixlid Jailer');
    yard(g, 'Anger');
    const analysis = yard(g, 'Deep Analysis');
    const bear = field(g, 'Bear');
    const s = say(g, 'Mute', aim(jailer)).g;
    mana(s);
    expect([has(s, bear, 'haste'), casts(s, analysis).length]).toEqual([true, 1]);
  });
  it("Ertai's Meddling: the spell waits X upkeeps of its caster, and is then as it was", () => {
    const KICK = card('Kicked', 'Creature — Bear', '{1}', 'Kicker {2} (You may pay an additional {2} as you cast this spell.)\nIf this creature was kicked, it enters with two +1/+1 counters on it.', { power: '2', toughness: '2' });
    const g = play("Ertai's Meddling", KICK);
    mana(g);
    const bear = give(g, 'alice', 'Kicked', 'hand');
    const bolt = give(g, 'alice', 'Bolt', 'hand');
    const against = (s: GameState, id: string, x: number) => {
      mana(s, 'bob');
      const t = act(s, { type: 'pass', player: 'alice' } as Action);
      return settle(act(t, { type: 'cast', player: 'bob', object: give(t, 'bob', "Ertai's Meddling", 'hand'), x, ...aim(id), autoTap: true } as Action), calm, quiet);
    };
    const s = against(act(g, { type: 'cast', player: 'alice', object: bear, extras: ['kicker'], autoTap: true } as unknown as Action), bear, 2);
    expect([zone(s, bear), counters(s, bear, 'delay')]).toEqual(['exile', 2]);
    const t = upkeep(s);
    expect([zone(t, bear), counters(t, bear, 'delay')]).toEqual(['exile', 1]);
    const u = upkeep(t);
    expect([zone(u, bear), counters(u, bear), u.objects[bear]!.controller]).toEqual(['battlefield', 2, 'alice']);
    expect(u.zones.command.filter((x) => u.objects[x]!.emblem)).toEqual([]);
    const v = against(act(g, { type: 'cast', player: 'alice', object: bolt, ...at('bob') } as Action), bolt, 1);
    expect([zone(v, bolt), life(v, 'bob')[0]]).toEqual(['exile', 20]);
    const w = upkeep(v);
    expect([zone(w, bolt), life(w, 'bob')[0]]).toEqual(['graveyard', 17]);
    refused(() => against(act(g, { type: 'cast', player: 'alice', object: bolt, ...at('bob') } as Action), bolt, 0));
  });
  it('Psychic Battle: whoever shows the greatest mana value may aim it elsewhere, and that is not another battle', () => {
    const g = play('Psychic Battle');
    field(g, 'Psychic Battle');
    onTop(g, 'alice', 'Zip');
    onTop(g, 'bob', 'Bear');
    let asked = 0;
    const turn = (who: string): Kinds => ({
      may: ((p: { player: string }) => (asked++, expect(p.player).toBe('bob'), { kind: 'may', yes: true })) as never,
      copy_targets: { kind: 'copy_targets', targets: at(who).targets } as never,
    });
    const s = say(g, 'Bolt', at('bob'), turn('alice')).g;
    expect([life(s, 'alice', 'bob'), asked]).toEqual([[17, 20], 1]);
    expect(life(say(g, 'Bolt', at('bob'), no).g, 'alice', 'bob')).toEqual([20, 17]);
    onTop(g, 'alice', 'Bear');
    expect(life(say(g, 'Bolt', at('bob')).g, 'alice', 'bob')).toEqual([20, 17]);
    // Nothing is chosen for a spell without targets.
    expect(life(say(g, 'Zip').g, 'alice')).toEqual([21]);
  });
  it('Takklemaggot: from creature to creature, and then from upkeep to upkeep', () => {
    const g = play('Takklemaggot');
    const [bear, wall, titan] = [field(g, 'Bear', 'bob'), field(g, 'Wall', 'bob'), field(g, 'Titan')];
    const id = wear(g, 'Takklemaggot', bear);
    const s = until(g, 'bob', 'draw');
    expect(counters(s, bear, '-0/-1')).toBe(1);
    let who = '';
    const t = dies(mine(s), bear, picks((p) => ((who = (p as unknown as { player: string }).player), [titan])));
    expect([who, t.objects[id]!.attachedTo?.id, t.objects[id]!.controller]).toEqual(['bob', titan, 'alice']);
    const u = dies(t, titan);
    expect([u.objects[id]!.attachedTo?.id, zone(u, wall)]).toEqual([wall, 'battlefield']);
    const v = dies(u, wall);
    expect([zone(v, id), now(v, id).types, now(v, id).subtypes, has(v, id, 'enchant')]).toEqual(['battlefield', ['Enchantment'], [], false]);
    const w = until(v, 'bob', 'draw');
    expect(life(w, 'alice', 'bob')).toEqual([20, 19]);
    expect(life(upkeep(w), 'alice', 'bob')).toEqual([20, 19]);
  });
  it('Miss Highwater: a hand for a contract, and what they had once they lose', () => {
    const DOOM = free('Doom', 'Instant', 'Target player loses the game.');
    const ROCK = card('Rock', 'Artifact', '{2}', '');
    const g = toThree('Miss Highwater', DOOM, ROCK, 'Forest');
    const id = field(g, 'Miss Highwater');
    for (const n of ['Rock', 'Titan', 'Forest']) field(g, n, 'bob');
    field(g, 'Rock', 'carol');
    give(g, 'bob', 'Zip', 'hand');
    const after = (x: GameState) => x.step === 'main2' && quiet(x);
    const s = settle(declare(g, [id], calm), { ...calm, ...yes }, after);
    expect([life(s, 'bob')[0], hand(s, 'bob'), s.players.bob!.counters?.contract]).toEqual([15, 7, 1]);
    const t = say(s, 'Doom', at('bob')).g;
    expect([tokens(t, 'alice', 'Rock').length, tokens(t, 'alice', 'Titan').length, tokens(t, 'alice', 'Forest').length, tokens(t, 'carol', 'Rock').length]).toEqual([1, 1, 0, 0]);
    // Without a contract there is nothing to collect.
    const no__ = settle(declare(g, [id], calm), { ...calm, ...no }, after);
    expect([no__.players.bob!.counters?.contract ?? 0, tokens(say(no__, 'Doom', at('bob')).g, 'alice', 'Rock').length]).toEqual([0, 0]);
    // Whatever becomes of her (and one contract is enough).
    const u = settle(declare(mine(s), [id], calm), calm, after);
    expect(u.players.bob!.counters?.contract).toBe(1);
    expect(tokens(say(dies(s, id), 'Doom', at('bob')).g, 'alice', 'Titan')).toHaveLength(1);
  });
  it('Myra: what was exiled is played again at each visit', () => {
    const RIDE = { ...CARD['Information Booth']!, lights: [1, 2, 3, 4, 5, 6] } as CardDef;
    const g = play('Myra the Magnificent', free('Open Up', 'Instant', 'Open an Attraction.'), free('Ride On', 'Instant', 'Roll to visit your Attractions.'), RIDE);
    g.players.alice!.attractions = ['Information Booth'];
    const id = field(g, 'Myra the Magnificent');
    const s = say(g, 'Open Up').g;
    const booth = s.zones.battlefield.find((x) => s.cards[s.objects[x]!.card]!.name === 'Information Booth')!;
    const bolt = yard(s, 'Bolt');
    mana(s);
    const t = useIts(s, id, { ...aim(bolt), x: 0 });
    expect([zone(t, bolt), counters(t, booth, 'midway')]).toEqual(['exile', 1]);
    const aims: Kinds = { ...calm, cast_free: ((p: object) => ({ kind: 'cast_free', cast: true, targets: at('bob').targets })) as never };
    const u = say(t, 'Ride On', {}, aims).g;
    expect([life(u, 'bob')[0], zone(u, bolt)]).toEqual([17, 'exile']);
    expect(life(say(u, 'Ride On', {}, aims).g, 'bob')).toEqual([14]);
  });
});

describe('help, and what others choose', () => {
  it('assist (CR 702.132): another player pays for some of the generic mana, or the spell is not cast', () => {
    const g = play('Charging Binox', 'Forest');
    const binox = give(g, 'alice', 'Charging Binox', 'hand');
    Object.assign(g.players.alice!.pool, { G: 3 });
    for (let i = 0; i < 6; i++) field(g, 'Forest', 'bob');
    const listed = legalActions(g, 'alice').filter((a) => a.type === 'cast' && a.object === binox) as { costs?: { assist?: string } }[];
    expect(listed.map((a) => a.costs?.assist)).toEqual(['bob']);
    const s = asks(g, binox);
    expect(s.pending).toMatchObject({ kind: 'pay', player: 'bob', x: { max: 6 } });
    const t = settle(s, { ...calm, ...gives(5) }, quiet);
    expect([zone(t, binox), t.zones.battlefield.filter((x) => t.objects[x]!.controller === 'bob' && t.objects[x]!.tapped).length, t.players.alice!.pool.G]).toEqual(['battlefield', 5, 0]);
    // Not enough: nothing was cast, and nobody has paid.
    const u = settle(asks(g, binox), { ...calm, ...gives(2) }, (x) => !x.pending);
    expect([zone(u, binox), u.players.alice!.pool.G, u.priority, u.zones.battlefield.some((x) => u.objects[x]!.tapped)]).toEqual(['hand', 3, 'alice', false]);
    expect(legalActions(u, 'alice').some((a) => a.type === 'cast' && a.object === binox)).toBe(false);
    refused(() => asks(g, binox, 'alice'));
    refused(() => asks(g, give(g, 'alice', 'Bear', 'hand')));
    refused(() => settle(asks(g, binox), { ...calm, ...gives(7) }, quiet));
  });
  it('Yume: help with the first spell of each of your turns, and a card each', () => {
    const FOUR = card('Four', 'Sorcery', '{3}{W}', 'You gain 1 life.');
    const g = play('Yume, Chronicler of Valor', FOUR, PLAINS);
    field(g, 'Yume, Chronicler of Valor');
    const [a, b] = [give(g, 'alice', 'Four', 'hand'), give(g, 'alice', 'Four', 'hand')];
    mana(g);
    mana(g, 'bob');
    const [n, m] = [hand(g), hand(g, 'bob')];
    const s = settle(asks(g, a), { ...calm, ...gives(3) }, quiet);
    expect([zone(s, a), hand(s), hand(s, 'bob'), g.players.bob!.pool.G]).toEqual(['graveyard', n, m + 1, 20]);
    refused(() => asks(s, b));
    // Nobody helped: nobody draws.
    const t = settle(asks(g, a), { ...calm, ...gives(0) }, quiet);
    expect([zone(t, a), hand(t), hand(t, 'bob')]).toEqual(['graveyard', n - 1, m]);
  });
  it('Fatal Lore: an opponent chooses; then the caster, whom it destroys', () => {
    const g = play('Fatal Lore');
    const [a, b, c] = [field(g, 'Bear', 'bob'), field(g, 'Wall', 'bob'), field(g, 'Titan', 'bob')];
    const own_ = field(g, 'Bear');
    const mode = (says: RegExp): Kinds => ({
      as_enters: ((p: { player: string; choice: string; options: string[] }) => {
        expect(p.player).toBe(p.choice === 'player' ? 'alice' : 'bob');
        return { kind: 'as_enters', choice: p.choice === 'player' ? 'bob' : p.options.find((o) => says.test(o)) };
      }) as never,
    });
    const n = hand(g);
    expect(hand(say(g, 'Fatal Lore', {}, mode(/draw three cards$/)).g)).toBe(n + 3);
    const [mine_, cards] = [hand(g), hand(g, 'bob')];
    let prompt: { player: string; prompts: { candidates: { object: string }[] }[] } | undefined;
    const aims: Kinds = {
      ...mode(/destroy/),
      copy_targets: ((p: never) => ((prompt = p), { kind: 'copy_targets', targets: [[obj(a), obj(c)]] })) as never,
      may: { kind: 'may', yes: true },
      choose_option: ((p: { options: string[] }) => ({ kind: 'choose_option', choice: p.options.at(-1)! })) as never,
    };
    const s = say(g, 'Fatal Lore', {}, aims).g;
    expect([a, b, c, own_].map((x) => zone(s, x))).toEqual(['graveyard', 'battlefield', 'graveyard', 'battlefield']);
    expect([prompt!.player, prompt!.prompts[0]!.candidates.map((x) => x.object).sort(), hand(s), hand(s, 'bob')]).toEqual(['alice', [a, b, c].sort(), mine_, cards + 3]);
  });
});
