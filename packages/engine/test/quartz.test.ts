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

/** The most played cards that were still by hand, eighth round: grammar/quartz.ts. */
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

describe('quartz: life, mana and draws', () => {
  it('Reverse the Sands', () => {
    const g = three(['Reverse the Sands']);
    g.players.alice!.life = 5;
    g.players.carol!.life = 12;
    const s = say(g, 'Reverse the Sands', {}, says('20', '5')).g;
    expect(life(s, 'alice', 'bob', 'carol')).toEqual([20, 5, 12]);
    expect(life(say(g, 'Reverse the Sands', {}, says('5', '20')).g, 'alice', 'bob', 'carol')).toEqual([5, 20, 12]);
    // What isn't there can't be given twice.
    refused(() => say(g, 'Reverse the Sands', {}, option(() => '20')));
  });

  it('Mana Web', () => {
    const g = game(['Mana Web', FOREST, HILLS, card('Both', 'Land', '', '{T}: Add {R} or {G}.')]);
    field(g, 'Mana Web');
    const [a, b, hills, both, own] = [field(g, 'Woods', 'bob'), field(g, 'Woods', 'bob'), field(g, 'Hills', 'bob'), field(g, 'Both', 'bob'), field(g, 'Woods')];
    const s = settle(act(later(g), { type: 'activate_mana', player: 'bob', object: a, ability: 0 } as never));
    expect([a, b, hills, both, own].map((x) => !!s.objects[x]!.tapped)).toEqual([true, true, false, true, false]);
    const t = settle(act(later(g), { type: 'activate_mana', player: 'bob', object: hills, ability: 0 } as never));
    expect([a, b, hills, both].map((x) => !!t.objects[x]!.tapped)).toEqual([false, false, true, true]);
    // Yours tapped: nothing.
    expect(settle(act(g, { type: 'activate_mana', player: 'alice', object: own, ability: 0 } as never)).objects[a]!.tapped).toBeFalsy();
  });

  it('Plagiarize', () => {
    const g = game(['Plagiarize', card('Two Cards', 'Instant', '{0}', 'Draw two cards.')]);
    const his = later(g);
    const [a, b] = [hand(his), hand(his, 'bob')];
    const s = say(seconds(his, 'alice'), 'Plagiarize', at_('bob')).g;
    const t = say(seconds(s, 'bob'), 'Two Cards', {}, {}, 'hand', 'bob').g;
    expect([hand(t) - a, hand(t, 'bob') - b]).toEqual([2, 0]);
    // Hers stay hers; and it is over with the turn.
    const u = say(seconds(t, 'alice'), 'Two Cards').g;
    expect([hand(u) - a, hand(u, 'bob') - b]).toEqual([4, 0]);
    // (Down to seven at the end of his turn, and one drawn in the next.)
    expect(hand(later(mine(t)), 'bob') - b).toBe(0);
    // In his draw step too: the first as well.
    const w = settle(until(g, 'alice', 'end'), calm, (x) => x.active === 'bob' && x.step === 'upkeep' && x.priority === 'alice');
    const [c, d] = [hand(w), hand(w, 'bob')];
    const x = until(say(w, 'Plagiarize', at_('bob')).g, 'bob', 'main1');
    expect([hand(x) - c, hand(x, 'bob') - d]).toEqual([1, 0]);
  });

  it('Channel', () => {
    const g = game(['Channel', NINE, ZIP]);
    const s = say(g, 'Channel').g;
    drain(s);
    const makes = (x: GameState) => legalActions(x, 'alice').filter((a) => a.type === 'activate_mana');
    expect(makes(s)).toHaveLength(1);
    let t = s;
    for (let i = 0; i < 3; i++) t = act(t, makes(t)[0]!);
    expect([life(t, 'alice'), t.players.alice!.pool.C, t.stack.length]).toEqual([[17], 3, 0]);
    // Nobody pays life with it without saying so.
    refused(() => act(s, { type: 'cast', player: 'alice', object: give(s, 'alice', 'Nine', 'hand'), autoTap: true } as never));
    expect(makes(mine(s))).toEqual([]);
    expect(legalActions(later(s), 'bob').filter((a) => a.type === 'activate_mana' && a.object === makes(s)[0]!.object)).toEqual([]);
  });

  it('Yavimaya Bloomsage // Channel', () => {
    const g = game(['Yavimaya Bloomsage // Channel', TITAN, BEAR]);
    const [sage, titan, bear] = [field(g, 'Yavimaya Bloomsage // Channel'), field(g, 'Titan'), field(g, 'Bear')];
    const s = mine(g, onto(titan));
    expect(counters(s, titan)).toBe(1);
    mana(s);
    const copies = (x: GameState) => legalActions(x, 'alice').filter((a) => a.type === 'cast' && zone(x, a.object) === 'exile');
    expect([s.objects[sage]!.prepared, copies(s).length]).toEqual([true, 1]);
    const u = settle(act(s, copies(s)[0]!));
    expect([u.objects[sage]!.prepared ?? false, legalActions(u, 'alice').filter((a) => a.type === 'activate_mana').length]).toEqual([false, 1]);
    const t = mine(g, onto(bear));
    mana(t);
    expect([counters(t, bear), copies(t)]).toEqual([1, []]);
  });

  it('Mindstorm Crown', () => {
    const g = game(['Mindstorm Crown', ZIP]);
    field(g, 'Mindstorm Crown');
    expect(life(mine(g), 'alice')).toEqual([19]);
    const h = structuredClone(g);
    emptied(h, 'alice');
    const s = mine(h);
    expect([life(s, 'alice'), hand(s)]).toEqual([[20], 2]);
  });

  it('Bargaining Table; Voodoo Doll', () => {
    const g = three(['Bargaining Table', 'Voodoo Doll']);
    const [table, doll] = [field(g, 'Bargaining Table'), field(g, 'Voodoo Doll')];
    g.zones.hand.carol!.splice(3).forEach((x) => { g.objects[x]!.zone = 'library'; g.zones.library.carol!.push(x); });
    mana(g, 'alice', 1);
    const s = useIts(g, table);
    expect([hand(s) - hand(g), spent(s)]).toEqual([1, 3]);
    plus(g, doll, 2, 'pin');
    const t = useIts(g, doll, at_('bob'));
    expect([life(t, 'bob'), spent(t)]).toEqual([[18], 2]);
    plus(g, doll, 4, 'pin');
    const h = structuredClone(g);
    expect(uses(h, doll)).toEqual([]);
    // Untapped at the end of the turn: gone, and it hurts.
    const u = later(g);
    expect([zone(u, doll), life(u, 'alice')]).toEqual(['graveyard', [16]]);
  });

  it('Ashiok, Wicked Manipulator: life paid with the library', () => {
    const PAYS = card('Pays', 'Artifact', '{0}', 'Pay 3 life: You gain 1 life.');
    const g = game(['Ashiok, Wicked Manipulator', PAYS]);
    const [pays] = [field(g, 'Pays'), loyal(g, 'Ashiok, Wicked Manipulator', 5)];
    const n = deck(g).length;
    const s = useIts(g, pays);
    expect([life(s, 'alice'), n - deck(s).length, s.zones.exile.length]).toEqual([[21], 3, 3]);
    // Too few cards: life, as ever.
    const h = structuredClone(g);
    h.zones.library.alice!.splice(2).forEach((x) => { h.objects[x]!.zone = 'graveyard'; h.zones.graveyard.alice!.push(x); });
    const t = useIts(h, pays);
    expect([life(t, 'alice'), deck(t).length]).toEqual([[18], 2]);
  });
});

