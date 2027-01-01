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

/** The most played cards that were still by hand, fourth round: grammar/marble.ts. */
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

const SMASHER = free('Smasher', 'Instant', 'Destroy target permanent.');
const AWAY = free('Away', 'Instant', 'Exile target creature.');
const ELF = card('Two', 'Creature — Elf', '{2}', '', { power: '1', toughness: '1' });
/** Its loyalty, as it enters. */
const walkerWith = (g: GameState, name: string, n: number, who = 'alice') => { const id = field(g, name, who); plus(g, id, n, 'loyalty'); return id; };

describe('marble: protection, phasing and time', () => {
  it("Teferi's Reproach: until that player's next turn", () => {
    const g = three(["Teferi's Reproach", BURN, BEAR, HILL]);
    const [bear, hill, other] = [field(g, 'Bear', 'bob'), field(g, 'Hill', 'bob'), field(g, 'Bear', 'carol')];
    const s = say(g, "Teferi's Reproach", at_('bob')).g;
    expect([s.objects[bear]!.phasedOut, s.objects[hill]!.phasedOut, s.objects[other]!.phasedOut].map(Boolean)).toEqual([true, false, false]);
    refused(() => say(s, 'Burn', at_('bob')));
    expect(life(say(s, 'Burn', at_('carol')).g, 'carol')).toEqual([18]);
    const b = until(s, 'bob', 'main1');
    expect(b.objects[bear]!.phasedOut ?? null).toBeNull();
    expect(life(say(b, 'Burn', at_('bob'), {}, 'hand', 'bob').g, 'bob')).toEqual([18]);
  });

  it("The Phasing of Zhalfir: out for as long as it is yours", () => {
    const g = game(['The Phasing of Zhalfir', TITAN, SMASHER]);
    const titan = field(g, 'Titan', 'bob');
    const { g: s, id } = say(g, 'The Phasing of Zhalfir', {}, { ...enters_({ choice: '1' }), ...onto(titan) });
    expect(Boolean(s.objects[titan]!.phasedOut)).toBe(true);
    const b = until(s, 'bob', 'main1');
    expect(Boolean(b.objects[titan]!.phasedOut)).toBe(true);
    // Once it's gone, it phases in as its player's next untap step begins, and not before.
    const gone = say(b, 'Smasher', aim(id), {}, 'hand', 'bob').g;
    expect([zone(gone, id), Boolean(gone.objects[titan]!.phasedOut)]).toEqual(['graveyard', true]);
    const next = until(until(gone, 'alice', 'main1'), 'bob', 'main1');
    expect(Boolean(next.objects[titan]!.phasedOut)).toBe(false);
  });

  it('The Wedding of River Song: suspended by each', () => {
    const g = game(['The Wedding of River Song', ELF, HILL]);
    ['alice', 'bob'].forEach((p) => emptied(g, p));
    const [a, b] = [give(g, 'alice', 'Two', 'hand'), give(g, 'bob', 'Two', 'hand')];
    const s = say(g, 'The Wedding of River Song', at_('bob'), picksBy({ alice: [a], bob: [b] })).g;
    expect([zone(s, a), counters(s, a, 'time'), hand(s), zone(s, b), counters(s, b, 'time'), hand(s, 'bob')]).toEqual(['exile', 3, 2, 'exile', 2, 2]);
    // (Hers has one more: "Time travel.")
    const t = mine(mine(s, yes), yes);
    expect([zones(t, a, b), counters(t, a, 'time')]).toEqual([['exile', 'battlefield'], 1]);
    expect(owner(t, b)).toEqual(['bob']);
  });

  it('Marshland Bloodcaster: life for the next spell', () => {
    const g = game(['Marshland Bloodcaster', NINE, ELF]);
    const id = field(g, 'Marshland Bloodcaster');
    mana(g);
    const [nine, two] = [give(g, 'alice', 'Nine', 'hand'), give(g, 'alice', 'Two', 'hand')];
    const s = useIts(g, id);
    drain(s);
    const [way] = casts(s, nine);
    const t = settle(act(s, way!));
    expect(life(t, 'alice')).toEqual([20 - 9 + 9]);
    // Only the next one.
    expect(casts(t, two)).toEqual([]);
  });

  it('Hellish Rebuke: only the player who cast it', () => {
    const g = three(['Hellish Rebuke', BEAR, TITAN]);
    const [bear, titan, mine_] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob'), field(g, 'Bear')];
    const b = facing(g);
    const cast_ = attacks(b, [[bear, alice], [titan, carol]]);
    mana(cast_);
    const s = say(cast_.priority === 'alice' ? cast_ : seconds(cast_, 'alice'), 'Hellish Rebuke').g;
    const t = settle(s, calm, (x) => x.step === 'main2');
    expect([zone(t, bear), zone(t, titan), zone(t, mine_), ...life(t, 'alice', 'bob', 'carol')]).toEqual(['graveyard', 'battlefield', 'battlefield', 18, 18, 13]);
  });
});

