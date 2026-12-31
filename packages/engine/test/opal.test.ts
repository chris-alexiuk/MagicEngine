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

/** The most played cards that were still by hand, sixth round: grammar/opal.ts. */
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

describe('opal: what a keyword costs', () => {
  const LOOT = free('Loot', 'Instant', 'Discard a card.');

  it('madness for more than mana: Shadowgrange Archfiend, Emrakul, the World Anew', () => {
    const g = game(['Shadowgrange Archfiend', 'Emrakul, the World Anew', LOOT]);
    const fiend = give(g, 'alice', 'Shadowgrange Archfiend', 'hand');
    const big = give(g, 'alice', 'Emrakul, the World Anew', 'hand');
    const out = (id: string): Kinds => ({ discard: { kind: 'discard', objects: [id] } as never, ...yes });
    const s = say(g, 'Loot', {}, out(fiend)).g;
    expect([zone(s, fiend), life(s, 'alice')]).toEqual(['battlefield', [12]]);
    const t = say(g, 'Loot', {}, { ...out(big), ...to(bob) }).g;
    expect([zone(t, big), t.players.alice!.pool.C]).toEqual(['battlefield', 14]);
    // Without the life it can't be.
    const poor = structuredClone(g);
    poor.players.alice!.life = 7;
    expect(zone(say(poor, 'Loot', {}, { ...out(fiend), cast_free: { kind: 'cast_free', cast: false } as never }).g, fiend)).toBe('graveyard');
  });

  it('Emrakul, the World Anew: protection from what was cast this turn', () => {
    const g = game(['Emrakul, the World Anew', BURN, card('Pinger', 'Creature — Wizard', '{0}', '{0}: This creature deals 1 damage to target creature.')]);
    const id = field(g, 'Emrakul, the World Anew', 'bob');
    const old = field(g, 'Pinger');
    refused(() => say(g, 'Burn', aim(id)));
    const { g: s, id: fresh } = say(g, 'Pinger');
    expect(useIts(s, old, aim(id)).objects[id]!.damage).toBe(1);
    refused(() => useIts(s, fresh, aim(id)));
    expect(useIts(mine(s), fresh, aim(id)).objects[id]!.damage).toBe(1);
  });

  it("Detective's Phoenix: bestowed with evidence, from the graveyard too", () => {
    const g = game(["Detective's Phoenix", BEAR, TITAN, card('Six', 'Artifact', '{6}')]);
    const bear = field(g, 'Bear');
    const id = yard(g, "Detective's Phoenix");
    mana(g);
    expect(casts(g, id)).toEqual([]);
    const six = yard(g, 'Six');
    const ways = casts(g, id);
    expect(ways.map((a) => (a as { alt?: string }).alt)).toEqual(['bestow']);
    const s = settle(act(g, { type: 'cast', player: 'alice', object: id, alt: 'bestow', ...aim(bear), autoTap: true, costs: { exile: [six] } } as never));
    expect([zones(s, id, six), size(s, bear)]).toEqual([['battlefield', 'exile'], [4, 4]]);
  });

  it("Garza's Assassin: half your life", () => {
    const g = game(["Garza's Assassin", BEAR]);
    const [id, bear] = [yard(g, "Garza's Assassin"), field(g, 'Bear')];
    g.players.alice!.life = 15;
    const s = dies(g, bear, pay(true));
    expect([zone(s, id), life(s, 'alice')]).toEqual(['hand', [7]]);
    expect(zone(dies(g, bear, pay(false)), id)).toBe('exile');
  });

  it('Titania, Rugged Rumbler: a card or {2}', () => {
    const g = game(['Titania, Rugged Rumbler', BURN, ZIP]);
    const id = field(g, 'Titania, Rugged Rumbler', 'bob');
    give(g, 'alice', 'Zip', 'hand');
    mana(g);
    const n = hand(g);
    const either = (...yes_: boolean[]): Kinds => ({ pay: (() => ({ kind: 'pay', pay: yes_.shift()! })) as never, ...bin });
    const hurt = (r: Kinds) => { const s = say(structuredClone(g), 'Burn', aim(id), r).g; return [s.objects[id]!.damage, spent(s), hand(s)]; };
    expect(hurt(either(true))).toEqual([2, 120, n - 1]);
    expect(hurt(either(false, true))).toEqual([2, 118, n]);
    expect(hurt(either(false, false))).toEqual([0, 120, n]);
  });

  it('The Unagi of Kyoshi Island: waterbent', () => {
    const g = game(['The Unagi of Kyoshi Island', BURN, BEAR, card('Bell', 'Artifact', '{0}')]);
    const id = field(g, 'The Unagi of Kyoshi Island', 'bob');
    const [bear, bell] = [field(g, 'Bear'), field(g, 'Bell')];
    mana(g);
    const hit = (r: Kinds) => { const s = say(g, 'Burn', aim(id), r).g; return [s.objects[id]!.damage, spent(s), s.objects[bear]!.tapped, s.objects[bell]!.tapped]; };
    expect(hit({ ...these(bear, bell), ...pay(true) })).toEqual([2, 118, true, true]);
    expect(hit({ ...none_, ...pay(true) })).toEqual([2, 116, false, false]);
    // Not paid in the end: nothing was tapped.
    expect(hit({ ...these(bear, bell), ...pay(false) })).toEqual([0, 120, false, false]);
  });

  it('Waterbending Lesson: or a card', () => {
    const g = game(['Waterbending Lesson', BEAR]);
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear')];
    mana(g);
    const n = hand(g);
    const s = say(structuredClone(g), 'Waterbending Lesson', {}, these(a, b)).g;
    expect([hand(s), s.objects[a]!.tapped, s.objects[b]!.tapped, spent(s)]).toEqual([n + 3, true, true, 116]);
    expect(hand(say(g, 'Waterbending Lesson', {}, { ...none_, ...pay(false), ...bin }).g)).toBe(n + 2);
  });

  it('Thought Lash: the library, once it isn’t paid', () => {
    const g = game(['Thought Lash']);
    const id = field(g, 'Thought Lash');
    const n = deck(g).length;
    const s = upkeep(g, yes);
    expect([zone(s, id), n - deck(s).length, s.zones.exile.length]).toEqual(['battlefield', 2, 1]);
    const t = upkeep(g, no_);
    // (And with nothing to draw, the game is lost.)
    expect([deck(t).length, t.over, deck(t, 'bob').length > 0]).toEqual([0, true, true]);
  });

  it('Pollen Remedy: three, or six', () => {
    const g = game(['Pollen Remedy', BURN, BEAR, HILL]);
    const [a, b, land] = [field(g, 'Bear'), field(g, 'Bear'), field(g, 'Hill')];
    const s = say(g, 'Pollen Remedy', { targets: [[obj(a), obj(b)]], division: [2, 1] }).g;
    const hurt = (x: GameState, id: string) => say(x, 'Burn', aim(id)).g.objects[id]!;
    expect([hurt(s, a).damage, hurt(s, b).damage]).toEqual([0, 1]);
    const t = say(g, 'Pollen Remedy', { targets: [[obj(a), obj(b)]], division: [2, 4], extras: ['kicker'], costs: { sacrifice: [land] } }).g;
    expect([zone(t, land), hurt(t, b).damage]).toEqual(['graveyard', 0]);
    // (Divided some other way, it goes as evenly as it can.)
    const u = say(g, 'Pollen Remedy', { targets: [[obj(a), obj(b)]], division: [2, 4] }).g;
    expect([hurt(u, a).damage, hurt(u, b).damage]).toEqual([0, 1]);
  });

  it('Fugitive Codebreaker: less to turn up', () => {
    const g = game(['Fugitive Codebreaker', ZIP]);
    const id = give(g, 'alice', 'Fugitive Codebreaker', 'hand');
    ['Zip', 'Zip', 'Zip'].forEach((x) => yard(g, x));
    mana(g);
    const s = settle(act(g, { type: 'cast', player: 'alice', object: id, alt: 'disguise', autoTap: true } as never));
    const n = spent(s);
    const up = legalActions(s, 'alice').find((a) => a.type === 'turn_face_up')!;
    expect(n - spent(act(s, up))).toBe(3);
  });

  it('Mjölnir, Hammer of Thor: for the worthy', () => {
    const g = game(['Mjölnir, Hammer of Thor', BEAR, card('Hero', 'Legendary Creature — Hero', '{R}'), card('Rogue', 'Legendary Creature — Villain', '{R}'), card('Blue', 'Legendary Creature — Hero', '{U}')]);
    const id = field(g, 'Mjölnir, Hammer of Thor');
    const all = ['Bear', 'Hero', 'Rogue', 'Blue'].map((x) => field(g, x));
    mana(g);
    const can = uses(g, id).flatMap((a) => all.filter((x) => { try { act(g, { ...a, ...aim(x) } as never); return true; } catch { return false; } }));
    expect(can).toEqual([all[1]]);
  });
});