describe('quartz: copies', () => {
  const DIG = free('Dig', 'Instant', 'Exile all cards from your graveyard.');

  it('Spirit of Resilience', () => {
    const g = game(['Spirit of Resilience', DIG, TITAN, ZIP, BEAR]);
    const id = field(g, 'Spirit of Resilience');
    const [titan, zip] = [yard(g, 'Titan'), yard(g, 'Zip')];
    const s = say(g, 'Dig', {}, { ...yes, ...these(titan) }).g;
    expect([zone(s, titan), zone(s, zip), size(s, id), now(s, id).name]).toEqual(['exile', 'exile', [8, 8], 'Titan']);
    const t = later(s);
    expect([size(t, id), now(t, id).name]).toEqual([[3, 3], 'Spirit of Resilience']);
    expect(size(say(g, 'Dig', {}, no_).g, id)).toEqual([3, 3]);
    // No artifact or creature among them: the counter, and nothing to ask.
    const h = game(['Spirit of Resilience', DIG, ZIP]);
    const other = field(h, 'Spirit of Resilience');
    yard(h, 'Zip');
    expect(size(say(h, 'Dig', {}, yes).g, other)).toEqual([3, 3]);
  });

  it('Dominion Saboteur', () => {
    const g = game(['Dominion Saboteur', card('Lady', 'Legendary Creature — Bear', '{2}', '', { power: '2', toughness: '2' })]);
    const lady = field(g, 'Lady');
    plus(g, lady, 2);
    plus(g, lady, 1, 'charge');
    const s = say(g, 'Dominion Saboteur', {}, enters_({ copy: lady }));
    expect([now(s.g, s.id).name, size(s.g, s.id), counters(s.g, s.id, 'charge'), zone(s.g, lady), now(s.g, s.id).supertypes]).toEqual(['Lady', [4, 4], 1, 'battlefield', []]);
    const t = say(g, 'Dominion Saboteur', {}, enters_({ copy: null }));
    expect(size(t.g, t.id)).toEqual([3, 3]);
  });

  it('The Fourteenth Doctor', () => {
    const g = game(['The Fourteenth Doctor', 'The Tenth Doctor', BEAR, card('Old Doctor', 'Creature — Time Lord Doctor', '{3}', '', { power: '9', toughness: '9' })]);
    const early = yard(g, 'Old Doctor');
    const [there] = onTop(g, 'alice', 'Old Doctor', 'Bear');
    const s = say(g, 'The Fourteenth Doctor', {}, enters_({ copy: there }));
    expect([zone(s.g, there!), size(s.g, s.id), has(s.g, s.id, 'haste')]).toEqual(['graveyard', [9, 9], true]);
    expect(has(mine(s.g), s.id, 'haste')).toBe(false);
    refused(() => say(g, 'The Fourteenth Doctor', {}, enters_({ copy: early })));
    const t = say(g, 'The Fourteenth Doctor', {}, enters_({ copy: null }));
    expect([size(t.g, t.id), has(t.g, t.id, 'haste')]).toEqual([[3, 4], false]);
  });

  it('Kindle the Inner Flame', () => {
    const g = game(['Kindle the Inner Flame', beast('Spark', 'Elemental'), BEAR]);
    const [bear, spark] = [field(g, 'Bear'), field(g, 'Spark')];
    const s = say(g, 'Kindle the Inner Flame', aim(bear)).g;
    expect(coins(s).map((x) => [now(s, x).name, has(s, x, 'haste')])).toEqual([['Bear', true]]);
    expect(coins(later(s))).toEqual([]);
    // From the graveyard, with three Elementals to behold.
    const id = yard(g, 'Kindle the Inner Flame');
    mana(g);
    expect(casts(g, id)).toEqual([]);
    const h = structuredClone(g);
    const [two, three_] = [field(h, 'Spark'), give(h, 'alice', 'Spark', 'hand')];
    const how = casts(h, id)[0]!;
    const t = settle(act(h, { ...how, ...aim(spark), costs: { reveal: [spark, two, three_] }, autoTap: true } as never));
    expect([coins(t).length, zone(t, id), zone(t, three_)]).toEqual([1, 'exile', 'hand']);
    refused(() => act(h, { ...how, ...aim(spark), costs: { reveal: [spark, two] }, autoTap: true } as never));
  });

  it("Titania's Song", () => {
    const g = game(["Titania's Song", card('Rock', 'Artifact', '{3}', '{T}: Add {C}{C}{C}.'), card('Relic', 'Artifact Creature — Golem', '{5}', 'Flying', { power: '1', toughness: '1' }), free('Hush', 'Instant', 'Destroy target enchantment.')]);
    const [rock, relic, song] = [field(g, 'Rock', 'bob'), field(g, 'Relic'), field(g, "Titania's Song")];
    expect([size(g, rock), size(g, relic), has(g, relic, 'flying'), now(g, rock).types]).toEqual([[3, 3], [1, 1], true, ['Artifact', 'Creature']]);
    // Until the end of the turn, though it is gone.
    const s = say(g, 'Hush', aim(song)).g;
    expect([zone(s, song), size(s, rock)]).toEqual(['graveyard', [3, 3]]);
    const t = later(s);
    expect([now(t, rock).types, t.zones.command.length]).toEqual([['Artifact'], g.zones.command.length]);
    expect(legalActions(t, 'bob').filter((a) => a.type === 'activate_mana' && a.object === rock)).toHaveLength(1);
  });
});