describe('marble: cards from elsewhere', () => {
  it('Durnan of the Yawning Portal: it has undaunted', () => {
    const g = three(['Durnan of the Yawning Portal', card('Five', 'Creature — Giant', '{5}', '', { power: '5', toughness: '5' }), ZIP]);
    const id = field(g, 'Durnan of the Yawning Portal');
    const [five, zip] = onTop(g, 'alice', 'Five', 'Zip');
    const s = until(attacking(g, [id], these(five!)), 'alice', 'main2');
    expect(zones(s, five!, zip!)).toEqual(['exile', 'library']);
    drain(s);
    s.players.alice!.pool.C = 2;
    expect(casts(s, five!)).toEqual([]);
    s.players.alice!.pool.C = 3;
    expect(zone(settle(act(s, casts(s, five!)[0]!)), five!)).toBe('battlefield');
    // For as long as it remains exiled.
    const later_ = mine(s);
    mana(later_);
    expect(casts(later_, five!).length).toBe(1);
  });

  it('Share the Spoils: one for each player, each turn', () => {
    const g = three(['Share the Spoils', HILL, ELF, ZIP, card('Red', 'Creature — Elf', '{R}', '', { power: '1', toughness: '1' })]);
    const [a, , ] = [onTop(g, 'alice', 'Hill', 'Two')[0]!];
    const b = onTop(g, 'bob', 'Red', 'Zip', 'Hill')[0]!;
    const c = onTop(g, 'carol', 'Two')[0]!;
    const { g: s } = say(g, 'Share the Spoils');
    expect(zones(s, a, b, c)).toEqual(['exile', 'exile', 'exile']);
    expect([casts(s, a).length, casts(seconds(s), b, 'bob').length]).toEqual([1, 0]);
    const t = settle(act(s, casts(s, a)[0]!));
    // The next of hers is exiled too, but she has played one.
    const two = t.zones.exile.filter((x) => t.objects[x]!.owner === 'alice');
    expect([zone(t, a), two.length, casts(t, two[0]!).length]).toEqual(['battlefield', 1, 0]);
    const m = until(t, 'bob', 'main1');
    drain(m, 'bob');
    m.players.bob!.pool.U = 1;
    const u = settle(act(m, casts(m, b, 'bob')[0]!));
    expect([...owner(u, b), u.zones.exile.filter((x) => u.objects[x]!.owner === 'bob').length]).toEqual(['bob', 1]);
    const v = until(u, 'carol', 'main1');
    mana(v, 'carol');
    expect(casts(v, two[0]!, 'carol').length).toBe(1);
  });

  it("Ian Malcolm, Chaotician: not one's own", () => {
    const g = three(['Ian Malcolm, Chaotician', ZIP, HILL, free('Insight', 'Instant', 'Draw two cards.')]);
    field(g, 'Ian Malcolm, Chaotician');
    onTop(g, 'alice', 'Hill', 'Hill', 'Zip');
    const zip = g.zones.library.alice![2]!;
    const s = say(g, 'Insight').g;
    expect(zone(s, zip)).toBe('exile');
    expect(casts(s, zip)).toEqual([]);
    const b = until(s, 'bob', 'main1');
    expect([casts(b, zip, 'bob').length, casts(seconds(b, 'carol'), zip, 'carol').length]).toEqual([1, 0]);
    expect(life(settle(act(b, casts(b, zip, 'bob')[0]!)), 'bob')).toEqual([21]);
  });

  it('Eye of Duskmantle: what was surveilled', () => {
    const g = game(['Eye of Duskmantle', ELF, HILL, free('Watch', 'Instant', 'Surveil 2.'), free('Grind', 'Instant', 'Mill two cards.')]);
    field(g, 'Eye of Duskmantle');
    const [two, hill, milled] = onTop(g, 'alice', 'Two', 'Hill', 'Two');
    const all_: Kinds = { surveil: ((p: { objects: string[] }) => ({ kind: 'surveil', top: [], graveyard: p.objects })) as never };
    const s = say(say(g, 'Watch', {}, all_).g, 'Grind').g;
    drain(s);
    expect([zones(s, two!, hill!, milled!), casts(s, two!).length, casts(s, hill!).length, casts(s, milled!).length]).toEqual([['graveyard', 'graveyard', 'graveyard'], 1, 1, 0]);
    const t = settle(act(settle(act(s, casts(s, two!)[0]!)), casts(s, hill!)[0]!));
    expect([zones(t, two!, hill!), life(t, 'alice')]).toEqual([['battlefield', 'battlefield'], [18]]);
    expect(casts(mine(s), two!)).toEqual([]);
  });

  it('Quintorius, Loremaster: to the bottom', () => {
    const g = game(['Quintorius, Loremaster', NINE, beast('Ghost', 'Spirit')]);
    const id = field(g, 'Quintorius, Loremaster');
    field(g, 'Ghost');
    const nine = yard(g, 'Nine');
    const e = until(g, 'alice', 'end', onto(nine));
    const s = settle(e, onto(nine));
    expect([zone(s, nine), tokens(s, 'alice', 'Spirit Token').length]).toEqual(['exile', 1]);
    const m = mine(s);
    mana(m);
    const t = useIts(m, id, { ...aim(nine) });
    drain(t);
    const u = settle(act(t, casts(t, nine)[0]!));
    expect([zone(u, nine), deck(u).at(-1), life(u, 'alice')]).toEqual(['library', nine, [29]]);
  });

  it("Mavinda, Students' Advocate: {8} more, unless", () => {
    const g = game(["Mavinda, Students' Advocate", GROW, BEAR]);
    const id = field(g, "Mavinda, Students' Advocate");
    const [bear, his] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    const grow = yard(g, 'Grow');
    const s = useIts(g, id, aim(grow));
    drain(s);
    expect(casts(s, grow).length).toBe(1);
    const go = (x: GameState, at__: string) => settle(act(x, { type: 'cast', player: 'alice', object: grow, ...aim(at__), autoTap: true } as never));
    refused(() => go(s, his));
    const t = go(s, bear);
    expect([counters(t, bear), zone(t, grow)]).toEqual([1, 'exile']);
    s.players.alice!.pool.C = 8;
    expect(counters(go(s, his), his)).toBe(1);
  });

  it('Cosima, God of the Voyage: a voyage, and back', () => {
    const g = game(['Cosima, God of the Voyage // The Omenkeel', HILL, AWAY]);
    const id = field(g, 'Cosima, God of the Voyage // The Omenkeel');
    const s = mine(g, yes);
    expect(zone(s, id)).toBe('exile');
    const land = (x: GameState, r: Kinds) => { const h = give(x, 'alice', 'Hill', 'hand'); return settle(act(x, { type: 'play_land', player: 'alice', object: h } as never), r); };
    const one = land(s, yes);
    const two = land(mine(one), yes);
    expect(counters(two, id, 'voyage')).toBe(2);
    const m = mine(two);
    const n = hand(m);
    const back = land(m, NO);
    expect([zone(back, id), counters(back, id), hand(back) - n]).toEqual(['battlefield', 2, 2]);
    // Exiled by something else, it doesn't say that.
    const other = structuredClone(g);
    const gone = say(other, 'Away', aim(id)).g;
    expect([zone(gone, id), counters(land(gone, yes), id, 'voyage')]).toEqual(['exile', 0]);
  });

  it('The Omenkeel: lands from among them', () => {
    const g = game(['Cosima, God of the Voyage // The Omenkeel', HILL, TITAN, ZIP]);
    const { g: s, id } = say(g, 'Cosima, God of the Voyage // The Omenkeel', { face: 1 });
    const titan = field(s, 'Titan');
    const n = mine(s);
    const [hill, zip] = onTop(n, 'bob', 'Hill', 'Zip');
    const t = until(attacking(crew(n, id, titan), [id]), 'alice', 'main2');
    expect([zones(t, hill!, zip!), casts(t, hill!).length, casts(t, zip!).length]).toEqual([['exile', 'exile'], 1, 0]);
    expect(casts(mine(t), hill!).length).toBe(1);
  });
});