describe('opal: mana', () => {
  it('Spectral Searchlight: whose color it is', () => {
    const g = game(['Spectral Searchlight']);
    const id = field(g, 'Spectral Searchlight');
    const list = legalActions(g, 'alice').filter((a) => a.type === 'activate_mana' && a.object === id);
    expect(list.length).toBeGreaterThan(0);
    const mine_ = act(g, list[0]!);
    expect(spent(mine_)).toBe(1);
  });

  it("Jegantha, the Wellspring: mana that can't pay generic costs", () => {
    const g = game(['Jegantha, the Wellspring', card('Grey', 'Artifact', '{1}'), card('Gold', 'Artifact', '{W}{B}'), card('Mix', 'Artifact', '{1}{W/U}{G}'), card('Two', 'Artifact', '{1}{W}'), HILL, FOREST]);
    const id = field(g, 'Jegantha, the Wellspring');
    drain(g);
    const [grey, gold, mix, two] = ['Grey', 'Gold', 'Mix', 'Two'].map((x) => give(g, 'alice', x, 'hand')) as [string, string, string, string];
    const could = (x: GameState) => [grey, gold, mix, two].map((c) => casts(x, c).length > 0);
    expect(could(g)).toEqual([false, true, false, false]);
    const s = settle(act(g, { type: 'cast', player: 'alice', object: gold, autoTap: true } as never));
    expect([zone(s, gold), s.objects[id]!.tapped]).toEqual(['battlefield', true]);
    // Three of the five are left, and none of them is any use for {1}.
    expect(casts(s, grey)).toEqual([]);
    field(g, 'Woods');
    expect(could(g)).toEqual([true, true, true, true]);
    const t = settle(act(g, { type: 'cast', player: 'alice', object: mix, autoTap: true } as never));
    expect([zone(t, mix), casts(t, grey)]).toEqual(['battlefield', []]);
  });

  it('Draugr Necromancer: snow for any color', () => {
    const g = game(['Draugr Necromancer', card('Red', 'Creature — Elf', '{1}{R}', '', { power: '1', toughness: '1' }), card('Snowfield', 'Basic Snow Land — Swamp', '', ''), FOREST]);
    field(g, 'Draugr Necromancer');
    const his = field(g, 'Red', 'bob');
    const s = dies(g, his);
    expect([zone(s, his), counters(s, his, 'ice')]).toEqual(['exile', 1]);
    drain(s);
    ['Woods', 'Woods'].forEach((x) => field(s, x));
    expect(casts(s, his)).toEqual([]);
    field(s, 'Snowfield');
    const t = settle(act(s, { type: 'cast', player: 'alice', object: his, autoTap: true } as never));
    expect([zone(t, his), ...owner(t, his)]).toEqual(['battlefield', 'alice']);
  });

  it('Hall of Gemstone: one color of lands', () => {
    const g = game(['Hall of Gemstone', FOREST, card('Dull', 'Land', '', '{T}: Add {C}.')]);
    field(g, 'Hall of Gemstone');
    const s = until(later(g, COLOR('R')), 'alice', 'main1', COLOR('R'));
    drain(s);
    const [wood, dull] = [field(s, 'Woods'), field(s, 'Dull')];
    const t = act(act(s, legalActions(s, 'alice').find((a) => a.type === 'activate_mana' && a.object === wood)!), legalActions(s, 'alice').find((a) => a.type === 'activate_mana' && a.object === dull)!);
    expect([t.players.alice!.pool.R, t.players.alice!.pool.G, t.players.alice!.pool.C]).toEqual([1, 0, 1]);
  });

  it('Vazi, Keen Negotiator: paid with Treasure', () => {
    const g = game(['Vazi, Keen Negotiator', BEAR, card('Loaf', 'Artifact', '{1}'), card('Hoard', 'Sorcery', '{0}', 'Create two Treasure tokens.'), card('Mill', 'Artifact', '{0}', '{1}: You gain 1 life.'), FOREST]);
    const id = field(g, 'Vazi, Keen Negotiator', 'bob');
    field(g, 'Mill');
    drain(g);
    const s = say_(g, 'Hoard').g;
    const loaf = give(s, 'alice', 'Loaf', 'hand');
    const n = hand(s, 'bob');
    const t = settle(act(s, { type: 'cast', player: 'alice', object: loaf, autoTap: true } as never), onto(id));
    expect([counters(t, id), hand(t, 'bob')]).toEqual([1, n + 1]);
    const mill = t.zones.battlefield.find((x) => t.objects[x]!.card === 'Mill')!;
    const u = settle(act(t, { ...uses(t, mill)[0]!, autoTap: true } as never), onto(id));
    expect([counters(u, id), life(u, 'alice')]).toEqual([2, [21]]);
    field(u, 'Woods');
    expect(counters(settle(act(u, { ...uses(u, mill)[0]!, autoTap: true } as never), onto(id)), id)).toBe(2);
  });

  it('Dynaheir, Invoker Adept: four mana, twice', () => {
    const g = game(['Dynaheir, Invoker Adept', card('Mage', 'Creature — Wizard', '{0}', '{1}, {T}: You gain 1 life.\n{4}: You gain 1 life.')]);
    const id = field(g, 'Dynaheir, Invoker Adept');
    const mage = field(g, 'Mage');
    g.objects[mage]!.sick = true;
    g.objects[id]!.sick = false;
    mana(g);
    const s = useIts(g, id, {}, {});
    const cheap = uses(s, mage).find((a) => (a as { ability: number }).ability === 0)!;
    const t = settle(act(s, { ...cheap, autoTap: true } as never), KEEP);
    expect(life(t, 'alice')).toEqual([21]);
    const dear = uses(t, mage).find((a) => (a as { ability: number }).ability === 1)!;
    const u = settle(act(t, { ...dear, autoTap: true } as never), KEEP);
    expect(life(u, 'alice')).toEqual([23]);
    expect(life(settle(act(u, { ...dear, autoTap: true } as never), KEEP), 'alice')).toEqual([24]);
  });
});