describe('quartz: combat', () => {
  it('Taunt; Siren’s Call', () => {
    const g = three(['Taunt', "Siren's Call", BEAR, WALL]);
    const [a, b] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'carol')];
    const s = say(g, 'Taunt', at_('bob')).g;
    const t = facing(s);
    refused(() => attacks(t, []));
    refused(() => attacks(t, [[a, carol]]));
    expect(attacks(t, [[a, alice]]).pending?.kind).not.toBe('declare_attackers');
    // Only in his next turn.
    const u = settle(until(attacks(t, [[a, alice]]), 'carol', 'main1', calm), {}, (x) => x.pending?.kind === 'declare_attackers');
    expect(attacks(u, [], 'carol').step).toBeTruthy();
    expect(b).toBeTruthy();
    refused(() => say(g, "Siren's Call"));
    // Everybody but those that didn't go; a Wall and what has only just come are let off.
    const his = later(g);
    const [wall, fresh] = [field(his, 'Wall', 'bob'), give(his, 'bob', 'Bear', 'battlefield', { sick: true })];
    const v = say(seconds(his, 'alice'), "Siren's Call").g;
    const w = settle(v, {}, (x) => x.pending?.kind === 'declare_attackers');
    refused(() => attacks(w, []));
    refused(() => attacks(w, [[a, carol]]));
    const x = until(attacks(w, [[a, carol], [wall, carol]]), 'carol', 'main1', calm);
    expect(zones(x, a, wall, fresh)).toEqual(['battlefield', 'battlefield', 'battlefield']);
    // One that couldn't.
    const held = structuredClone(his);
    held.objects[a]!.tapped = true;
    held.objects[wall]!.tapped = true;
    const y = until(say(seconds(held, 'alice'), "Siren's Call").g, 'carol', 'main1', calm);
    expect(zones(y, a, wall, fresh)).toEqual(['graveyard', 'battlefield', 'battlefield']);
    // After attackers: too late.
    refused(() => say(seconds(attacks(facing(g), []), 'alice'), "Siren's Call"));
  });

  it('Master Warcraft', () => {
    const g = game(['Master Warcraft', BEAR, TITAN]);
    const [bear, titan, mine_] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob'), field(g, 'Bear')];
    const his = later(g);
    const s = say(seconds(his, 'alice'), 'Master Warcraft').g;
    const asked = settle(s, {}, (x) => !!x.pending);
    expect([asked.pending!.kind, (asked.pending as { player: string }).player]).toEqual(['choose_objects', 'alice']);
    const t = settle(asked, these(bear), (x) => x.pending?.kind === 'declare_attackers');
    refused(() => attacks(t, []));
    refused(() => attacks(t, [[titan, alice]]));
    const u = attacks(t, [[bear, alice]]);
    const v = settle(u, {}, (x) => x.pending?.kind === 'declare_blockers');
    expect((v.pending as { player: string }).player).toBe('alice');
    // Nobody: then nobody.
    const w = until(settle(asked, none_, (x) => !x.pending), 'bob', 'main2');
    expect(life(w, 'alice')).toEqual([20]);
    // In her own turn she attacks as ever, and chooses the blocks.
    const x = say(g, 'Master Warcraft').g;
    const y = settle(declare(x, [mine_]), {}, (z) => z.pending?.kind === 'declare_blockers');
    expect((y.pending as { player: string }).player).toBe('alice');
    // Too late once attackers have been declared.
    refused(() => say(declare(g, [mine_]), 'Master Warcraft'));
  });

  it('Triton Tactics', () => {
    const g = game(['Triton Tactics', BEAR, TITAN]);
    const [a, b, his, idle] = [field(g, 'Bear'), field(g, 'Bear'), field(g, 'Titan', 'bob'), field(g, 'Titan', 'bob')];
    g.objects[a]!.tapped = true;
    const s = say(seconds(attacks(facing(g), [[his, alice], [idle, alice]]), 'alice'), 'Triton Tactics', { targets: [[obj(a), obj(b)]] }).g;
    expect([!!s.objects[a]!.tapped, size(s, a), size(s, b)]).toEqual([false, [2, 5], [2, 5]]);
    const t = settle(s, {}, (x) => x.pending?.kind === 'declare_blockers');
    const u = act(t, { type: 'choose', player: 'alice', answer: { kind: 'declare_blockers', blocks: [{ blocker: a, attacker: his }] } } as never);
    // (Untapped meanwhile: tapped again as combat ends.)
    u.objects[his]!.tapped = false;
    const v = until(structuredClone(u), 'bob', 'main2');
    expect(!!v.objects[his]!.tapped).toBe(true);
    const w = later(until(v, 'alice', 'main1'));
    expect([!!w.objects[his]!.tapped, !!w.objects[idle]!.tapped]).toEqual([true, false]);
    expect(later(until(w, 'alice', 'main1')).objects[his]!.tapped).toBeFalsy();
  });

  it('Touch of Moonglove', () => {
    const g = game(['Touch of Moonglove', BEAR, TITAN]);
    const [bear, titan] = [field(g, 'Bear'), field(g, 'Titan', 'bob')];
    const s = blocking(g, [bear], [[titan, bear]]);
    const t = say(s, 'Touch of Moonglove', aim(bear)).g;
    expect([size(t, bear), has(t, bear, 'deathtouch')]).toEqual([[3, 2], true]);
    const u = until(t, 'alice', 'main2');
    expect([zone(u, titan), life(u, 'bob')]).toEqual(['graveyard', [18]]);
    expect(life(dies(g, titan), 'bob')).toEqual([20]);
  });

  it('Aradesh, the Founder', () => {
    const g = game(['Aradesh, the Founder', BEAR, TITAN]);
    const [id, bear, titan] = [field(g, 'Aradesh, the Founder'), field(g, 'Bear'), field(g, 'Titan')];
    const go = (enlisted: string | null, who = id) => {
      const s = settle(g, {}, (x) => x.pending?.kind === 'declare_attackers');
      const t = act(s, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: who, target: bob }], ...(enlisted ? { enlist: [{ attacker: who, tap: enlisted }] } : {}) } } as never);
      return settle(t, {}, (x) => !x.stack.length && !x.pending);
    };
    const s = go(titan);
    expect([size(s, id), has(s, id, 'double_strike')]).toEqual([[8, 4], true]);
    plus(g, id, 3);
    expect(hand(go(bear)) - hand(g)).toBe(1);
    plus(g, id, 0);
    const t = go(bear);
    expect([size(t, id), has(t, id, 'double_strike'), hand(t) - hand(g)]).toEqual([[3, 4], true, 0]);
    expect(has(go(null), id, 'double_strike')).toBe(false);
    expect(has(go(null, bear), bear, 'double_strike')).toBe(false);
  });

  it('Awesome Presence', () => {
    const g = game(['Awesome Presence', BEAR, HILLS]);
    const [bear, a, b] = [field(g, 'Bear'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    wear(g, 'Awesome Presence', bear);
    refused(() => blocking(g, [bear], [[a, bear]]));
    lands(g, 'bob', 5, 'Hills');
    const s = blocking(g, [bear], [[a, bear]], pay(true));
    expect(s.zones.battlefield.filter((x) => s.objects[x]!.tapped && s.objects[x]!.controller === 'bob')).toHaveLength(3);
    refused(() => blocking(g, [bear], [[a, bear], [b, bear]], pay(true)));
  });

  it('Kira Nerys, Firebrand', () => {
    const g = game(['Kira Nerys, Firebrand', BEAR]);
    field(g, 'Kira Nerys, Firebrand');
    const FLASH = card('Muster Now', 'Instant', '{0}', 'Create a 1/1 white Soldier creature token.');
    const s = say(g, 'Bear');
    expect([!!s.g.objects[s.id]!.tapped, size(s.g, s.id)]).toEqual([false, [3, 3]]);
    const h = game(['Kira Nerys, Firebrand', FLASH]);
    const k = field(h, 'Kira Nerys, Firebrand');
    const u = say(attacking(h, [k]), 'Muster Now').g;
    expect(coins(u).map((x) => [!!u.objects[x]!.tapped, size(u, x), !!u.combat!.attackers[x]])).toEqual([[true, [2, 2], true]]);
  });

  it('Three Dog, Galaxy News DJ', () => {
    const g = game(['Three Dog, Galaxy News DJ', card('Might', 'Enchantment — Aura', '{0}', 'Enchant creature\nEnchanted creature gets +2/+2.'), BEAR]);
    const [dog, a, b] = [field(g, 'Three Dog, Galaxy News DJ'), field(g, 'Bear'), field(g, 'Bear')];
    const aura = wear(g, 'Might', dog);
    lands(g, 'alice', 2);
    const s = attacking(g, [dog, a, b], { ...pay(true), ...these(aura as never) });
    expect([size(s, dog), size(s, a), size(s, b), coins(s).length, zone(s, aura as never)]).toEqual([[1, 5], [4, 4], [4, 4], 2, 'graveyard']);
    const t = attacking(g, [dog, a, b], pay(false));
    expect([size(t, dog), coins(t)]).toEqual([[3, 7], []]);
  });

  it("Thrasta, Tempest's Roar: trample over planeswalkers", () => {
    const g = game(["Thrasta, Tempest's Roar", BEAR, card('Sage', 'Planeswalker — Sage', '{0}', '+1: You gain 5 life.', { loyalty: '3' })]);
    const [id, other, sage, bear] = [field(g, "Thrasta, Tempest's Roar"), field(g, 'Bear'), loyal(g, 'Sage', 3, 'bob'), field(g, 'Bear', 'bob')];
    const at = { kind: 'planeswalker', object: sage };
    const asks = (x: GameState) => settle(x, calm, (y) => y.pending?.kind === 'assign_combat_damage');
    const s = asks(declare(g, [id], {}, at));
    expect((s.pending as unknown as { choices: object[] }).choices[0]).toMatchObject({ blockers: [], trampleTarget: { object: sage }, beyondTarget: bob, suggested: [{ amount: 3 }, { to: bob, amount: 4 }] });
    const gives = (x: GameState, ...l: [object, number][]) => settle(act(x, { type: 'choose', player: 'alice', answer: { kind: 'assign_combat_damage', assignments: { [id]: l.map(([to, amount]) => ({ to, amount })) } } } as never), calm, (y) => y.step === 'main2');
    const it_ = { kind: 'permanent', object: sage };
    expect([life(gives(s, [it_, 3], [bob, 4]), 'bob'), life(gives(s, [it_, 7]), 'bob')]).toEqual([[16], [20]]);
    refused(() => gives(s, [it_, 2], [bob, 5]));
    // Blocked: that one first.
    const t = asks(blocking(g, [id], [[bear, id]], {}, at));
    const him = { kind: 'permanent', object: bear };
    expect([life(gives(t, [him, 2], [it_, 3], [bob, 2]), 'bob')]).toEqual([[18]]);
    refused(() => gives(t, [him, 1], [it_, 3], [bob, 3]));
    // What another deals to it in the same step counts.
    const u = asks(act(settle(g, {}, (x) => x.pending?.kind === 'declare_attackers'), { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: id, target: at }, { attacker: other, target: at }] } } as never));
    expect(life(gives(u, [it_, 1], [bob, 6]), 'bob')).toEqual([14]);
    refused(() => gives(u, [bob, 7]));
    // The planeswalker gone: all of it to the one who controlled it (CR 702.19e).
    const v = declare(g, [id], {}, at);
    v.objects[sage]!.counters.loyalty = 0;
    expect(life(until(structuredClone(v), 'alice', 'main2'), 'bob')).toEqual([13]);
  });
});

