import { describe, expect, it } from 'vitest';
import { actionFor, chars, legalActions, viewFor, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give, start } from './helpers.js';
import { CARD, lands, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at as at_, card, chapter, counters, dies, firsts, game, has, obj, option, owner, refused, say as say_, zones } from './saying.js';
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

/** What players choose in secret, vote for, part into piles or leave to a coin: grammar/granite.ts. */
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

describe('votes in secret', () => {
  it('Mob Verdict: 2 damage for each vote, and a card for each of yours', () => {
    const g = three(['Mob Verdict', BEAR, TITAN, ZIP]);
    const [bear, titan] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob')];
    const mine_ = field(g, 'Bear');
    onTop(g, 'alice', 'Zip', 'Zip');
    let asked: string[] = [];
    const n = hand(g);
    const s = say(g, 'Mob Verdict', {}, { choose_option: ((p: Asked) => { if (p.player === 'bob') asked = p.options; return { kind: 'choose_option', choice: p.player === 'bob' ? 'Alice' : 'Bob' }; }) as never }).g;
    expect(asked.map((x) => x.toLowerCase()).sort()).toEqual(['alice', 'carol']);
    expect([life(s, 'alice', 'bob', 'carol'), hand(s) - n]).toEqual([[20, 16, 20], 1]);
    expect([zones(s, bear, mine_), s.objects[titan]!.damage]).toEqual([['graveyard', 'battlefield'], 4]);
  });

  it('what is voted in secret is told to nobody until all have voted', () => {
    const g = three(['Truth or Consequences']);
    mana(g);
    const s = settle(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Truth or Consequences', 'hand') } as never), {}, (x) => x.pending?.kind === 'choose_option');
    const action = { type: 'choose', player: 'alice', answer: { kind: 'choose_option', choice: 'truth' } } as never;
    const t = act(s, action);
    expect(actionFor(action, 'bob', t)).toEqual({ type: 'choose', player: 'alice', hidden: 'choose_option' });
    expect(actionFor(action, 'alice', t)).toEqual(action);
    expect(JSON.stringify(viewFor(t, 'bob').resolving ?? {})).not.toContain('"truth":1');
  });

  it('Elrond: their creatures for fellowship, that never attack them; counters for aid', () => {
    const g = three(['Elrond of the White Council', BEAR, TITAN, HILL]);
    const [bear, his] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'carol')];
    const { g: s, id } = say(g, 'Elrond of the White Council', {}, votes({ alice: 'aid', bob: 'fellowship', carol: 'aid' }, picksBy({ bob: [bear] })));
    expect([owner(s, bear, his), counters(s, id), counters(s, bear)]).toEqual([['alice', 'carol'], 2, 2]);
    const t = mine(s);
    refused(() => attacking(t, [bear], {}, bob));
    expect(attacking(t, [bear], {}, carol).combat!.attackers[bear]).toBeTruthy();
  });

  it("Vault 11: the most votes, ties and all; none at all, a card each", () => {
    const g = three(["Vault 11: Voter's Dilemma", BEAR, TITAN, ZIP]);
    const [a, b] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'carol')];
    const s = chapter(structuredClone(g), "Vault 11: Voter's Dilemma", 2, picksBy({ alice: [a], bob: [b], carol: [] })).g;
    expect(zones(s, a, b)).toEqual(['graveyard', 'graveyard']);
    const t = chapter(structuredClone(g), "Vault 11: Voter's Dilemma", 2, none_).g;
    expect([zones(t, a, b), hand(t, 'bob') - hand(g, 'bob')]).toEqual([['battlefield', 'battlefield'], 1]);
    const u = chapter(g, "Vault 11: Voter's Dilemma", 2, picksBy({ alice: [a], bob: [b], carol: [a] })).g;
    expect(zones(u, a, b)).toEqual(['graveyard', 'battlefield']);
  });

  it('Malik: yours and theirs, both of that player', () => {
    const g = game(['Malik, Grim Manipulator', BEAR, TITAN]);
    const [x, y, z] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob'), field(g, 'Bear', 'bob')];
    field(g, 'Bear');
    const s = say(g, 'Malik, Grim Manipulator', {}, { ...to(bob), ...picksBy({ alice: [y], bob: [x] }) }).g;
    expect([zones(s, x, y, z), tokens(s, 'alice', 'Treasure').length]).toEqual([['graveyard', 'graveyard', 'battlefield'], 2]);
    const t = say(g, 'Malik, Grim Manipulator', {}, { ...to(bob), ...picksBy({ alice: [y], bob: [y] }) }).g;
    expect(zones(t, x, y, z)).toEqual(['battlefield', 'graveyard', 'battlefield']);
  });

  it('Call to the Void: one of your own, and one of someone else', () => {
    const g = game(['Call to the Void', BEAR, TITAN]);
    const [a, b] = [field(g, 'Bear'), field(g, 'Titan')];
    const [c, e] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob')];
    const s = say(g, 'Call to the Void', {}, picksBy({ alice: [a, e], bob: [c, a] })).g;
    expect(zones(s, a, b, c, e)).toEqual(['graveyard', 'battlefield', 'graveyard', 'graveyard']);
  });

  it('Sail into the West: cards back, or seven new ones', () => {
    const g = game(['Sail into the West', ZIP, GROW]);
    const zip = yard(g, 'Zip');
    const his = yard(g, 'Grow', 'bob');
    const { g: s, id } = say(g, 'Sail into the West', {}, votes({ alice: 'return', bob: 'return' }, picksBy({ alice: [zip], bob: [his] })));
    expect(zones(s, zip, his, id)).toEqual(['hand', 'hand', 'exile']);
    const t = say(g, 'Sail into the West', {}, votes({ alice: 'return', bob: 'embark' }, { may: ((p: Asked) => ({ kind: 'may', yes: p.player === 'bob' })) as never }));
    expect([zone(t.g, zip), hand(t.g, 'bob'), zone(t.g, t.id)]).toEqual(['graveyard', 7, 'graveyard']);
  });

  it('Model of Unity, Grudge Keeper, Erestor: who voted like you', () => {
    const g = three(['Model of Unity', 'Grudge Keeper', 'Erestor of the Council', 'Sail into the West', ZIP]);
    field(g, 'Grudge Keeper');
    const v = votes({ alice: 'embark', bob: 'embark', carol: 'return' }, NO);
    const s = say(g, 'Sail into the West', {}, v).g;
    expect(life(s, 'alice', 'bob', 'carol')).toEqual([20, 20, 18]);
    const h = three(['Erestor of the Council', 'Sail into the West', ZIP]);
    field(h, 'Erestor of the Council');
    const n = hand(h);
    let looked = 0;
    const t = say(h, 'Sail into the West', {}, { ...v, scry: ((p: { objects: string[] }) => { looked = p.objects.length; return { kind: 'scry', top: p.objects, bottom: [] }; }) as never }).g;
    expect([tokens(t, 'bob', 'Treasure').length, tokens(t, 'carol', 'Treasure').length, tokens(t, 'alice', 'Treasure').length, hand(t) - n, looked]).toEqual([1, 0, 0, 1, 1]);
    const m = three(['Model of Unity', 'Sail into the West', ZIP]);
    field(m, 'Model of Unity');
    const scried: string[] = [];
    say(m, 'Sail into the West', {}, { ...v, may: ((p: Asked) => { if (/[Ss]cry/.test(p.text)) scried.push(p.player); return { kind: 'may', yes: false }; }) as never });
    expect(scried.sort()).toEqual(['alice', 'bob']);
  });
});