describe('opal: what caused it', () => {
  it('Sacred Ground: only by an opponent', () => {
    const g = game(['Sacred Ground', HILL, card('Rain', 'Instant', '{0}', 'Destroy target land.'), card('Pact', 'Artifact', '{0}', 'Sacrifice a land: You gain 1 life.')]);
    field(g, 'Sacred Ground');
    const land = field(g, 'Hill');
    expect(zone(say(g, 'Rain', aim(land)).g, land)).toBe('graveyard');
    const s = pass(g);
    expect(zone(say_(s, 'Rain', aim(land), {}, 'hand', 'bob').g, land)).toBe('battlefield');
    const pact = field(g, 'Pact');
    expect(zone(useIts(g, pact, { costs: { sacrifice: [land] } }), land)).toBe('graveyard');
  });

  it('Firesong and Sunspeaker: by a white spell', () => {
    const g = game(['Firesong and Sunspeaker', card('Balm', 'Instant', '{W}', 'You gain 2 life.'), card('Salve', 'Instant', '{G}', 'You gain 2 life.'), card('Ray', 'Instant', '{R}{W}', 'Ray deals 2 damage to target player.'), card('Font', 'Artifact', '{0}', '{0}: You gain 1 life.')]);
    field(g, 'Firesong and Sunspeaker');
    const his: Kinds = to(player('bob'));
    const s = say(g, 'Balm', {}, his).g;
    expect(life(s, 'alice', 'bob')).toEqual([22, 17]);
    expect(life(say(g, 'Salve', {}, his).g, 'bob')).toEqual([20]);
    // Lifelink of a red and white spell.
    expect(life(say(g, 'Ray', at_('bob'), his).g, 'alice', 'bob')).toEqual([22, 15]);
    expect(life(useIts(g, field(g, 'Font'), {}, his), 'bob')).toEqual([20]);
  });

  it('Hero of Bretagard, Ranar the Ever-Watchful: exiled from the hand, or from the battlefield by you', () => {
    const g = game(['Hero of Bretagard', 'Ranar the Ever-Watchful', BEAR, card('Out', 'Instant', '{0}', 'Exile all creatures named Bear.'), card('Purge', 'Instant', '{0}', 'Exile a card from your hand.'), card('Later', 'Instant', '{4}', 'You gain 1 life.\nForetell {1}')]);
    const [hero, ranar] = [field(g, 'Hero of Bretagard'), field(g, 'Ranar the Ever-Watchful')];
    field(g, 'Bear'); field(g, 'Bear', 'bob');
    const s = say(g, 'Out').g;
    expect([counters(s, hero), tokens(s, 'alice', 'Spirit Token')]).toHaveLength(2);
    expect([counters(s, hero), tokens(s, 'alice', 'Spirit Token').length]).toEqual([2, 1]);
    const t = say_(pass(g), 'Out', {}, {}, 'hand', 'bob').g;
    expect(counters(t, hero)).toBe(0);
    // The first card foretold each turn is free, and another costs {2}.
    const [a, b] = [give(s, 'alice', 'Later', 'hand'), give(s, 'alice', 'Later', 'hand')];
    mana(s);
    const tell = (x: GameState, id: string) => settle(act(x, { type: 'foretell', player: 'alice', object: id, autoTap: true } as never));
    const one = tell(s, a);
    const two = tell(one, b);
    expect([spent(s) - spent(one), spent(one) - spent(two), counters(two, hero)]).toEqual([0, 2, 4]);
    void ranar;
  });

  it('Cosmos Charger: on anyone’s turn, for less', () => {
    const g = game(['Cosmos Charger', card('Later', 'Instant', '{4}', 'You gain 1 life.\nForetell {1}')]);
    const id = give(g, 'alice', 'Later', 'hand');
    const s = until(g, 'bob', 'main1');
    const his = act(s, { type: 'pass', player: 'bob' } as never);
    mana(his);
    const can = (x: GameState) => legalActions(x, 'alice').some((a) => a.type === 'foretell' && a.object === id);
    expect(can(his)).toBe(false);
    field(his, 'Cosmos Charger');
    expect(can(his)).toBe(true);
    const t = act(his, { type: 'foretell', player: 'alice', object: id, autoTap: true } as never);
    expect(spent(his) - spent(t)).toBe(1);
  });

  it('Aegar, the Freezing Flame: excess damage by a Giant, a Wizard or a spell', () => {
    const g = game(['Aegar, the Freezing Flame', BEAR, card('Bolt', 'Instant', '{0}', 'Bolt deals 3 damage to target creature.'), card('Gun', 'Artifact', '{0}', '{0}: This artifact deals 3 damage to target creature.'), card('Shot', 'Instant', '{0}', '{0}, Discard this card: It deals 3 damage to target creature.')]);
    field(g, 'Aegar, the Freezing Flame');
    const [gun, his] = [field(g, 'Gun'), field(g, 'Bear', 'bob')];
    mana(g);
    const n = hand(g);
    expect(hand(say(structuredClone(g), 'Bolt', aim(his)).g)).toBe(n + 1);
    expect(hand(useIts(g, gun, aim(his)))).toBe(n);
    const shot = give(g, 'alice', 'Shot', 'hand');
    expect(hand(useIts(g, shot, aim(his)))).toBe(n);
  });

  it('Kraven the Hunter: the greatest of theirs', () => {
    const g = game(['Kraven the Hunter', BEAR, TITAN, card('Out', 'Instant', '{0}', 'Destroy all creatures your opponents control.')]);
    const id = field(g, 'Kraven the Hunter');
    const [small, big, my] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob'), field(g, 'Titan')];
    expect([counters(dies(g, small), id), counters(dies(g, big), id), counters(dies(g, my), id)]).toEqual([0, 1, 0]);
    // Both at once: only the greater one.
    expect(counters(say(g, 'Out', {}, {}).g, id)).toBe(1);
  });

  it('Abandoned Sarcophagus: cast from there, exiled unless cycled', () => {
    const CYC = card('Cyc', 'Creature — Ape', '{1}', 'Cycling {2}', { power: '3', toughness: '3' });
    const g = game(['Abandoned Sarcophagus', CYC, ZIP]);
    field(g, 'Abandoned Sarcophagus');
    const id = give(g, 'alice', 'Cyc', 'hand');
    mana(g);
    const s = settle(act(g, uses(g, id)[0]!));
    expect(zone(s, id)).toBe('graveyard');
    const t = settle(act(s, casts(s, id)[0]!));
    expect(zone(t, id)).toBe('battlefield');
    expect(zone(dies(t, id), id)).toBe('exile');
    const zip = say(t, 'Zip');
    expect(zone(zip.g, zip.id)).toBe('graveyard');
  });

  it('Churning Reservoir: once an oil counter has gone', () => {
    const g = game(['Churning Reservoir', BEAR, card('Tap', 'Artifact', '{0}', 'Remove an oil counter from this artifact: You gain 1 life.')]);
    const id = field(g, 'Churning Reservoir');
    const [tap, bear, his] = [field(g, 'Tap'), field(g, 'Bear'), field(g, 'Bear', 'bob')];
    plus(g, tap, 1, 'oil');
    plus(g, his, 1, 'oil');
    mana(g);
    expect(uses(g, id)).toEqual([]);
    expect(uses(dies(g, bear), id)).toEqual([]);
    expect(uses(dies(g, his), id)).toHaveLength(1);
    const s = useIts(g, tap);
    expect(tokens(useIts(s, id), 'alice', 'Phyrexian Goblin Token')).toHaveLength(1);
    expect(uses(mine(s, onto(tap)), id)).toEqual([]);
  });
});