describe('quartz: what enters, leaves and dies', () => {
  it('Gather Specimens', () => {
    const NOW = card('Now', 'Creature — Bear', '{0}', 'Flash\nWhen this creature enters, you gain 5 life.', { power: '2', toughness: '2' });
    const g = game(['Gather Specimens', NOW, card('Muster Now', 'Instant', '{0}', 'Create a 1/1 white Soldier creature token.'), free('Rise', 'Instant', 'Return target creature card from your graveyard to the battlefield.'), BEAR]);
    const s = seconds(say(g, 'Gather Specimens').g, 'bob');
    const t = say(s, 'Now', {}, {}, 'hand', 'bob');
    expect([owner(t.g, t.id), life(t.g, 'alice', 'bob')]).toEqual([['alice'], [25, 20]]);
    const u = say(s, 'Muster Now', {}, {}, 'hand', 'bob').g;
    expect([coins(u).length, coins(u, 'bob').length, u.objects[coins(u)[0]!]!.owner]).toEqual([1, 0, 'bob']);
    const dead = yard(s, 'Bear', 'bob');
    expect(owner(say(s, 'Rise', aim(dead), {}, 'hand', 'bob').g, dead)).toEqual(['alice']);
    // It stays hers; and what comes the next turn is his.
    const v = later(t.g);
    expect(owner(v, t.id)).toEqual(['alice']);
    const w = say(v, 'Now', {}, {}, 'hand', 'bob');
    expect(owner(w.g, w.id)).toEqual(['bob']);
  });

  it('Diabolic Servitude', () => {
    const g = game(['Diabolic Servitude', BEAR, TITAN, free('Hush', 'Instant', 'Destroy target enchantment.')]);
    const [titan, bear] = [yard(g, 'Titan'), field(g, 'Bear')];
    const s = say(g, 'Diabolic Servitude', {}, onto(titan));
    expect([zone(s.g, titan), zone(dies(s.g, bear), s.id)]).toEqual(['battlefield', 'battlefield']);
    expect(zones(dies(s.g, titan), titan, s.id)).toEqual(['exile', 'hand']);
    expect(zones(say(s.g, 'Hush', aim(s.id)).g, titan, s.id)).toEqual(['exile', 'graveyard']);
  });

  it('Havengul Laboratory // Havengul Mystery', () => {
    const g = game(['Havengul Laboratory // Havengul Mystery', TITAN]);
    const id = field(g, 'Havengul Laboratory // Havengul Mystery');
    const titan = yard(g, 'Titan');
    let s = g;
    mana(s);
    for (let i = 0; i < 3; i++) {
      s.objects[id]!.tapped = false;
      s = structuredClone(useIts(s, id));
    }
    mana(s);
    for (const clue of coins(s)) s = useIts(s, clue);
    const t = later(s, onto(titan));
    expect([zone(t, titan), t.objects[id]!.face]).toEqual(['battlefield', 1]);
    const u = dies(t, titan);
    expect([u.objects[id]!.face, zone(u, titan)]).toEqual([0, 'graveyard']);
  });

  it('Selenia, the Cursed Heart', () => {
    const g = three(['Selenia, the Cursed Heart', ZIP, BURN]);
    const id = field(g, 'Selenia, the Cursed Heart');
    expect(life(say(g, 'Zip').g, 'alice')).toEqual([22]);
    const s = dies(g, id, to(bob));
    const [curse] = coins(s);
    expect([now(s, curse!).name, now(s, curse!).supertypes, now(s, curse!).colors, now(s, curse!).subtypes]).toEqual(["Selenia's Curse", ['Legendary'], ['B'], ['Aura', 'Curse']]);
    expect(life(say(s, 'Burn', at_('bob')).g, 'bob')).toEqual([16]);
    expect(life(say(s, 'Burn', at_('carol')).g, 'carol')).toEqual([18]);
    expect(life(say(s, 'Burn', at_('alice')).g, 'alice')).toEqual([18]);
  });

  it('Bomb Squad', () => {
    const g = game(['Bomb Squad', TITAN, BEAR]);
    const [squad, titan, bear] = [field(g, 'Bomb Squad'), field(g, 'Titan', 'bob'), field(g, 'Bear', 'bob')];
    const s = useIts(g, squad, aim(titan));
    expect(counters(s, titan, 'fuse')).toBe(1);
    const t = mine(s);
    expect([counters(t, titan, 'fuse'), counters(t, bear, 'fuse')]).toEqual([2, 0]);
    plus(t, titan, 3, 'fuse');
    const u = useIts(structuredClone(t), squad, aim(titan));
    expect([zone(u, titan), life(u, 'alice', 'bob')]).toEqual(['graveyard', [20, 16]]);
  });

  it('Wolverine, Fierce Fighter', () => {
    const g = game(['Wolverine, Fierce Fighter', BURN, card('Bolt', 'Instant', '{0}', 'Bolt deals 4 damage to any target.')]);
    const id = field(g, 'Wolverine, Fierce Fighter');
    const s = say(g, 'Bolt', aim(id)).g;
    expect([zone(s, id), s.objects[id]!.damage]).toEqual(['battlefield', 4]);
    const t = say(s, 'Burn', aim(id)).g;
    expect([zone(t, id), t.objects[id]!.damage]).toEqual(['battlefield', 2]);
    expect(say(t, 'Bolt', aim(id)).g.objects[id]!.damage).toBe(4);
  });

  it('Zabaz, the Glimmerwasp', () => {
    const g = game(['Zabaz, the Glimmerwasp', card('Worker', 'Artifact Creature — Worker', '{0}', 'Modular 2', { power: '0', toughness: '0' }), BEAR, GROW]);
    const zabaz = say(g, 'Zabaz, the Glimmerwasp');
    const w = say(zabaz.g, 'Worker');
    expect([counters(zabaz.g, zabaz.id), counters(w.g, w.id)]).toEqual([1, 2]);
    // Two, and one more; other counters are as many as ever.
    const s = dies(w.g, w.id, { ...yes, ...onto(zabaz.id) });
    expect(counters(s, zabaz.id)).toBe(4);
    expect(counters(say(s, 'Grow', aim(zabaz.id)).g, zabaz.id)).toBe(5);
  });

  it('Blue, Loyal Raptor', () => {
    const g = game(['Blue, Loyal Raptor', beast('Rex', 'Dinosaur'), BEAR]);
    const blue = field(g, 'Blue, Loyal Raptor');
    plus(g, blue, 3);
    plus(g, blue, 1, 'flying');
    const [rex, bear] = [say(g, 'Rex'), say(g, 'Bear')];
    expect([counters(rex.g, rex.id), counters(rex.g, rex.id, 'flying'), counters(bear.g, bear.id)]).toEqual([1, 1, 0]);
  });

  it('Soulflayer', () => {
    const g = game(['Soulflayer', card('Hawk', 'Creature — Bird', '{1}', 'Flying, vigilance, menace', { power: '1', toughness: '1' }), card('Charm', 'Sorcery', '{1}', 'Trample'), card('Swamp', 'Basic Land — Swamp', '')]);
    const [hawk, zip] = [yard(g, 'Hawk'), yard(g, 'Charm')];
    lands(g, 'alice', 4, 'Swamp');
    const id = give(g, 'alice', 'Soulflayer', 'hand');
    const s = settle(act(g, { type: 'cast', player: 'alice', object: id, autoTap: true, delve: [hawk, zip], costs: { delve: [hawk, zip] } } as never));
    expect([has(s, id, 'flying'), has(s, id, 'vigilance'), has(s, id, 'menace'), has(s, id, 'trample')]).toEqual([true, true, false, false]);
  });
});