describe('secrets', () => {
  it('Stalking Leonin: only you know whom, until you tell', () => {
    const g = three(['Stalking Leonin', BEAR]);
    const { g: s, id } = say(g, 'Stalking Leonin', {}, option((p) => p.options.find((x) => /bob/i.test(x)) ?? p.options[0]!));
    expect(kept(s, id)).toMatchObject({ player: 'bob', secret: true });
    expect(kept(viewFor(s, 'alice') as never, id)).toMatchObject({ player: 'bob' });
    expect(kept(viewFor(s, 'carol') as never, id)?.player).toBeUndefined();
    const bear = field(s, 'Bear', 'bob');
    const t = settle(facing(s), {}, (x) => x.pending?.kind === 'declare_attackers');
    const u = seconds(settle(attacks(t, [[bear, alice]]), calm, (x) => !x.pending && !x.stack.length), 'alice');
    const v = useIts(u, id, aim(bear));
    expect([zone(v, bear), kept(viewFor(v, 'carol') as never, id)?.player, uses(v, id).length]).toEqual(['exile', 'bob', 0]);
    const wrong = say(g, 'Stalking Leonin', {}, option((p) => p.options.find((x) => /carol/i.test(x)) ?? p.options[0]!));
    const his = field(wrong.g, 'Bear', 'bob');
    const w = seconds(settle(attacks(facing(wrong.g), [[his, alice]]), calm, (x) => !x.pending && !x.stack.length), 'alice');
    expect(zone(useIts(w, wrong.id, aim(his)), his)).toBe('battlefield');
  });

  it('Emissary of Grudges: their spell, at someone else', () => {
    const g = game(['Emissary of Grudges', BURN, TITAN]);
    const { g: s, id } = say(g, 'Emissary of Grudges', {}, enters_({ choice: 'bob' }));
    expect(kept(s, id)).toMatchObject({ player: 'bob', secret: true });
    const t = later(s);
    const burn = give(t, 'bob', 'Burn', 'hand');
    const u = seconds(act(t, { type: 'cast', player: 'bob', object: burn, targets: [[alice]] } as never), 'alice');
    const v = settle(act(u, { ...uses(u, id)[0]!, ...aim(burn) } as never), { copy_targets: { kind: 'copy_targets', targets: [[bob]] } as never });
    expect(life(v, 'alice', 'bob')).toEqual([20, 18]);
    const w = seconds(act(t, { type: 'cast', player: 'bob', object: burn, targets: [[bob]] } as never), 'alice');
    const x = settle(act(w, { ...uses(w, id)[0]!, ...aim(burn) } as never), { copy_targets: { kind: 'copy_targets', targets: [[alice]] } as never });
    expect(life(x, 'alice', 'bob')).toEqual([20, 18]);
  });

  it('Guardian Archon: nothing of theirs touches you, or that', () => {
    const g = three(['Guardian Archon', BURN, BEAR]);
    const bear = field(g, 'Bear');
    const { g: s, id } = say(g, 'Guardian Archon', {}, enters_({ choice: 'bob' }));
    const t = useIts(s, id, aim(bear));
    const u = seconds(t, 'bob');
    const his = give(u, 'bob', 'Burn', 'hand');
    refused(() => act(u, { type: 'cast', player: 'bob', object: his, targets: [[alice]] } as never));
    refused(() => act(u, { type: 'cast', player: 'bob', object: his, ...aim(bear) } as never));
    const v = seconds(pass(u), 'carol');
    const hers = give(v, 'carol', 'Burn', 'hand');
    expect(life(settle(act(v, { type: 'cast', player: 'carol', object: hers, targets: [[alice]] } as never)), 'alice')).toEqual([18]);
  });

  it('A Killer Among Us: the one you had in mind', () => {
    const g = game(['A Killer Among Us', BEAR]);
    const { g: s, id } = say(g, 'A Killer Among Us', {}, option((p) => (p.options.includes('Merfolk') ? 'Merfolk' : p.options[0]!)));
    expect(['Human', 'Merfolk', 'Goblin'].map((x) => tokens(s, 'alice', x).length)).toEqual([1, 1, 1]);
    expect(JSON.stringify(viewFor(s, 'bob').objects[id])).not.toContain('"creatureType"');
    const [fish] = tokens(s, 'alice', 'Merfolk');
    const [human] = tokens(s, 'alice', 'Human');
    const t = attacking(mine(s), [fish!, human!]);
    const u = useIts(t, id, aim(fish!));
    expect([counters(u, fish!), has(u, fish!, 'deathtouch'), zone(u, id)]).toEqual([3, true, 'graveyard']);
    expect(counters(useIts(t, id, aim(human!)), human!)).toBe(0);
  });

  it("The Toymaker's Trap: guessed wrong, or right, and never the same number again", () => {
    const g = game(["The Toymaker's Trap", ZIP]);
    const trap = field(g, "The Toymaker's Trap");
    let offered: string[] = [];
    const guess = (mine_: string, his: string): Kinds => ({ choose_option: ((p: Asked) => { if (p.player === 'alice') offered = p.options; return { kind: 'choose_option', choice: p.player === 'alice' ? mine_ : his }; }) as never });
    const s = upkeep(g, guess('3', '5'));
    expect([life(s, 'bob'), zone(s, trap), offered.length]).toEqual([[15], 'battlefield', 5]);
    const t = until(until(s, 'bob', 'main1'), 'alice', 'draw', guess('2', '2'));
    expect([life(t, 'bob'), zone(t, trap), offered]).toEqual([[15], 'graveyard', ['1', '2', '4', '5']]);
  });

  it('Expert-Level Safe: a match opens it', () => {
    const g = game(['Expert-Level Safe', ZIP]);
    const top = onTop(g, 'alice', 'Zip', 'Zip', 'Zip', 'Zip');
    const { g: s, id } = say(g, 'Expert-Level Safe');
    mana(s);
    const t = useIts(s, id, at_('bob'), votes({ alice: '1', bob: '2' }));
    expect(zones(t, ...top)).toEqual(['exile', 'exile', 'exile', 'library']);
    t.objects[id]!.tapped = false;
    const u = useIts(t, id, at_('bob'), votes({ alice: '3', bob: '3' }));
    expect([zones(u, ...top), zone(u, id)]).toEqual([['hand', 'hand', 'hand', 'library'], 'graveyard']);
  });

  it('Itazura: the highest number pays for a spell', () => {
    const g = three(['Itazura, Lingering Wick', NINE, ZIP, HILL]);
    field(g, 'Itazura, Lingering Wick');
    const top = onTop(g, 'alice', 'Nine', 'Hill', 'Zip', 'Zip');
    const s = upkeep(g, { ...votes({ bob: '4', carol: '6' }), ...these(top[0]!, top[1]!), ...yes });
    expect([life(s, 'alice', 'bob', 'carol'), zones(s, ...top.slice(0, 3))]).toEqual([[20, 20, 20 - 6 + 9], ['graveyard', 'hand', 'exile']]);
  });
});