const DISCARD_ = calm;

describe('opal: rules for others', () => {
  it('Tomik, Distinguished Advokist: lands, there and in graveyards', () => {
    const g = game(['Tomik, Distinguished Advokist', HILL, card('Rain', 'Instant', '{0}', 'Destroy target land.'), card('Dig', 'Instant', '{0}', 'Return target land card from a graveyard to its owner’s hand.'), card('Ways', 'Enchantment', '{0}', 'You may play lands from your graveyard.')]);
    const id = field(g, 'Tomik, Distinguished Advokist', 'bob');
    const [mine_, his] = [field(g, 'Hill'), field(g, 'Hill', 'bob')];
    const [old, theirs] = [yard(g, 'Hill'), yard(g, 'Hill', 'bob')];
    field(g, 'Ways'); field(g, 'Ways', 'bob');
    for (const x of [mine_, his]) refused(() => say(g, 'Rain', aim(x)));
    for (const x of [old, theirs]) refused(() => say(g, 'Dig', aim(x)));
    expect(casts(g, old)).toEqual([]);
    const s = pass(g);
    expect(zone(say_(s, 'Rain', aim(mine_), {}, 'hand', 'bob').g, mine_)).toBe('graveyard');
    expect(zone(say_(s, 'Dig', aim(old), {}, 'hand', 'bob').g, old)).toBe('hand');
    expect(casts(until(g, 'bob', 'main1'), theirs, 'bob')).toHaveLength(1);
    expect(casts(dies(g, id), old)).toHaveLength(1);
  });

  it('Trove of Temptation: at least one at you', () => {
    const g = three(['Trove of Temptation', BEAR]);
    field(g, 'Trove of Temptation');
    const [a, b] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    const s = facing(g);
    refused(() => attacks(s, []));
    refused(() => attacks(s, [[a, carol]]));
    refused(() => attacks(s, [[a, carol], [b, carol]]));
    expect(attacks(s, [[a, alice]]).pending?.kind).not.toBe('declare_attackers');
    expect(attacks(s, [[a, carol], [b, alice]]).pending?.kind).not.toBe('declare_attackers');
    // Nobody to attack with, nothing asked.
    expect(until(dies(dies(g, a), b), 'bob', 'main2').step).toBe('main2');
    // Two of them ask, and only one can go: either will do (CR 508.1d). With two, one each.
    field(g, 'Trove of Temptation', 'carol');
    const both = facing(g);
    refused(() => attacks(both, [[a, alice]]));
    refused(() => attacks(both, [[a, alice], [b, alice]]));
    expect(attacks(both, [[a, alice], [b, carol]]).pending?.kind).not.toBe('declare_attackers');
    const lone = facing(dies(g, b));
    refused(() => attacks(lone, []));
    for (const at of [alice, carol]) expect(attacks(lone, [[a, at]]).pending?.kind).not.toBe('declare_attackers');
  });

  it('Gorm the Great: two of them, if there are', () => {
    const g = game(['Gorm the Great', BEAR]);
    const id = field(g, 'Gorm the Great');
    const [a, b] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    const goes = (x: GameState, list: [string, string][]) => blocking(x, [id], list, DISCARD_).turn;
    refused(() => goes(g, []));
    refused(() => goes(g, [[a, id]]));
    expect(goes(g, [[a, id], [b, id]])).toBeGreaterThan(0);
    const one = dies(g, b);
    refused(() => goes(one, []));
    expect(goes(one, [[a, id]])).toBeGreaterThan(0);
  });

  it('Eon Frolicker: their extra turn, and nothing from them until yours', () => {
    const g = three(['Eon Frolicker', BURN, BEAR, card('Jace', 'Legendary Planeswalker — Jace', '{0}', '', { loyalty: '5' })]);
    const jace = loyal(g, 'Jace', 5);
    const bear = field(g, 'Bear', 'bob');
    const { g: s } = say(g, 'Eon Frolicker', {}, to(bob));
    const t = until(s, 'bob', 'main1');
    refused(() => say_(t, 'Burn', at_('alice'), {}, 'hand', 'bob'));
    refused(() => say_(t, 'Burn', aim(jace), {}, 'hand', 'bob'));
    expect(life(say_(t, 'Burn', at_('carol'), {}, 'hand', 'bob').g, 'carol')).toEqual([18]);
    const carols = pass(t);
    expect(life(say_(carols, 'Burn', at_('alice'), {}, 'hand', 'carol').g, 'alice')).toEqual([18]);
    const hits = settle(attacks(facing(t), [[bear, alice]]), calm, (x) => x.step === 'main2');
    expect(life(hits, 'alice')).toEqual([20]);
    // Bob has the turn after Alice’s, and then his own.
    const turns = [until(s, 'bob', 'main1'), until(until(s, 'bob', 'end'), 'bob', 'main1')].map((x) => x.turn);
    expect(turns[1]! - turns[0]!).toBe(1);
    expect(life(say_(pass(until(t, 'alice', 'main1')), 'Burn', at_('alice'), {}, 'hand', 'bob').g, 'alice')).toEqual([18]);
  });

  it('Bitter Feud: between the two of them', () => {
    const g = three(['Bitter Feud', BURN, BEAR, TITAN]);
    const { g: s } = say(g, 'Bitter Feud', {}, enters_({ choice: 'Bob and Carol' }));
    const hers = field(s, 'Titan', 'carol');
    const his = pass(s);
    expect(life(say_(his, 'Burn', at_('carol'), {}, 'hand', 'bob').g, 'carol')).toEqual([16]);
    expect(life(say_(his, 'Burn', at_('alice'), {}, 'hand', 'bob').g, 'alice')).toEqual([18]);
    expect(life(say_(his, 'Burn', at_('bob'), {}, 'hand', 'bob').g, 'bob')).toEqual([18]);
    expect(say_(his, 'Burn', aim(hers), {}, 'hand', 'bob').g.objects[hers]!.damage).toBe(4);
    expect(life(say(s, 'Burn', at_('bob')).g, 'bob')).toEqual([18]);
  });

  it('Kang the Conqueror: no power-ups in that turn', () => {
    const g = game(['Kang the Conqueror', card('Up', 'Creature — Hero', '{0}', 'Power-up — {1}: Put a +1/+1 counter on this creature.')]);
    const [id, up] = [field(g, 'Kang the Conqueror'), field(g, 'Up')];
    mana(g);
    expect(uses(g, up)).toHaveLength(1);
    const s = useIts(g, id);
    expect([counters(s, id), uses(s, up).length]).toEqual([1, 1]);
    const t = until(until(s, 'alice', 'end'), 'alice', 'main1');
    mana(t);
    expect([t.turn - s.turn, uses(t, up).length]).toEqual([1, 0]);
    const u = until(until(t, 'bob', 'main1'), 'alice', 'main1');
    mana(u);
    expect(uses(u, up)).toHaveLength(1);
  });
});