describe('quartz: spells', () => {
  it("Aminatou's Augury", () => {
    const g = game(["Aminatou's Augury", FOREST, NINE, BEAR, TITAN, ZIP, card('Rock', 'Artifact Creature — Golem', '{3}', '', { power: '3', toughness: '3' })]);
    const [woods, nine, bear, titan, rock] = onTop(g, 'alice', 'Woods', 'Nine', 'Bear', 'Titan', 'Rock', 'Forest', 'Forest', 'Forest');
    const s = say(g, "Aminatou's Augury", {}, { ...yes, ...these(woods!) }).g;
    drain(s);
    expect([zone(s, woods!), zone(s, nine!), s.zones.exile.length]).toEqual(['battlefield', 'exile', 7]);
    const can = (x: GameState) => [nine, bear, titan, rock].map((c) => casts(x, c!).length > 0);
    expect(can(s)).toEqual([true, true, true, true]);
    const go = (x: GameState, id: string) => settle(act(x, casts(x, id)[0]!));
    const t = go(s, bear!);
    // One creature spell: another isn't free, but an artifact creature may be, as an artifact.
    expect(can(t)).toEqual([true, false, false, true]);
    expect(can(go(t, rock!))).toEqual([true, false, false, false]);
    const u = go(t, nine!);
    expect([life(u, 'alice'), can(u)]).toEqual([[29], [false, false, false, true]]);
    expect(can(mine(s))).toEqual([false, false, false, false]);
  });

  it('Cultural Exchange', () => {
    const g = three(['Cultural Exchange', BEAR, TITAN]);
    const [a, b, his, hers] = [field(g, 'Bear'), field(g, 'Bear'), field(g, 'Titan', 'bob'), field(g, 'Titan', 'carol')];
    const s = say(g, 'Cultural Exchange', at_('alice', 'bob'), these(a, his)).g;
    expect(owner(s, a, b, his, hers)).toEqual(['bob', 'alice', 'alice', 'carol']);
    expect(owner(mine(s), a, his)).toEqual(['bob', 'alice']);
    // No more than the other player has; and none is fine.
    expect(owner(say(g, 'Cultural Exchange', at_('alice', 'bob'), none_).g, a, b, his)).toEqual(['alice', 'alice', 'bob']);
    refused(() => say(g, 'Cultural Exchange', at_('alice', 'bob'), { choose_objects: { kind: 'choose_objects', objects: [a, b] } as never }));
    refused(() => say(g, 'Cultural Exchange', at_('bob', 'bob'), none_));
  });

  it('Guile', () => {
    const NOPE = card('Nope', 'Instant', '{0}', 'Counter target spell.');
    const g = game(['Guile', NOPE, NINE, BEAR]);
    const guile = field(g, 'Guile');
    const his = later(g);
    mana(his, 'bob');
    const id = give(his, 'bob', 'Nine', 'hand');
    const on = (x: GameState, replies: Kinds) => {
      const s = pass(act(x, { type: 'cast', player: 'bob', object: id, autoTap: true } as never));
      return say(s, 'Nope', aim(id), replies).g;
    };
    const s = on(his, yes);
    expect([life(s, 'alice', 'bob'), zone(s, id)]).toEqual([[29, 20], 'graveyard']);
    const t = on(his, no_);
    expect([life(t, 'alice', 'bob'), zone(t, id)]).toEqual([[20, 20], 'exile']);
    // Back into the library from wherever it dies.
    expect(zone(dies(g, guile), guile)).toBe('library');
  });

  it('Codie, Ravenous Codex', () => {
    const PREP = CARD['Yavimaya Bloomsage // Channel']!;
    expect(PREP).toBeTruthy();
    const g = game(['Codie, Ravenous Codex', 'Yavimaya Bloomsage // Channel', BEAR]);
    const [codie, sage, bear] = [field(g, 'Codie, Ravenous Codex'), field(g, 'Yavimaya Bloomsage // Channel'), field(g, 'Bear')];
    mana(g);
    const s = useIts(g, codie);
    expect([!!s.objects[sage]!.prepared, !!s.objects[bear]!.prepared]).toEqual([true, false]);
    mana(s);
    const copy = legalActions(s, 'alice').find((a) => a.type === 'cast' && zone(s, a.object) === 'exile')!;
    const t = act(s, copy);
    // The spell, and the ability that copies it.
    expect(t.stack).toHaveLength(2);
    const u = settle(t, KEEP);
    expect(legalActions(u, 'alice').filter((a) => a.type === 'activate_mana')).toHaveLength(2);
    // Another spell: nothing.
    expect(act(s, { type: 'cast', player: 'alice', object: give(s, 'alice', 'Bear', 'hand') } as never).stack).toHaveLength(1);
  });

  it('Ondu Rising', () => {
    const g = game(['Ondu Rising', BEAR]);
    const [bear, land] = [field(g, 'Bear'), lands(g, 'alice', 1)[0]!];
    const s = say(g, 'Ondu Rising').g;
    expect(life(at2(s, [bear]), 'alice', 'bob')).toEqual([22, 18]);
    mana(g);
    const id = give(g, 'alice', 'Ondu Rising', 'hand');
    const how = casts(g, id).find((a) => JSON.stringify(a).includes('awaken'))!;
    const t = settle(act(g, { ...how, ...aim(land) } as never));
    expect([size(t, land), has(t, land, 'haste'), now(t, land).types]).toEqual([[4, 4], true, ['Land', 'Creature']]);
    expect(life(at2(t, [bear, land]), 'alice', 'bob')).toEqual([26, 14]);
  });

  it('a card something lets you cast as though it had flash is offered at any time', () => {
    const g = game([card('Usurper', 'Enchantment', '{0}', 'When this enchantment enters, exile target creature card from a graveyard.\nDuring your turn, you may cast cards exiled with this enchantment and you may cast them as though they had flash. Mana of any type can be spent to cast those spells.'), BEAR]);
    const bear = yard(g, 'Bear', 'bob');
    const s = say(g, 'Usurper', {}, onto(bear)).g;
    expect(casts(s, bear)).toHaveLength(1);
    expect(casts(until(s, 'alice', 'end'), bear)).toHaveLength(1);
  });

  it('Valleymaker', () => {
    const g = three(['Valleymaker', FOREST, HILLS, TITAN]);
    const [id, titan] = [field(g, 'Valleymaker'), field(g, 'Titan', 'bob')];
    lands(g, 'alice', 1, 'Woods');
    const s = act(g, { ...legalActions(g, 'alice').find((a) => (a.type === 'activate_mana' || a.type === 'activate') && a.object === id)! } as never);
    expect(s).toBeTruthy();
    const h = structuredClone(g);
    lands(h, 'alice', 1, 'Hills');
    expect(activate(h, id, /3 damage/, aim(titan), firsts).objects[titan]!.damage).toBe(3);
  });
});