describe('piles', () => {
  it('Make an Example: they part, you choose, they sacrifice', () => {
    const g = three(['Make an Example', BEAR, TITAN]);
    const [a, b] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob')];
    const [c] = [field(g, 'Bear', 'carol')];
    const own = field(g, 'Bear');
    const s = say(g, 'Make an Example', {}, { ...picksBy({ bob: [a], carol: [c] }), ...option((p) => p.options.find((x) => /Titan/.test(x)) ?? p.options.find((x) => /Pile 2/.test(x)) ?? p.options[0]!) }).g;
    expect(zones(s, a, b, c, own)).toEqual(['battlefield', 'graveyard', 'battlefield', 'battlefield']);
  });

  it('Whims of the Fates: one pile in three', () => {
    const g = game(['Whims of the Fates', BEAR]);
    const six = Array.from({ length: 6 }, () => field(g, 'Bear', 'bob'));
    let turn = 0;
    const s = say(g, 'Whims of the Fates', {}, { choose_objects: ((p: Asked) => ({ kind: 'choose_objects', objects: p.candidates.slice(0, turn++ ? 1 : 2) })) as never }).g;
    expect([4, 5, 3]).toContain(six.filter((x) => zone(s, x) === 'battlefield').length);
    expect(turn).toBe(2);
  });

  it('Fight or Flight: only the pile they choose attacks', () => {
    const g = game(['Fight or Flight', BEAR, TITAN]);
    field(g, 'Fight or Flight');
    const [a, b] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob')];
    const t = settle(until(g, 'bob', 'main1'), { ...picksBy({ alice: [a] }), ...option((p) => p.options[0]!) }, (x) => x.pending?.kind === 'declare_attackers');
    refused(() => attacks(t, [[b, alice]]));
    expect(attacks(t, [[a, alice]]).combat!.attackers[a]).toBeTruthy();
  });

  it('Stand or Fall: only the pile they choose blocks', () => {
    const g = game(['Stand or Fall', BEAR, TITAN]);
    field(g, 'Stand or Fall');
    const own = field(g, 'Bear');
    const [a, b] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob')];
    const replies = { ...picksBy({ alice: [a] }), ...option((p) => p.options[0]!) };
    refused(() => block(g, [own], [[b, own]], replies));
    expect(zone(until(block(g, [own], [[a, own]], replies), 'alice', 'main2'), own)).toBe('graveyard');
  });

  it('Bend or Break: one pile goes, the other is tapped', () => {
    const g = game(['Bend or Break', BEAR]);
    const [a, b, c] = lands(g, 'alice', 3);
    const [x] = lands(g, 'bob', 1);
    const s = say(g, 'Bend or Break', {}, { ...picksBy({ alice: [a!], bob: [x!] }), ...option((p) => (p.options.some((o) => /Forest, Forest/.test(o)) ? p.options[1]! : p.options[1]!)) }).g;
    expect([zones(s, a!, b!, c!, x!), s.objects[a!]!.tapped, s.objects[x!]!.tapped]).toEqual([['battlefield', 'graveyard', 'graveyard', 'battlefield'], true, true]);
  });

  it('Raging River: left, right, or over it', () => {
    const g = game(['Raging River', BEAR, TITAN, beast('Bird', 'Bird', '{0}', { oracle_text: 'Flying' })]);
    field(g, 'Raging River');
    const own = field(g, 'Titan');
    const [l, r, bird] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Bird', 'bob')];
    const replies = (side: string): Kinds => ({ ...picksBy({ bob: [l] }), ...option((p) => (p.options.includes(side) ? side : p.options[0]!)) });
    refused(() => block(g, [own], [[r, own]], replies('Left')));
    expect(zone(until(block(g, [own], [[l, own]], replies('Left')), 'alice', 'main2'), l)).toBe('graveyard');
    expect(zone(until(block(g, [own], [[bird, own]], replies('Left')), 'alice', 'main2'), bird)).toBe('graveyard');
    refused(() => block(g, [own], [[l, own]], replies('Right')));
    expect(zone(until(block(g, [own], [[r, own]], replies('Right')), 'alice', 'main2'), r)).toBe('graveyard');
  });
});