describe('marble: turns and combat', () => {
  it('Kytheon, Hero of Akros: it attacks Gideon', () => {
    const g = game(['Kytheon, Hero of Akros // Gideon, Battle-Forged', BEAR]);
    const id = field(g, 'Kytheon, Hero of Akros // Gideon, Battle-Forged');
    const l = [id, field(g, 'Bear'), field(g, 'Bear')];
    const bear = field(g, 'Bear', 'bob');
    const s = until(attacking(g, l), 'alice', 'main2');
    expect([now(s, id).types, counters(s, id, 'loyalty')]).toEqual([['Planeswalker'], 3]);
    const t = activate(s, id, /during its controller's next turn/, aim(bear));
    const f = facing(t);
    refused(() => attacks(f, []));
    refused(() => attacks(f, [[bear, alice]]));
    const u = settle(attacks(f, [[bear, { kind: 'planeswalker', object: id }]]), calm, (x) => x.step === 'main2');
    expect(counters(u, id, 'loyalty')).toBe(3);
    expect(attacks(facing(mine(u)), []).pending?.kind).not.toBe('declare_attackers');
  });

  it("Illusionist's Gambit: again, and not at you", () => {
    const g = three(["Illusionist's Gambit", BEAR]);
    const l = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    const f = attacks(facing(g), l.map((x) => [x, alice] as [string, object]));
    const d = settle(f, { declare_blockers: { kind: 'declare_blockers', blocks: [] } }, (x) => x.step === 'declare_blockers' && !x.pending && x.priority === 'alice');
    mana(d);
    const s = say(d, "Illusionist's Gambit").g;
    expect([Object.keys(s.combat?.attackers ?? {}).length, ...l.map((x) => s.objects[x]!.tapped)]).toEqual([0, false, false]);
    const again_ = settle(s, {}, (x) => x.pending?.kind === 'declare_attackers');
    refused(() => attacks(again_, []));
    refused(() => attacks(again_, l.map((x) => [x, alice] as [string, object])));
    const t = settle(attacks(again_, l.map((x) => [x, carol] as [string, object])), calm, (x) => x.step === 'main2');
    expect(life(t, 'alice', 'carol')).toEqual([20, 16]);
  });

  it('Noble Heritage: safe from those who took it', () => {
    const g = three(['Noble Heritage', BEAR, BURN]);
    const lead = field(g, 'Bear');
    g.objects[lead]!.commander = true;
    field(g, 'Noble Heritage');
    const [b, c] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'carol')];
    const t = mine(g, picksBy({ alice: [lead], bob: [b], carol: [] }));
    expect([counters(t, lead), counters(t, b), counters(t, c)]).toEqual([2, 2, 0]);
    refused(() => say(seconds(t), 'Burn', at_('alice'), {}, 'hand', 'bob'));
    expect(life(say(seconds(t, 'carol'), 'Burn', at_('alice'), {}, 'hand', 'carol').g, 'alice')).toEqual([18]);
  });

  it('Flickerform: with its Auras', () => {
    const g = game(['Flickerform', BEAR, card('Coat', 'Enchantment — Aura', '{0}', 'Enchant creature\nEnchanted creature gets +1/+1.')]);
    const bear = field(g, 'Bear');
    const [form, coat] = [wear(g, 'Flickerform', bear), wear(g, 'Coat', bear)];
    plus(g, bear, 3);
    mana(g);
    const s = useIts(g, form);
    expect(zones(s, bear, form, coat)).toEqual(['exile', 'exile', 'exile']);
    const t = settle(until(s, 'alice', 'end'));
    expect([zones(t, bear, form, coat), t.objects[form]!.attachedTo?.id, t.objects[coat]!.attachedTo?.id, size(t, bear)]).toEqual([['battlefield', 'battlefield', 'battlefield'], bear, bear, [3, 3]]);
  });

  it('Symbiote Spider-Man: a new host', () => {
    const g = game(['Symbiote Spider-Man', BEAR, ZIP, HILL]);
    const id = yard(g, 'Symbiote Spider-Man');
    const bear = field(g, 'Bear');
    mana(g);
    const s = useIts(g, id, aim(bear));
    expect([zone(s, id), counters(s, bear)]).toEqual(['exile', 1]);
    const l = onTop(s, 'alice', 'Zip', 'Hill', 'Hill');
    const t = until(attacking(s, [bear], these(l[1]!)), 'alice', 'main2', these(l[1]!));
    expect(zones(t, ...l)).toEqual(['graveyard', 'hand', 'graveyard']);
  });
});