describe('opal: found and brought back', () => {
  it('Doubling Chant: one for each', () => {
    const g = game(['Doubling Chant', BEAR, TITAN, HILL]);
    field(g, 'Bear'); field(g, 'Bear'); field(g, 'Titan'); field(g, 'Hill');
    onTop(g, 'alice', 'Bear', 'Bear', 'Bear', 'Hill');
    const all: Kinds = { search: ((p: { candidates: string[] }) => ({ kind: 'search', objects: p.candidates.slice(0, 1) })) as never };
    const s = say(g, 'Doubling Chant', {}, all).g;
    expect(['Bear', 'Titan', 'Hill'].map((n) => s.zones.battlefield.filter((x) => s.objects[x]!.card === n).length)).toEqual([4, 1, 1]);
    const nobody = say(g, 'Doubling Chant', {}, { search: { kind: 'search', objects: [] } as never }).g;
    expect(nobody.zones.battlefield).toHaveLength(4);
  });

  it('Clarion Ultimatum: five of them', () => {
    const g = game(['Clarion Ultimatum', BEAR, HILL]);
    const mine_ = [field(g, 'Bear'), field(g, 'Hill'), field(g, 'Hill')];
    onTop(g, 'alice', 'Bear', 'Bear', 'Hill', 'Hill', 'Hill');
    const all: Kinds = { ...every, search: ((p: { candidates: string[] }) => ({ kind: 'search', objects: p.candidates.slice(0, 1) })) as never };
    const s = say(g, 'Clarion Ultimatum', {}, all).g;
    const there = s.zones.battlefield.filter((x) => !mine_.includes(x));
    expect(there.map((x) => [s.objects[x]!.card, s.objects[x]!.tapped]).sort()).toEqual([['Bear', true], ['Hill', true], ['Hill', true]]);
  });

  it('Storm Herald: until the next end step', () => {
    const g = game(['Storm Herald', BEAR, card('Wings', 'Enchantment — Aura', '{0}', 'Enchant creature\nEnchanted creature gets +1/+1.'), card('Clear', 'Instant', '{0}', 'Destroy target enchantment.')]);
    const [bear, his] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    const [a, b] = [yard(g, 'Wings'), yard(g, 'Wings')];
    const hosts: string[] = [];
    const s = say(g, 'Storm Herald', {}, { choose_objects: ((p: { candidates: string[]; max: number }) => { if (!p.candidates.includes(a) && !p.candidates.includes(b)) hosts.push(...p.candidates); return { kind: 'choose_objects', objects: p.candidates.includes(a) ? [a, b] : p.candidates.filter((x) => x === bear) }; }) as never, as_enters: ((p: { candidates: string[] }) => { hosts.push(...p.candidates); return { kind: 'as_enters', attach: bear }; }) as never }).g;
    expect([zones(s, a, b), hosts.includes(his)]).toEqual([['battlefield', 'battlefield'], false]);
    expect(size(s, bear)).toEqual([4, 4]);
    expect(zone(say(s, 'Clear', aim(a)).g, a)).toBe('exile');
    expect(zones(until(s, 'bob', 'main1'), a, b)).toEqual(['exile', 'exile']);
  });
});