describe('coins', () => {
  const again = (n: number): Kinds => { let left = n; return option((p) => (p.options.includes('Stop') ? (left-- > 0 ? 'Flip again' : 'Stop') : p.options[0]!)); };

  it('Fiery Gambit: stop in time', () => {
    const g = game(['Fiery Gambit', TITAN, ZIP]);
    const titan = field(g, 'Titan', 'bob');
    const [wood] = lands(g, 'alice', 1);
    const go = (n: number) => (x: GameState) => { x.objects[wood!]!.tapped = true; return say(x, 'Fiery Gambit', aim(titan), again(n)).g; };
    const one = rolled(g, go(0), (s) => s.objects[titan]!.damage === 3);
    expect([life(one, 'bob'), one.objects[wood!]!.tapped]).toEqual([[20], true]);
    const two = rolled(g, go(1), (s) => life(s, 'bob')[0] === 14);
    expect([two.objects[titan]!.damage, hand(two) - hand(g)]).toEqual([3, 0]);
    const three_ = rolled(g, go(2), (s) => hand(s) - hand(g) === 9);
    expect([life(three_, 'bob'), three_.objects[wood!]!.tapped]).toEqual([[14], false]);
    const none1 = rolled(g, go(9), (s) => s.objects[titan]!.damage === 0);
    expect(life(none1, 'bob')).toEqual([20]);
  });

  it('Game of Chaos: double or nothing', () => {
    const g = game(['Game of Chaos']);
    let left = 1;
    const go = (x: GameState) => { left = 1; return say(x, 'Game of Chaos', at_('bob'), { may: (() => ({ kind: 'may', yes: left-- > 0 })) as never }).g; };
    expect(life(rolled(g, go, (s) => life(s, 'alice')[0] === 23), 'bob')).toEqual([17]);
    expect(life(rolled(g, go, (s) => life(s, 'alice')[0] === 19), 'bob')).toEqual([21]);
    expect(life(rolled(g, go, (s) => life(s, 'alice')[0] === 17), 'bob')).toEqual([23]);
  });

  it('Mana Clash: until both come up heads', () => {
    const g = game(['Mana Clash']);
    const go = (x: GameState) => say(x, 'Mana Clash', at_('bob')).g;
    const s = rolled(g, go, (x) => life(x, 'alice')[0] === 18 && life(x, 'bob')[0] === 19);
    expect(s.stack.length).toBe(0);
    expect(life(rolled(g, go, (x) => life(x, 'alice')[0] === 20), 'alice')).toEqual([20]);
  });

  it("Mogg Assassin: yours or theirs", () => {
    const g = three(['Mogg Assassin', BEAR, TITAN]);
    const mogg = field(g, 'Mogg Assassin');
    const [bear, own] = [field(g, 'Bear', 'carol'), field(g, 'Titan')];
    let asked = '';
    const go = (x: GameState) => useIts(x, mogg, { targets: [[obj(bear)], [carol]] }, { trigger_targets: ((p: { player: string }) => { asked = p.player; return { kind: 'trigger_targets', targets: [[obj(own)]] }; }) as never });
    expect(zone(rolled(g, go, (s) => zone(s, bear) === 'graveyard'), own)).toBe('battlefield');
    expect(zone(rolled(g, go, (s) => zone(s, own) === 'graveyard'), bear)).toBe('battlefield');
    expect(asked).toBe('carol');
  });

  it('Risky Move: whoever gets it risks a creature', () => {
    const g = game(['Risky Move', BEAR]);
    const move_ = field(g, 'Risky Move');
    const his = field(g, 'Bear', 'bob');
    const go = (x: GameState) => later(x, every);
    const lost_ = rolled(g, go, (s) => s.objects[his]!.controller === 'alice');
    expect(owner(lost_, move_)).toEqual(['bob']);
    expect(owner(rolled(g, go, (s) => s.objects[his]!.controller === 'bob'), move_)).toEqual(['bob']);
  });

  it('Goblin Assassin: tails, a creature', () => {
    const g = game(['Goblin Assassin', BEAR]);
    const bear = field(g, 'Bear', 'bob');
    const own = field(g, 'Bear');
    const give_: Kinds = { sacrifice: ((p: { candidates: string[] }) => ({ kind: 'sacrifice', objects: [own, bear].filter((x) => p.candidates.includes(x)).slice(0, 1) })) as never };
    const go = (x: GameState) => say(x, 'Goblin Assassin', {}, give_).g;
    expect(zones(rolled(g, go, (s) => zone(s, bear) === 'graveyard' && zone(s, own) === 'battlefield'), own)).toEqual(['battlefield']);
    expect(zones(rolled(g, go, (s) => zone(s, bear) === 'graveyard' && zone(s, own) === 'graveyard'), own)).toEqual(['graveyard']);
    expect(zones(rolled(g, go, (s) => zone(s, bear) === 'battlefield' && zone(s, own) === 'battlefield'), own)).toEqual(['battlefield']);
  });

  it('Desperate Gambit: double or nothing from that source, once', () => {
    const g = game(['Desperate Gambit', BEAR]);
    const bear = field(g, 'Bear');
    const mine_: Kinds = { choose_objects: { kind: 'choose_objects', objects: [bear] } as never };
    const go = (x: GameState) => { const s = say(x, 'Desperate Gambit', {}, mine_).g; return at2(s, [bear]); };
    expect(life(rolled(g, go, (s) => life(s, 'bob')[0] === 16), 'bob')).toEqual([16]);
    expect(life(rolled(g, go, (s) => life(s, 'bob')[0] === 20), 'bob')).toEqual([20]);
  });

  it('The Celestial Toymaker: two piles, one face down', () => {
    const g = three(['The Celestial Toymaker', TITAN]);
    const toy = field(g, 'The Celestial Toymaker');
    const top = deck(g).slice(0, 3);
    let asked: { player?: string; options?: string[] } = {};
    let seen: GameState | null = null;
    const replies = (i: number): Kinds => ({
      choose_objects: { kind: 'choose_objects', objects: [top[0]!] } as never,
      choose_option: ((p: { player: string; options: string[] }, x: GameState) => { asked = p; seen = x; return { kind: 'choose_option', choice: p.options[i]! }; }) as never,
    });
    const down = attacking(g, [toy], replies(0));
    const a = until(down, 'alice', 'main2', replies(0));
    expect(asked.player).toBe('bob');
    expect(asked.options![0]).toContain('(1)');
    // Bob isn't told what is in the pile that is face down.
    expect(JSON.stringify(viewFor(seen!, 'bob' as never).objects[top[0]!] ?? {})).not.toContain(g.objects[top[0]!]!.card);
    expect(zones(a, ...top)).toEqual(['hand', 'exile', 'exile']);
    const b = until(attacking(g, [toy], replies(1)), 'alice', 'main2', replies(1));
    expect(zones(b, ...top)).toEqual(['exile', 'hand', 'hand']);
    const end = ending(b);
    expect([life(end, 'bob'), life(end, 'carol')]).toEqual([[b.players.bob!.life - 2], [18]]);
  });

  it('Chaos Dragon: not those who rolled highest', () => {
    const g = three(['Chaos Dragon']);
    const dragon = field(g, 'Chaos Dragon');
    const open = (x: GameState) => until(x, 'alice', 'declare_attackers', {});
    const who = (x: GameState) => {
      const p = settle(pass(pass(pass(x))), {}, (s) => s.pending?.kind === 'declare_attackers');
      const can = (t: object) => { try { attacks(p, [[dragon, t]], 'alice'); return true; } catch { return false; } };
      return [can(bob), can(carol)].join();
    };
    void open;
    const seen = new Set<string>();
    for (let seed = 1; seed < 40; seed++) {
      const x = structuredClone(g);
      (x as unknown as { rng: number }).rng = seed * 7919;
      seen.add(who(x));
    }
    expect(seen.has('false,true') && seen.has('true,false') && seen.has('true,true')).toBe(true);
  });

  it('Celebr-8000: what two dice give it', () => {
    const g = game(['Celebr-8000']);
    const it_ = field(g, 'Celebr-8000');
    const go = (x: GameState) => until(x, 'alice', 'declare_attackers');
    const face = (x: GameState) => { const c = chars(x, x.objects[it_]!); return `${c.power}/${c.toughness} ${[...c.keywords].map((k) => (typeof k === 'string' ? k : k.id)).sort().join(' ')}`; };
    const [p, t] = [chars(g, g.objects[it_]!).power!, chars(g, g.objects[it_]!).toughness!];
    const found = new Set<string>();
    for (let seed = 1; seed < 200; seed++) {
      const x = structuredClone(g);
      (x as unknown as { rng: number }).rng = seed * 7919;
      found.add(face(go(x)));
    }
    expect(found).toContain(`${p + 1}/${t + 1} flying`);
    expect(found).toContain(`${p + 2}/${t + 2} double_strike`);
    expect(found).toContain(`${p}/${t} double_strike indestructible`);
    expect(found).toContain(`${p}/${t} lifelink menace`);
    expect(found).toContain(`${p}/${t} flying vigilance`);
  });

  it('Journey to the Lost City: by the roll', () => {
    const g = game(['Journey to the Lost City', BEAR, TITAN, ZIP, HILL]);
    const way = field(g, 'Journey to the Lost City');
    const cards = [onTop(g, 'alice', 'Zip')[0]!, onTop(g, 'alice', 'Bear')[0]!, onTop(g, 'alice', 'Titan')[0]!, onTop(g, 'alice', 'Hill')[0]!];
    const hill = cards[3]!;
    const land: Kinds = { choose_objects: { kind: 'choose_objects', objects: [hill] } as never };
    const go = (x: GameState) => upkeep(x, land);
    const low = rolled(g, go, (s) => zone(s, hill) === 'battlefield' && zone(s, way) === 'battlefield');
    expect(zones(low, ...cards)).toEqual(['exile', 'exile', 'exile', 'battlefield']);
    const mid = rolled(g, go, (s) => tokens(s, 'alice', 'Wolf').length === 1);
    expect(chars(mid, mid.objects[tokens(mid, 'alice', 'Wolf')[0]!]!).power).toBe(4);
    const all_ = rolled(g, go, (s) => zone(s, way) === 'graveyard');
    expect(zones(all_, ...cards)).toEqual(['exile', 'battlefield', 'battlefield', 'battlefield']);
  });

  it('Priority Boarding: a cheap card on top', () => {
    const g = game(['Priority Boarding', BEAR, card('Sixer', 'Creature — Giant', '{G}{G}{G}{G}{G}{G}', '', { power: '6', toughness: '6' }), free('Die', 'Instant', 'Roll a six-sided die.')]);
    field(g, 'Priority Boarding');
    const big = onTop(g, 'alice', 'Sixer')[0]!;
    const none = say(g, 'Die', {}, yes).g;
    expect([zone(none, big), none.stack.length]).toEqual(['library', 0]);
    const h = structuredClone(g);
    const bear = onTop(h, 'alice', 'Bear')[0]!;
    const a = say(h, 'Die', {}, yes).g;
    expect(zone(a, bear)).toBe('exile');
    expect(legalActions(a, 'alice').some((x) => (x as { object?: string }).object === bear)).toBe(true);
    const under = deck(a)[0]!;
    const twice = say(a, 'Die', {}, yes).g;
    expect(zone(twice, under)).toBe('library');
    expect(legalActions(mine(a), 'alice').some((x) => (x as { object?: string }).object === bear)).toBe(false);
  });

  it('Xenosquirrels, Night Shift: one more or one less', () => {
    const DIE = free('Die', 'Instant', 'Roll a six-sided die. You gain life equal to the result.');
    const g = game(['Xenosquirrels', 'Night Shift of the Living Dead', DIE, 'Vexing Puzzlebox']);
    const plain = life(say(g, 'Die').g, 'alice')[0]! - 20;
    const h = structuredClone(g);
    const [box, xeno] = [field(h, 'Vexing Puzzlebox'), field(h, 'Xenosquirrels')];
    h.objects[xeno]!.counters['+1/+1'] = 2;
    const ups = option((p) => p.options[1]!);
    const a = say(h, 'Die', {}, ups).g;
    expect(life(a, 'alice')).toEqual([20 + plain + 1]);
    expect([counters(a, xeno, '+1/+1'), counters(a, box, 'charge')]).toEqual([1, plain + 1]);
    expect(life(say(h, 'Die', {}, option((p) => p.options[0]!)).g, 'alice')).toEqual([20 + plain]);
    const n = structuredClone(g);
    const shift = field(n, 'Night Shift of the Living Dead');
    const down = option((p) => p.options[2]!);
    const b = say(n, 'Die', {}, down).g;
    expect(life(b, 'alice')).toEqual([20 - 1 + plain - 1]);
    // Only once each turn.
    let asked = 0;
    say(b, 'Die', {}, option((p) => { asked++; return p.options[0]!; }));
    expect([asked, zone(b, shift)]).toEqual([0, 'battlefield']);
  });

  it('Invasion of Arcavios: from outside the game too', () => {
    const g = game(['Invasion of Arcavios // Invocation of the Founders', ZIP, GROW]);
    const zip = yard(g, 'Zip');
    const s = say(g, 'Invasion of Arcavios // Invocation of the Founders', {}, find(zip)).g;
    expect(zone(s, zip)).toBe('hand');
    const h = game(['Invasion of Arcavios // Invocation of the Founders', ZIP, GROW]);
    h.players.alice!.outside = [h.objects[give(h, 'alice', 'Grow', 'library')]!.card] as never;
    const before = hand(h);
    const t = say(h, 'Invasion of Arcavios // Invocation of the Founders', {}, { ...find(), choose_option: ((p: { options: string[] }) => ({ kind: 'choose_option', choice: p.options.find((x) => /Grow/.test(x)) ?? p.options[0]! })) as never }).g;
    expect(hand(t)).toBe(before + 1);
  });

  it("Whtz, the Bibliophile: a library's worth of cards", () => {
    const g = game(['Whtz, the Bibliophile']);
    const whtz = field(g, 'Whtz, the Bibliophile');
    drain(g);
    expect(uses(g, whtz)).toEqual([]);
    (g.players.alice as unknown as { deckSize: number }).deckSize = 200;
    const s = activate(g, whtz, /draw a card/);
    expect([life(s, 'alice'), hand(s) - hand(g)]).toEqual([[21], 1]);
  });

  it("Chancellor of the Annex: each opponent's first spell of the game", () => {
    const open = (n: number) => {
      let g = start({ extra: [CARD['Chancellor of the Annex']!, ZIP, card('Plains', 'Basic Land — Plains', '', '')], mulligan: true, players: 3 } as never);
      const it_ = give(g, 'alice', 'Chancellor of the Annex', 'hand');
      while (g.pending?.kind === 'mulligan') g = act(g, { type: 'choose', player: g.pending.player, answer: { kind: 'mulligan', keep: true } });
      while (g.pending?.kind === 'opening_battlefield') g = act(g, { type: 'choose', player: g.pending.player, answer: { kind: 'opening_battlefield', objects: n && g.pending.player === 'alice' ? [it_] : [] } });
      return { g: until(g, 'alice', 'main1'), it_ };
    };
    const { g, it_ } = open(1);
    expect(zone(g, it_)).toBe('hand');
    // Its owner's own spells aren't touched.
    const own = say(g, 'Zip');
    expect(life(own.g, 'alice')).toEqual([21]);
    const one = say(own.g, 'Zip', {}, NO, 'hand', 'alice').g;
    const his = (x: GameState, who: string, replies: Kinds = {}) => {
      const s = seconds(x, who);
      return settle(act(s, { type: 'cast', player: who, object: give(s, who, 'Zip', 'hand') } as never), { ...no_, ...replies });
    };
    const lost_ = his(one, 'bob');
    expect(life(lost_, 'bob')).toEqual([20]);
    expect(life(his(lost_, 'bob'), 'bob')).toEqual([21]);
    expect(life(his(lost_, 'carol'), 'carol')).toEqual([20]);
    lands(lost_, 'carol', 1);
    expect(life(his(lost_, 'carol', { pay: { kind: 'pay', pay: true } as never }), 'carol')).toEqual([21]);
    expect(life(his(open(0).g, 'bob'), 'bob')).toEqual([21]);
  });
});