describe('marble: copies and mana', () => {
  it('Leori, Sparktouched Hunter: abilities of that type', () => {
    const JACE = card('Jace One', 'Legendary Planeswalker — Jace', '{0}', '+1: You gain 1 life.', { loyalty: '4' });
    const NISSA = card('Nissa One', 'Legendary Planeswalker — Nissa', '{0}', '+1: You gain 1 life.', { loyalty: '4' });
    const g = game(['Leori, Sparktouched Hunter', JACE, NISSA]);
    const id = field(g, 'Leori, Sparktouched Hunter');
    const [jace, nissa] = [walkerWith(g, 'Jace One', 4), walkerWith(g, 'Nissa One', 4)];
    const s = at2(g, [id], pick(/Jace/));
    expect(life(useIts(s, jace), 'alice')).toEqual([22]);
    expect(life(useIts(s, nissa), 'alice')).toEqual([21]);
    const next = mine(s);
    expect(life(useIts(next, jace), 'alice')).toEqual([21]);
  });

  it('Pit Automaton: the next exhaust ability', () => {
    const g = game(['Pit Automaton', card('Bike', 'Artifact', '{0}', 'Exhaust — {0}: You gain 3 life. (Activate each exhaust ability only once.)')]);
    const id = field(g, 'Pit Automaton');
    const [a, b] = [field(g, 'Bike'), field(g, 'Bike')];
    mana(g);
    const s = activate(g, id, /When you next activate/);
    const t = useIts(s, a);
    expect(life(t, 'alice')).toEqual([26]);
    expect(life(useIts(t, b), 'alice')).toEqual([29]);
  });

  it('Sunken Palace: a spell or an ability', () => {
    const g = game(['Sunken Palace', card('One', 'Sorcery', '{U}', 'You gain 5 life.'), card('Well', 'Artifact', '{0}', '{U}: You gain 2 life.')]);
    const id = field(g, 'Sunken Palace');
    const l = Array.from({ length: 7 }, () => yard(g, 'One'));
    const [one, well] = [give(g, 'alice', 'One', 'hand'), field(g, 'Well')];
    const go = (x: GameState) => {
      drain(x);
      Object.assign(x.players.alice!.pool, { C: 1, U: 1 });
      return settle(act(x, { type: 'activate_mana', player: 'alice', object: id, ability: 1, costs: { exile: l } } as never));
    };
    const s = go(structuredClone(g));
    expect([zones(s, ...l).every((z) => z === 'exile'), spent(s) + (s.players.alice!.restricted ?? []).length]).toEqual([true, 1]);
    expect(life(settle(act(s, casts(s, one)[0]!)), 'alice')).toEqual([30]);
    expect(life(useIts(s, well), 'alice')).toEqual([24]);
  });

  it('Herigast, Erupting Nullkite: emerge at its mana cost', () => {
    const g = game(['Herigast, Erupting Nullkite', TITAN, card('Six', 'Creature — Giant', '{4}{R}{R}', '', { power: '6', toughness: '6' }), ELF]);
    const h = structuredClone(g);
    field(g, 'Herigast, Erupting Nullkite');
    const two = field(g, 'Two');
    const six = give(g, 'alice', 'Six', 'hand');
    drain(g);
    Object.assign(g.players.alice!.pool, { R: 2, C: 2 });
    const [way] = casts(g, six);
    expect((way as { alt?: string }).alt).toBe('emerge');
    const s = settle(act(g, { ...way!, costs: { sacrifice: [two] } } as never));
    expect([zone(s, six), zone(s, two), spent(s)]).toEqual(['battlefield', 'graveyard', 0]);
    // As it's cast: with no cards in hand too.
    emptied(h, 'alice');
    mana(h);
    expect(hand(say(h, 'Herigast, Erupting Nullkite', {}, yes).g)).toBe(3);
  });

  it('Esix, Fractal Bloom: copies instead', () => {
    const g = game(['Esix, Fractal Bloom', TITAN, BEAR, free('Swarm', 'Instant', 'Create two 1/1 green Elf Warrior creature tokens.')]);
    field(g, 'Esix, Fractal Bloom');
    [field(g, 'Titan', 'bob'), field(g, 'Bear')].forEach(() => 0);
    const asked: string[] = [];
    const want = (re: RegExp): Kinds => option((p) => { asked.push(p.options.join('|')); return p.options.find((o) => re.test(o)) ?? p.options[0]!; });
    const s = say(g, 'Swarm', {}, want(/Titan/)).g;
    expect([asked.length, tokens(s, 'alice', 'Titan').length]).toEqual([1, 2]);
    const again_ = say(s, 'Swarm', {}, want(/Titan/)).g;
    expect([asked.length, tokens(again_, 'alice', 'Titan').length, tokens(again_, 'alice', 'Elf Warrior Token').length]).toEqual([1, 2, 2]);
    expect(tokens(say(g, 'Swarm', {}, want(/as they are/)).g, 'alice', 'Elf Warrior Token').length).toBe(2);
    // Only on your own turns.
    expect(tokens(say(seconds(later(g), 'alice'), 'Swarm', {}, want(/Titan/), 'hand', 'alice').g, 'alice', 'Elf Warrior Token').length).toBe(2);
  });

  it('River Song: from the bottom', () => {
    const g = game(['River Song', ZIP, HILL, free('Peek', 'Instant', 'Scry 1.'), free('Fetch', 'Instant', 'Search your library for a basic land card, reveal it, put it into your hand, then shuffle.')]);
    const id = field(g, 'River Song');
    const low = deck(g).at(-1)!;
    const [top] = onTop(g, 'alice', 'Zip');
    const s = mine(g);
    expect(zones(s, low, top!)).toEqual(['hand', 'library']);
    const one = say(seconds(s), 'Peek', {}, { scry: ((p: { objects: string[] }) => ({ kind: 'scry', top: p.objects, bottom: [] })) as never }, 'hand', 'bob').g;
    expect([counters(one, id), life(one, 'bob')]).toEqual([1, [17]]);
    const two = say(seconds(one), 'Fetch', {}, find(), 'hand', 'bob').g;
    expect([counters(two, id), life(two, 'bob')]).toEqual([2, [13]]);
  });

  it('Chaotic Transformation: something like it', () => {
    const g = game(['Chaotic Transformation', TITAN, BEAR, HILL, ZIP, card('Rock', 'Artifact', '{0}')]);
    const [rock, titan] = [field(g, 'Rock', 'bob'), field(g, 'Titan')];
    const [zip, bear, rock2] = onTop(g, 'bob', 'Zip', 'Bear', 'Rock');
    const [zip2, bear2] = onTop(g, 'alice', 'Zip', 'Bear');
    const id = give(g, 'alice', 'Chaotic Transformation', 'hand');
    mana(g);
    const s = settle(act(g, { type: 'cast', player: 'alice', object: id, targets: [[obj(rock)], [obj(titan)], [], [], []] } as never));
    expect([zones(s, rock, titan), zones(s, zip!, bear!, rock2!, zip2!, bear2!), owner(s, rock2!, bear2!)]).toEqual([
      ['exile', 'exile'],
      ['library', 'library', 'battlefield', 'library', 'battlefield'],
      ['bob', 'alice'],
    ]);
  });
});