describe('quartz: turn by turn', () => {
  it('Day of the Moon', () => {
    const g = three(['Day of the Moon', BEAR, TITAN]);
    const [bear, titan, own] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob'), field(g, 'Bear')];
    const goes: Kinds = { declare_attackers: ((p: { player: string }) => ({ kind: 'declare_attackers', attacks: p.player === 'bob' ? [{ attacker: bear, target: carol }] : p.player === 'alice' ? [{ attacker: own, target: bob }] : [] })) as never };
    const s = chapter(g, 'Day of the Moon', 1, says('Bear')).g;
    const goaded = (x: GameState, id: string) => (x.objects[id]!.goadedBy ?? []).length;
    expect([goaded(s, bear), goaded(s, titan), goaded(s, own)]).toEqual([1, 0, 1]);
    // The next chapter: those named before too.
    const t = mine(s, { ...says('Titan'), ...goes });
    expect([goaded(t, bear), goaded(t, titan)]).toEqual([1, 1]);
  });

  it('Long List of the Ents', () => {
    const g = game(['Long List of the Ents', BEAR, TITAN]);
    const s = chapter(g, 'Long List of the Ents', 1, says('Bear')).g;
    const t = say(s, 'Titan');
    const u = say(t.g, 'Bear');
    const v = say(u.g, 'Bear');
    expect([counters(t.g, t.id), counters(u.g, u.id), counters(v.g, v.id)]).toEqual([0, 1, 0]);
    // Not the same one twice.
    refused(() => mine(s, option(() => 'Bear')));
    const w = say(mine(s, says('Giant')), 'Bear');
    expect(counters(w.g, w.id)).toBe(0);
  });

  it('Storage Matrix', () => {
    const g = game(['Storage Matrix', BEAR, card('Rock', 'Artifact', '{0}')]);
    const matrix = field(g, 'Storage Matrix', 'bob');
    const [bear, rock, land] = [field(g, 'Bear'), field(g, 'Rock'), lands(g, 'alice', 1)[0]!];
    const go = (what: string, off = false) => {
      const h = structuredClone(g);
      [bear, rock, land].forEach((x) => { h.objects[x]!.tapped = true; });
      const his = later(h, says(what));
      if (off) his.objects[matrix]!.tapped = true;
      const s = until(off ? structuredClone(his) : his, 'alice', 'main1', says(what));
      return [bear, rock, land].map((x) => !!s.objects[x]!.tapped);
    };
    expect(go('Creature')).toEqual([false, true, true]);
    expect(go('Artifact')).toEqual([true, false, true]);
    expect(go('Land')).toEqual([true, true, false]);
    expect(go('Land', true)).toEqual([false, false, false]);
  });

  it("The Dragon-Kami Reborn // Dragon-Kami's Egg", () => {
    const g = game(["The Dragon-Kami Reborn // Dragon-Kami's Egg", BEAR, NINE, card('Wyrm', 'Creature — Dragon', '{8}', '', { power: '8', toughness: '8' })]);
    const [bear, nine, wyrm] = onTop(g, 'alice', 'Bear', 'Nine', 'Wyrm');
    const s = say(g, "The Dragon-Kami Reborn // Dragon-Kami's Egg", {}, these(wyrm!));
    expect([life(s.g, 'alice'), zone(s.g, wyrm!), JSON.stringify(viewFor(s.g, 'bob')).includes('Wyrm'), counters(s.g, wyrm!, 'hatching')]).toEqual([[22], 'exile', false, 1]);
    expect(deck(s.g).slice(-2).sort()).toEqual([bear, nine].sort());
    const t = mine(mine(s.g, first), first);
    expect([t.objects[s.id]!.face, zone(t, s.id), life(t, 'alice')]).toEqual([1, 'battlefield', [24]]);
    drain(t);
    const u = dies(t, s.id, { ...yes, ...these(wyrm!) });
    expect([zone(u, wyrm!), owner(u, wyrm!)]).toEqual(['battlefield', ['alice']]);
  });

  it('Avatar Aang // Aang, Master of Elements', () => {
    const AIR = free('Air', 'Instant', 'Airbend target creature.');
    const EARTH = free('Earth', 'Instant', 'Earthbend 2.');
    const WATER = card('Water', 'Artifact', '{0}', 'Waterbend {2}: You gain 1 life.');
    const g = game(['Avatar Aang // Aang, Master of Elements', AIR, EARTH, WATER, BEAR, card('Big', 'Sorcery', '{3}{W}{G}', 'You gain 9 life.')]);
    const [aang, bear, land, water] = [field(g, 'Avatar Aang // Aang, Master of Elements'), field(g, 'Bear', 'bob'), lands(g, 'alice', 1)[0]!, field(g, 'Water')];
    const n = hand(g);
    let s = say(g, 'Air', aim(bear)).g;
    expect([zone(s, bear), hand(s) - n]).toEqual(['exile', 1]);
    s = say(s, 'Earth', aim(land)).g;
    s = say(s, 'Earth', aim(land)).g;
    expect([hand(s) - n, s.objects[aang]!.face]).toEqual([3, 0]);
    s = useIts(s, water);
    expect(hand(s) - n).toBe(4);
    const t = until(attacking(s, [aang]), 'alice', 'main2');
    expect([hand(t) - n, t.objects[aang]!.face, size(t, aang)]).toEqual([5, 1, [6, 6]]);
    // Its other side: every color off, and what is left over off the rest.
    drain(t);
    expect(life(say_(structuredClone(t), 'Big').g, 'alice')[0]! - life(t, 'alice')[0]!).toBe(9);
    // Each upkeep, back again, with four of everything.
    const u = until(t, 'bob', 'main1', { ...yes, ...calm });
    expect([u.objects[aang]!.face, counters(u, aang), life(u, 'alice')[0]! - life(t, 'alice')[0]!, life(t, 'bob')[0]! - life(u, 'bob')[0]!]).toEqual([0, 4, 4, 4]);
    // The next turn it starts over.
    const v = say(seconds(u, 'alice'), 'Air', aim(aang), {}).g;
    expect(v.objects[aang]!.zone).toBe('exile');
  });

  it('Cryptic Spires', () => {
    const at0 = start({ extra: [CARD['Cryptic Spires']!], decks: { alice: [...Array.from({ length: 30 }, () => 'Forest'), 'Cryptic Spires', 'Cryptic Spires'], bob: Array.from({ length: 40 }, () => 'Forest') }, mulligan: true });
    expect(at0.pending).toMatchObject({ kind: 'choose_option', player: 'alice' });
    expect((at0.pending as unknown as { options: string[] }).options).toHaveLength(10);
    const say2 = (g: GameState, choice: string) => act(g, { type: 'choose', player: 'alice', answer: { kind: 'choose_option', choice } } as never);
    let g = say2(say2(at0, '{W}{U}'), '{B}{G}');
    while (g.pending?.kind === 'mulligan') g = act(g, { type: 'choose', player: g.pending.player, answer: { kind: 'mulligan', keep: true } } as never);
    g = settle(g, {}, (x) => x.step === 'main1');
    const spires = Object.values(g.objects).filter((o) => g.cards[o.card]!.name === 'Cryptic Spires').map((o) => o.id);
    expect(spires).toHaveLength(2);
    const [one] = spires;
    const from = g.objects[one!]!.zone as 'hand' | 'library';
    g.zones[from].alice!.splice(g.zones[from].alice!.indexOf(one!), 1);
    g.zones.hand.alice!.push(one!);
    g.objects[one!]!.zone = 'hand';
    const s = act(structuredClone(g), { type: 'play_land', player: 'alice', object: one } as never);
    expect(s.objects[one!]!.tapped).toBe(true);
    const t = mine(s);
    const tap_ = legalActions(t, 'alice').filter((a) => a.type === 'activate_mana' && a.object === one);
    const got = tap_.map((a) => act(t, a).players.alice!.pool).map((p) => Object.entries(p).filter(([, n]) => n).map(([c]) => c).join(''));
    expect(got.sort()).toEqual(got.length && got.includes('W') ? ['U', 'W'] : ['B', 'G']);
  });
});