describe('a process that takes from a library ends with it', () => {
  const armies = (g: GameState) => g.zones.battlefield.filter((x) => g.objects[x]!.token);

  it('Countryside Crusher, Rally the Horde, Demonlord Belzenlok, Primal Surge', () => {
    const g = game(['Countryside Crusher', 'Rally the Horde', 'Demonlord Belzenlok', 'Primal Surge', BEAR, NINE]);
    const only = (...names: string[]) => {
      const h = structuredClone(g);
      h.zones.library.alice!.forEach((x) => delete h.objects[x]);
      h.zones.library.alice = [];
      onTop(h, 'alice', ...names);
      return h;
    };
    const woods = only('Forest', 'Forest', 'Forest');
    const crusher = field(woods, 'Countryside Crusher');
    const s = until(later(woods), 'alice', 'upkeep');
    expect([deck(s).length, size(settle(s, {}, (x) => !x.pending && !x.stack.length && x.step === 'upkeep'), crusher)]).toEqual([0, [6, 6]]);
    // Two spells left, both exiled, and no more: two tokens. Belzenlok's nines come to the hand, and then there are no more.
    expect(armies(say(only('Nine', 'Nine'), 'Rally the Horde').g)).toHaveLength(2);
    const t = say(only('Nine', 'Forest', 'Nine', 'Forest'), 'Demonlord Belzenlok').g;
    expect([hand(t) - hand(g), life(t, 'alice'), deck(t).length]).toEqual([2, [18], 0]);
    expect(deck(say(only('Bear', 'Forest'), 'Primal Surge', {}, yes).g)).toEqual([]);
  });
});