describe('marble: epic', () => {
  it('Endless Swarm: a copy each upkeep, and no more spells', () => {
    const g = game(['Endless Swarm', ZIP]);
    const zip = give(g, 'alice', 'Zip', 'hand');
    const s = say(g, 'Endless Swarm').g;
    const n = tokens(s, 'alice', 'Snake Token').length;
    expect([n, casts(s, zip).length]).toEqual([hand(s), 0]);
    const t = upkeep(s);
    const more = tokens(t, 'alice', 'Snake Token').length - n;
    // (Before the card drawn in this turn.)
    expect(more).toBe(hand(t) - 1);
    const u = upkeep(until(t, 'alice', 'main1'));
    expect(tokens(u, 'alice', 'Snake Token').length).toBeGreaterThan(n + more);
    expect(casts(until(u, 'alice', 'main1'), zip)).toEqual([]);
  });

  it('Undying Flames: a new target for the copy', () => {
    const g = game(['Undying Flames', NINE, HILL]);
    onTop(g, 'alice', 'Nine');
    const s = say(g, 'Undying Flames', at_('bob')).g;
    expect(life(s, 'bob')).toEqual([11]);
    const b = later(s);
    onTop(b, 'alice', 'Hill', 'Nine');
    const t = until(b, 'alice', 'draw', { copy_targets: { kind: 'copy_targets', targets: [[alice]] } as never });
    expect(life(t, 'alice', 'bob')).toEqual([11, 11]);
  });

  it('Enduring Ideal, Eternal Dominion, Neverending Torment', () => {
    const g = game(['Enduring Ideal', 'Eternal Dominion', 'Neverending Torment', card('Glow', 'Enchantment', '{0}'), TITAN, ZIP]);
    const [glow, titan, zip] = [...onTop(g, 'alice', 'Glow'), ...onTop(g, 'bob', 'Titan', 'Zip')];
    expect(zone(say(g, 'Enduring Ideal', {}, find(glow!)).g, glow!)).toBe('battlefield');
    const d = say(g, 'Eternal Dominion', at_('bob'), find(titan!)).g;
    expect([zone(d, titan!), ...owner(d, titan!)]).toEqual(['battlefield', 'alice']);
    emptied(g, 'alice');
    ['Zip', 'Zip'].forEach((x) => give(g, 'alice', x, 'hand'));
    expect(zones(say(g, 'Neverending Torment', at_('bob'), find(titan!, zip!)).g, titan!, zip!)).toEqual(['exile', 'exile']);
  });
});
