import { describe, expect, it } from 'vitest';
import type { CardDef } from '@mtg/schema';
import { createGame, defaultCastChoice, legalActions, viewFor, type Action, type GameState, type PlayerSetup } from '../src/index.js';
import { settle } from './cedh.js';
import { act, CARDS, give, toStep } from './helpers.js';
import { CARD, free as gratis, MORE, onTop, tap, tokens, zone, type Kinds } from './printed.js';
import { aim, at, card, counters, dies, has, named, obj, option, refused, say as say_, SLAY } from './saying.js';
import { beast, bob, casts, declare, ending, first, free, later, mine, no, now, SHARE, these, useIts, uses } from './turns.js';
import { calm, field, hand, life, mana, size, until } from './scenes.js';

/** Conspiracies, drafts, ante and cards outside the game: grammar/cobalt.ts. */
const BEAR = beast('Bear', 'Bear', '{1}{G}');
const TITAN = beast('Titan', 'Giant', '{0}', { power: '7', toughness: '7' });
const PLAINS = card('Plains', 'Basic Land — Plains', '', '({T}: Add {W}.)');
const ISLAND = card('Island', 'Basic Land — Island', '', '({T}: Add {U}.)');
const BOLT = free('Bolt', 'Instant', 'Bolt deals 3 damage to any target.');
const GROWTH = free('Growth', 'Instant', 'Target creature gets +3/+3 until end of turn.');
const ZIP = free('Zip', 'Instant', 'You gain 1 life.');
const yes: Kinds = {
  may: { kind: 'may', yes: true },
  pay: { kind: 'pay', pay: true } as never,
  cast_free: ((p: { player: string; object: string }, g: GameState) => ({ kind: 'cast_free', cast: true, ...defaultCastChoice(g, p.player, p.object) })) as never,
};
const no_ = { ...no, pay: { kind: 'pay', pay: false } as never };
const say = (g: GameState, name: string, more: object = {}, replies: Kinds = {}, who = 'alice') => {
  mana(g, who);
  return say_(g, name, { autoTap: true, ...more }, { ...calm, ...replies }, 'hand', who);
};
type Seat = Partial<PlayerSetup>;
interface Table { alice?: Seat; bob?: Seat; carol?: Seat; cards?: (string | CardDef)[]; ante?: true; firstPlayer?: string | null; seed?: string | number }
const ids = ['alice', 'bob', 'carol'] as const;
/** The game as it is made: nobody has chosen anything yet. Every deck is 40 Forests and, in alice's, one of each card named. */
const deal = (t: Table): GameState => {
  const more = [...MORE, PLAINS, ISLAND, SLAY, ...(t.cards ?? []).map((c) => (typeof c === 'string' ? CARD[c]! : c))];
  const all = ids.flatMap((id) => [...(t[id]?.conspiracies ?? []), ...(t[id]?.outside ?? []), ...Object.values(t[id]?.drafted ?? {}).flat()]).filter((n) => CARD[n]).map((n) => CARD[n]!);
  const cards = { ...CARDS, ...Object.fromEntries([...all, ...more].map((c) => [c.name, c])) };
  const deck = [...Array.from({ length: 40 }, () => 'Forest'), ...more.filter((c) => !c.faces[0]!.types.includes('Conspiracy')).map((c) => c.name)];
  const seats = ids.filter((id) => id !== 'carol' || t.carol);
  return createGame({
    players: seats.map((id) => ({ id, name: id, deck, ...t[id] })),
    cards,
    seed: t.seed ?? 42,
    ...(t.firstPlayer === null ? {} : { firstPlayer: t.firstPlayer ?? 'alice' }),
    ...(t.ante ? { ante: true } : {}),
  }).state;
};
const choose = (g: GameState, choice: string) => act(g, { type: 'choose', player: g.pending!.player, answer: { kind: 'choose_option', choice } } as Action);
/** What is asked before the first hands are drawn, and the hands kept: on to alice's first main phase. */
const begin = (g: GameState, ...said: string[]): GameState => {
  let s = said.reduce(choose, g);
  while (s.pending?.kind === 'mulligan') s = act(s, { type: 'choose', player: s.pending.player, answer: { kind: 'mulligan', keep: true } } as Action);
  return s;
};
const open = (t: Table, ...said: string[]) => toStep(begin(deal(t), ...said), 'main1', 'alice');
const scheme = (g: GameState, name: string, who = 'alice') => g.zones.command.find((x) => g.objects[x]!.owner === who && g.objects[x]!.card === name)!;
const faceUp = (g: GameState, who = 'alice') => legalActions(g, who).filter((a) => a.type === 'turn_face_up');
/** With the conspiracy named, this name chosen for it, and it face up. */
const plot = (name: string, chosen: string[], cards: (string | CardDef)[] = []) => {
  const g = open({ alice: { conspiracies: [name] }, cards }, ...chosen);
  return act(g, faceUp(g)[0]!);
};

describe('hidden agenda (CR 702.106)', () => {
  it('a name chosen in secret before anybody draws; face down till its owner turns it up, with priority', () => {
    const g = deal({ alice: { conspiracies: ["Brago's Favor"] }, cards: [BEAR] });
    expect([hand(g), g.pending!.kind, g.pending!.player]).toEqual([0, 'choose_option', 'alice']);
    const s = toStep(begin(g, 'Bear'), 'main1', 'alice');
    const id = scheme(s, "Brago's Favor");
    expect(s.objects[id]).toMatchObject({ zone: 'command', chosen: { cardName: 'Bear', secret: true } });
    const his = viewFor(s, 'bob').objects[id]!;
    expect([his.card, his.chosen]).toEqual(['down:||', { secret: true }]);
    expect(viewFor(s, 'alice').objects[id]).toMatchObject({ card: "Brago's Favor", chosen: { cardName: 'Bear' } });
    expect([faceUp(s).length, faceUp(s, 'bob').length]).toEqual([1, 0]);
    const bear = give(s, 'alice', 'Bear', 'hand');
    s.players.alice!.pool = { ...s.players.alice!.pool, G: 1 };
    expect(casts(s, bear)).toHaveLength(0);
    const t = act(s, faceUp(s)[0]!);
    expect([t.stack.length, t.priority, casts(t, bear).length]).toEqual([0, 'alice', 1]);
    expect(viewFor(t, 'bob').objects[id]).toMatchObject({ card: "Brago's Favor", chosen: { cardName: 'Bear' } });
    expect(faceUp(t)).toHaveLength(0);
  });
  it('on another player’s turn too, and it isn’t a permanent', () => {
    const g = later(open({ alice: { conspiracies: ['Immediate Action'] }, cards: [BEAR] }, 'Bear'));
    const bear = give(g, 'alice', 'Bear', 'battlefield', { sick: true });
    const s = act(act(g, { type: 'pass', player: 'bob' } as Action), { ...faceUp(act(g, { type: 'pass', player: 'bob' } as Action))[0]! });
    expect(has(s, bear, 'haste')).toBe(true);
    expect(s.zones.battlefield).not.toContain(scheme(s, 'Immediate Action'));
  });
  it('double agenda: two different names', () => {
    const g = deal({ alice: { conspiracies: ["Summoner's Bond"] }, cards: [BEAR, TITAN] });
    const s = choose(g, 'Bear');
    expect((s.pending as { options: string[] }).options).not.toContain('Bear');
    let t = toStep(begin(s, 'Titan'), 'main1', 'alice');
    t = act(t, faceUp(t)[0]!);
    const [there] = onTop(t, 'alice', 'Titan');
    const u = say(t, 'Bear', {}, { ...yes, search: ((p: { candidates: string[] }) => ({ kind: 'search', objects: p.candidates.slice(0, 1) })) as never }).g;
    expect(zone(u, there!)).toBe('hand');
    expect(u.objects[there!]!.card).toBe('Titan');
  });
  it('a conspiracy can’t be in a deck, and no other card in the command zone that way (CR 315.3)', () => {
    expect(() => deal({ alice: { deck: [...Array.from({ length: 20 }, () => 'Forest'), 'Immediate Action'], conspiracies: ['Immediate Action'] } })).toThrow(/can’t be in a deck/);
    expect(() => deal({ alice: { conspiracies: ['Bear'] }, cards: [BEAR] })).toThrow(/isn’t a conspiracy/);
  });
  it('a game begun again asks for the names again (Karn Liberated)', () => {
    const g = open({ alice: { conspiracies: ['Immediate Action'] }, cards: [BEAR, 'Karn Liberated'] }, 'Bear');
    const id = field(g, 'Karn Liberated');
    g.objects[id]!.counters.loyalty = 14;
    const s = settle(act(g, uses(g, id).at(-1)!), calm, (x) => x.pending?.kind === 'choose_option');
    expect([s.pending!.kind, hand(s), s.zones.command.length]).toEqual(['choose_option', 0, 1]);
    expect(hand(choose(s, 'Bear'))).toBe(7);
  });
});

describe('what the chosen name does', () => {
  it('Adriana’s Valor, Hired Heist, Natural Unity: paying for it', () => {
    const g = plot("Adriana's Valor", ['Bear'], [BEAR, TITAN]);
    const [bear, titan] = [field(g, 'Bear'), field(g, 'Titan')];
    give(g, 'alice', 'Plains', 'battlefield');
    const t = settle(declare(g, [bear, titan], yes), yes, (x) => !x.stack.length && !x.pending);
    expect([has(t, bear, 'indestructible'), has(t, titan, 'indestructible')]).toEqual([true, false]);
    const h = plot('Hired Heist', ['Bear'], [BEAR]);
    const one = field(h, 'Bear');
    give(h, 'alice', 'Island', 'battlefield');
    const before = hand(h);
    const u = settle(declare(h, [one], calm), { ...calm, ...yes }, (x) => x.step === 'main2');
    expect(hand(u)).toBe(before + 1);
    const n = plot('Natural Unity', ['Bear'], [BEAR]);
    const two = field(n, 'Bear');
    expect(counters(settle(n, no_, (x) => x.step === 'beginning_of_combat' && !x.stack.length && !x.pending), two)).toBe(0);
    give(n, 'alice', 'Forest', 'battlefield');
    expect(counters(settle(n, { ...calm, ...yes }, (x) => x.step === 'declare_attackers' || x.step === 'main2'), two)).toBe(1);
  });
  it('Assemble the Rank and Vile, Incendiary Dissent, Secrets of Paradise: abilities given', () => {
    const g = plot('Assemble the Rank and Vile', ['Bear'], [BEAR, TITAN]);
    const [bear, titan] = [field(g, 'Bear'), field(g, 'Titan')];
    mana(g);
    const s = dies(dies(g, titan, yes), bear, yes);
    expect(tokens(s, 'alice', 'Zombie').map((x) => s.objects[x]!.tapped)).toEqual([true]);
    const d = plot('Incendiary Dissent', ['Bear'], [BEAR]);
    const two = field(d, 'Bear');
    mana(d);
    expect(size(useIts(d, two), two)).toEqual([3, 2]);
    const p = plot('Secrets of Paradise', ['Bear'], [BEAR]);
    expect(tap(p, 'alice', field(p, 'Bear'), { choice: 'U' }).players.alice!.pool.U).toBe(1);
  });
  it('Double Stroke, Iterative Analysis, Echoing Boon: spells', () => {
    const g = plot('Double Stroke', ['Bolt'], [BOLT, ZIP]);
    expect(life(say(g, 'Bolt', at('bob'), yes).g, 'bob')).toEqual([life(g, 'bob')[0]! - 6]);
    expect(life(say(g, 'Zip', {}, yes).g, 'alice')).toEqual([life(g, 'alice')[0]! + 1]);
    const a = plot('Iterative Analysis', ['Zip'], [ZIP]);
    const before = hand(a);
    expect(hand(say(a, 'Zip', {}, yes).g)).toBe(before + 2 - 1);
    const b = plot('Echoing Boon', ['Bear'], [BEAR, TITAN, GROWTH]);
    const [bear, titan] = [field(b, 'Bear'), field(b, 'Titan')];
    expect(size(say(b, 'Growth', aim(bear), yes).g, bear)).toEqual([8, 8]);
    expect(size(say(b, 'Growth', aim(titan), yes).g, titan)).toEqual([10, 10]);
  });
  it('Muzzio’s Preparations, Secret Summoning: as it enters', () => {
    const g = plot("Muzzio's Preparations", ['Bear'], [BEAR, TITAN]);
    const [s, t] = [say(g, 'Bear'), say(g, 'Titan')];
    expect([counters(s.g, s.id), counters(t.g, t.id)]).toEqual([1, 0]);
    const h = plot('Secret Summoning', ['Bear'], [BEAR, TITAN]);
    const three = onTop(h, 'alice', 'Bear', 'Titan', 'Bear');
    const all: Kinds = { ...yes, search: ((p: { candidates: string[] }) => ({ kind: 'search', objects: p.candidates })) as never };
    const u = say(h, 'Bear', {}, all).g;
    expect(three.map((x) => zone(u, x))).toEqual(['hand', 'library', 'hand']);
  });
  it('Unexpected Potential: mana of any color, for that card alone', () => {
    const g = plot('Unexpected Potential', ['Bear'], [BEAR, beast('Elf', 'Elf', '{G}')]);
    const [bear, elf] = ['Bear', 'Elf'].map((n) => give(g, 'alice', n, 'hand'));
    g.players.alice!.pool = { ...g.players.alice!.pool, R: 2 };
    expect([casts(g, bear!).length, casts(g, elf!).length]).toEqual([1, 0]);
  });
});

describe('face-up conspiracies (CR 315.5)', () => {
  const spend = (g: GameState, name: string, pool: object) => {
    const id = give(g, 'alice', name, 'hand');
    g.players.alice!.pool = { ...g.players.alice!.pool, ...pool };
    return casts(g, id).length;
  };
  it('Advantageous Proclamation: a companion counts five cards fewer', () => {
    const sixty = (n: number, ...conspiracies: string[]) =>
      deal({ alice: { deck: Array.from({ length: n }, () => 'Forest'), companion: 'Yorion, Sky Nomad', outside: ['Yorion, Sky Nomad'], conspiracies }, cards: ['Yorion, Sky Nomad'] });
    expect(() => sixty(75)).toThrow(/companion/);
    expect(sixty(75, 'Advantageous Proclamation').players.alice!.companion).toBe('Yorion, Sky Nomad');
    expect(() => sixty(74, 'Advantageous Proclamation')).toThrow(/companion/);
    expect(sixty(70, 'Advantageous Proclamation', 'Advantageous Proclamation').pending!.kind).toBe('mulligan');
  });
  it('Backup Plan: two hands, one of them kept before mulligans', () => {
    const g = deal({ alice: { conspiracies: ['Backup Plan'] } });
    expect([hand(g), hand(g, 'bob'), g.pending!.kind]).toEqual([14, 7, 'choose_option']);
    const second = g.zones.hand.alice!.slice(7);
    // (What is in them is hers to know.)
    expect([viewFor(g, 'alice').opening!.hands!.length, viewFor(g, 'bob').opening!.hands?.length ?? 0]).toEqual([1, 0]);
    const s = choose(g, 'Hand 2');
    expect([s.zones.hand.alice, s.zones.library.alice!.length, s.pending!.kind]).toEqual([second, g.zones.library.alice!.length + 7, 'mulligan']);
    expect(hand(act(s, { type: 'choose', player: 'alice', answer: { kind: 'mulligan', keep: false } } as Action))).toBe(7);
    const three = deal({ alice: { conspiracies: ['Backup Plan', 'Backup Plan'] } });
    expect([hand(three), (three.pending as { options: string[] }).options]).toEqual([21, ['Hand 1', 'Hand 2', 'Hand 3']]);
  });
  it('Emissary’s Ploy: 1, 2 or 3 before the opening hand', () => {
    const g = deal({ alice: { conspiracies: ["Emissary's Ploy"] }, cards: [BEAR, beast('Elf', 'Elf', '{G}')] });
    expect([hand(g), (g.pending as { options: string[] }).options]).toEqual([0, ['1', '2', '3']]);
    const s = toStep(begin(g, '2'), 'main1', 'alice');
    expect([spend(s, 'Bear', { R: 2 }), spend(s, 'Elf', { R: 2 })]).toEqual([1, 0]);
    expect(viewFor(s, 'bob').objects[scheme(s, "Emissary's Ploy")]!.chosen).toMatchObject({ number: 2 });
  });
  it('Hold the Perimeter: each player’s first upkeep', () => {
    const g = open({ alice: { conspiracies: ['Hold the Perimeter'] }, carol: {} });
    expect(tokens(g, 'alice', 'Soldier').map((x) => [size(g, x), has(g, x, 'defender')])).toEqual([[[1, 2], true]]);
    const s = until(g, 'bob', 'main1');
    expect([tokens(s, 'bob', 'Goblin').length, tokens(s, 'carol', 'Goblin').length]).toEqual([1, 0]);
    const t = until(until(s, 'carol', 'main1'), 'alice', 'main1');
    const u = until(t, 'bob', 'main1');
    expect([tokens(u, 'alice', 'Soldier').length, tokens(u, 'bob', 'Goblin').length, tokens(u, 'carol', 'Goblin').length]).toEqual([1, 1, 1]);
  });
  it('Sentinel Dispatch: the first upkeep of the game, whoever’s it is', () => {
    const g = toStep(begin(deal({ alice: { conspiracies: ['Sentinel Dispatch'] }, firstPlayer: 'bob' })), 'main1', 'bob');
    expect(tokens(g, 'alice', 'Construct')).toHaveLength(1);
    expect(tokens(mine(g), 'alice', 'Construct')).toHaveLength(1);
  });
  it('Power Play: the starting player; one at random of several', () => {
    const first_ = (t: Table) => deal(t).firstPlayer;
    expect(first_({ bob: { conspiracies: ['Power Play'] } })).toBe('bob');
    const both = { alice: { conspiracies: ['Power Play'] }, bob: { conspiracies: ['Power Play'] }, carol: {} };
    expect(new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((seed) => first_({ ...both, firstPlayer: 'carol', seed })))).toEqual(new Set(['alice', 'bob']));
  });
  it('Rule with an Even Hand: in twos, also what has to attack', () => {
    const MAD = beast('Mad', 'Ogre', '{0}', { oracle_text: 'Mad attacks each combat if able.' });
    const g = open({ alice: { conspiracies: ['Rule with an Even Hand'] }, cards: [BEAR, card('Mad', 'Creature — Ogre', '{0}', 'Mad attacks each combat if able.', { power: '3', toughness: '3' })] });
    void MAD;
    const [one, two] = [field(g, 'Bear'), field(g, 'Bear')];
    refused(() => declare(g, [one]));
    const s = settle(declare(g, [one, two]), { trigger_targets: { kind: 'trigger_targets', targets: [[obj(one)]] } as never }, (x) => !x.stack.length && !x.pending);
    expect([size(s, one)[0], size(s, two)[0]]).toEqual([4, 2]);
    const h = open({ alice: { conspiracies: ['Rule with an Even Hand'] }, cards: [BEAR, card('Mad', 'Creature — Ogre', '{0}', 'Mad attacks each combat if able.', { power: '3', toughness: '3' })] });
    const mad = field(h, 'Mad');
    expect(declare(h, []).combat?.attackers ?? {}).toEqual({});
    const bear = field(h, 'Bear');
    refused(() => declare(h, []));
    expect(Object.keys(declare(h, [mad, bear]).combat!.attackers)).toEqual([mad, bear]);
  });
  it('Sovereign’s Realm: five cards, no basic lands, and those from outside the game', () => {
    const rocks = Array.from({ length: 30 }, () => 'Zip');
    const g = open({ alice: { conspiracies: ["Sovereign's Realm"], deck: rocks, outside: ['Forest', 'Bear', 'Island'] }, cards: [ZIP, BEAR] });
    expect(() => deal({ alice: { conspiracies: ["Sovereign's Realm"] } })).toThrow(/can’t have Forest/);
    const id = scheme(g, "Sovereign's Realm");
    expect(hand(g)).toBe(5);
    const at_ = (s: GameState, name: string) => s.zones.outside!.alice!.find((x) => s.objects[x]!.card === name)!;
    expect(casts(g, at_(g, 'Forest'))).toHaveLength(0);
    const s = useIts(g, id, {}, first);
    expect([hand(s), casts(s, at_(s, 'Forest')).length, casts(s, at_(s, 'Island')).length, casts(s, at_(s, 'Bear')).length]).toEqual([hand(g) - 1, 1, 1, 0]);
    const isle = at_(s, 'Island');
    const t = act(s, casts(s, isle)[0]!);
    expect([zone(t, isle), t.zones.outside!.alice!.length, casts(t, at_(t, 'Forest')).length]).toEqual(['battlefield', 2, 0]);
    expect(tap(t, 'alice', isle, { ability: 1, choice: 'R' }).players.alice!.pool.R).toBe(1);
    expect(viewFor(t, 'bob').zones).not.toHaveProperty('outside');
  });
  it('Worldknit: only with every card of the pool in the deck', () => {
    const any = (t: Table) => {
      const g = open(t);
      const land = give(g, 'alice', 'Forest', 'battlefield');
      return legalActions(g, 'alice').filter((a) => a.type === 'activate_mana' && a.object === land).length > 1;
    };
    expect(any({ alice: { conspiracies: ['Worldknit'] } })).toBe(true);
    expect(any({ alice: { conspiracies: ['Worldknit'], outside: ['Bear'] }, cards: [BEAR] })).toBe(false);
  });
  it('Marchesa’s Surprise Party: a mission kept secret, done in the end step, once', () => {
    const SPELLS = "You've cast three or more spells this turn.";
    const g = open({ alice: { conspiracies: ["Marchesa's Surprise Party"] }, cards: [ZIP] }, SPELLS);
    const id = scheme(g, "Marchesa's Surprise Party");
    expect(viewFor(g, 'bob').objects[id]!).toMatchObject({ card: "Marchesa's Surprise Party", chosen: { secret: true } });
    const two = say(say(g, 'Zip').g, 'Zip').g;
    expect(uses(ending(two), id)).toHaveLength(0);
    const three = say(two, 'Zip').g;
    expect(uses(three, id)).toHaveLength(0);
    const end = ending(three);
    expect(uses(end, id)).toHaveLength(1);
    const before = hand(end);
    const s = act(end, uses(end, id)[0]!);
    expect([s.stack.length, s.objects[id]!.faceDown !== undefined, s.priority]).toEqual([1, true, 'alice']);
    expect(hand(settle(s, calm, (x) => !x.stack.length))).toBe(before + 1);
    expect([uses(s, id).length, faceUp(s).length]).toEqual([0, 0]);
  });
});

describe('notes from a draft (CR 905.2b)', () => {
  const noted = (name: string, notes: string[], cards: (string | CardDef)[] = []) => open({ alice: { drafted: { [name]: notes } }, cards: [gratis(name), ...cards] });
  it('the highest number noted, by whoever controls it', () => {
    const g = noted('Lurking Automaton', ['3', '8', '5']);
    const s = say(g, 'Lurking Automaton');
    expect(size(s.g, s.id)).toEqual([8, 8]);
    const his = later(g);
    const t = say(his, 'Lurking Automaton', {}, {}, 'bob');
    expect(zone(t.g, t.id)).toBe('graveyard');
    for (const name of ['Pyretic Hunter', 'Cogwork Grinder']) {
      const u = say(noted(name, ['4']), name);
      expect(size(u.g, u.id)).toEqual([4, 4]);
    }
    const f = noted('Garbage Fire', ['2', '6'], [TITAN]);
    const titan = field(f, 'Titan', 'bob');
    expect(say(f, 'Garbage Fire', aim(titan)).g.objects[titan]!.damage).toBe(6);
  });
  it('Custodi Peacekeeper: that much power', () => {
    const g = noted('Custodi Peacekeeper', ['2'], [BEAR, TITAN]);
    const [it_, bear, titan] = [field(g, 'Custodi Peacekeeper'), field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob')];
    mana(g);
    expect(useIts(g, it_, aim(bear)).objects[bear]!.tapped).toBe(true);
    refused(() => useIts(g, it_, aim(titan)));
  });
  it('Regicide and Paliano, the High City: the colors chosen', () => {
    const g = noted('Regicide', ['W', 'U', 'G'], [BEAR, TITAN]);
    const [bear, titan] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob')];
    expect(zone(say(g, 'Regicide', aim(bear)).g, bear)).toBe('graveyard');
    refused(() => say(g, 'Regicide', aim(titan)));
    const p = noted('Paliano, the High City', ['R', 'B', 'W']);
    const makes = (s: GameState, who: string) => {
      const id = give(s, who, 'Paliano, the High City', 'battlefield');
      return legalActions(s, who).filter((a) => a.type === 'activate_mana' && a.object === id).map((a) => Object.entries(act(s, a).players[who]!.pool).filter(([, n]) => n).map(([c]) => c).join());
    };
    expect(makes(p, 'alice').sort()).toEqual(['B', 'R', 'W']);
    expect(makes(later(p), 'bob')).toEqual(['']);
  });
  it('names and types: Noble Banneret, Paliano Vanguard, Smuggler Captain', () => {
    const g = noted('Noble Banneret', ['Bear'], [BEAR, TITAN]);
    const [it_, titan] = [field(g, 'Noble Banneret'), field(g, 'Titan')];
    expect([size(g, it_), has(g, it_, 'lifelink')]).toEqual([[3, 3], false]);
    const bear = field(g, 'Bear');
    expect([size(g, it_), size(g, bear), size(g, titan), has(g, bear, 'lifelink')]).toEqual([[4, 4], [3, 3], [7, 7], true]);
    const v = noted('Paliano Vanguard', ['Bear', 'Human'], [BEAR, TITAN]);
    const [van, b, t] = [field(v, 'Paliano Vanguard'), field(v, 'Bear'), field(v, 'Titan')];
    expect([size(v, van), size(v, b), size(v, t)]).toEqual([[2, 2], [3, 3], [7, 7]]);
    const c = noted('Smuggler Captain', ['Titan'], [BEAR, TITAN]);
    const [x, y] = onTop(c, 'alice', 'Bear', 'Titan');
    const s = say(c, 'Smuggler Captain', {}, { ...yes, search: ((p: { candidates: string[] }) => ({ kind: 'search', objects: p.candidates.slice(0, 1) })) as never }).g;
    expect([zone(s, x!), zone(s, y!) === 'hand' || s.zones.hand.alice!.some((z) => s.objects[z]!.card === 'Titan')]).toEqual(['library', true]);
  });
  it('Aether Searcher: found in the hand or the library, and cast', () => {
    const g = noted('Aether Searcher', ['Titan'], [TITAN]);
    const held = give(g, 'alice', 'Titan', 'hand');
    const s = say(g, 'Aether Searcher', {}, { ...yes, ...these(held) }).g;
    expect(zone(s, held)).toBe('battlefield');
  });
  it('Cogwork Tracker: it attacks that player, if they can be attacked', () => {
    const g = open({ alice: { drafted: { 'Cogwork Tracker': ['carol'] } }, carol: {}, cards: [gratis('Cogwork Tracker')] });
    const dog = field(g, 'Cogwork Tracker');
    refused(() => declare(g, []));
    refused(() => declare(g, [dog], {}, bob));
    expect(Object.keys(declare(g, [dog], {}, { kind: 'player', player: 'carol' }).combat!.attackers)).toEqual([dog]);
  });
  it('Spire Phantasm: only if the guess was right', () => {
    const drew = (notes: string[]) => {
      const g = noted('Spire Phantasm', notes);
      const n = hand(g);
      return hand(say(g, 'Spire Phantasm').g) - n;
    };
    expect([drew(['yes']), drew([])]).toEqual([1, 0]);
  });
  it('Animus of Predation: what the cards removed had', () => {
    const g = noted('Animus of Predation', ['Serra Angel', 'Deadly Recluse'], ['Serra Angel', 'Deadly Recluse']);
    const it_ = field(g, 'Animus of Predation');
    expect(now(g, it_).keywords.map((k) => k.id).sort()).toEqual(['deathtouch', 'flying', 'reach', 'vigilance']);
  });
  it('Arcane Savant, Caller of the Untamed, Volatile Chimera: cards exiled before the game', () => {
    const g = noted('Arcane Savant', ['Bolt'], [BOLT]);
    expect(g.zones.exile.map((x) => g.objects[x]!.setAside)).toEqual(['Arcane Savant']);
    const s = say(g, 'Arcane Savant', {}, { cast_free: { kind: 'cast_free', cast: true, targets: [[bob]] } as never }).g;
    expect([life(s, 'bob')[0], s.zones.exile.length]).toEqual([life(g, 'bob')[0]! - 3, 1]);
    const c = noted('Caller of the Untamed', ['Bear'], [BEAR]);
    const caller = field(c, 'Caller of the Untamed');
    mana(c);
    expect(tokens(useIts(c, caller, { x: 1 }, first), 'alice', 'Bear')).toHaveLength(0);
    expect(tokens(useIts(c, caller, { x: 2 }, first), 'alice', 'Bear')).toHaveLength(1);
    const v = noted('Volatile Chimera', ['Titan', 'Titan', 'Titan'], [TITAN, BEAR]);
    const chimera = field(v, 'Volatile Chimera');
    mana(v);
    const t = useIts(v, chimera);
    expect([size(t, chimera), uses(t, chimera).length]).toEqual([[7, 7], 1]);
    expect(() => noted('Volatile Chimera', ['Titan', 'Titan'], [TITAN])).toThrow(/can’t exile/);
    expect(() => noted('Arcane Savant', ['Bear'], [BEAR])).toThrow(/can’t be exiled/);
    expect(() => noted('Arcane Savant', ['Bolt', 'Bolt'], [BOLT])).toThrow(/can’t exile/);
  });
  it('without a draft there is nothing noted, and nothing to note for other cards', () => {
    const g = open({ cards: [gratis('Garbage Fire'), BEAR, 'Cogwork Librarian'] });
    const bear = field(g, 'Bear', 'bob');
    expect(say(g, 'Garbage Fire', aim(bear)).g.objects[bear]!.damage).toBe(0);
    expect(() => noted('Cogwork Librarian', ['3'])).toThrow(/Nothing is noted/);
  });
});

describe('playing for ante (CR 407)', () => {
  const ON = { ante: true } as const;
  const staked = (g: GameState, who = 'alice') => (g.zones.ante ?? []).filter((x) => g.objects[x]!.owner === who);
  it('a random card of each deck, before anybody draws; seen by all', () => {
    const g = deal(ON);
    expect([staked(g).length, staked(g, 'bob').length, hand(g), g.zones.library.bob!.length]).toEqual([1, 1, 7, g.zones.library.alice!.length]);
    const view = viewFor(g, 'bob');
    expect((view.zones as unknown as { ante: string[] }).ante.map((x) => view.objects[x]!.card)).toEqual(g.zones.ante!.map((x) => g.objects[x]!.card));
    expect(deal({}).zones.ante ?? []).toEqual([]);
  });
  it('cards for such games only are left out of a deck otherwise (CR 407.3)', () => {
    const has_ = (g: GameState) => Object.values(g.objects).some((o) => o!.card === 'Contract from Below');
    expect([has_(deal({ cards: ['Contract from Below'] })), has_(deal({ ...ON, cards: ['Contract from Below'] }))]).toEqual([false, true]);
  });
  it('Contract from Below, Demonic Attorney, Rebirth', () => {
    const g = open({ ...ON, cards: ['Contract from Below', 'Demonic Attorney', 'Rebirth'] });
    const s = say(g, 'Contract from Below').g;
    expect([hand(s), staked(s).length, staked(s, 'bob').length]).toEqual([7, 2, 1]);
    const t = say(g, 'Demonic Attorney').g;
    expect([staked(t).length, staked(t, 'bob').length]).toEqual([2, 2]);
    g.players.alice!.life = 3;
    g.players.bob!.life = 30;
    const u = say(g, 'Rebirth', {}, { may: (p) => ({ kind: 'may', yes: p.player === 'alice' }) }).g;
    expect([life(u, 'alice', 'bob'), staked(u).length, staked(u, 'bob').length]).toEqual([[20, 30], 2, 1]);
  });
  it('Darkpact: theirs is mine now, and changes places with the top card of my library', () => {
    const g = open({ ...ON, cards: ['Darkpact'] });
    const [his] = staked(g, 'bob');
    const top = g.zones.library.alice![0]!;
    const s = say(g, 'Darkpact', aim(his!)).g;
    expect([s.objects[his!]!.owner, s.zones.library.alice![0], zone(s, top), staked(s, 'bob')]).toEqual(['alice', his, 'ante', []]);
  });
  it('Jeweled Bird: the rest of mine comes back', () => {
    const g = open({ ...ON, cards: ['Jeweled Bird'] });
    const bird = field(g, 'Jeweled Bird');
    const [was] = staked(g);
    const n = hand(g);
    const s = useIts(g, bird);
    expect([staked(s), zone(s, was!), hand(s), staked(s, 'bob').length]).toEqual([[bird], 'graveyard', n + 1, 1]);
    const theirs = open({ ...ON, cards: ['Jeweled Bird'] });
    const one = give(theirs, 'bob', 'Jeweled Bird', 'battlefield');
    Object.assign(theirs.objects[one]!, { controller: 'alice', baseController: 'alice' });
    const t = useIts(theirs, one);
    expect([zone(t, one), hand(t)]).toEqual(['battlefield', hand(theirs)]);
  });
  it('Amulet of Quoz: a card, or a coin for the game', () => {
    const g = until(open({ ...ON, cards: ['Amulet of Quoz'] }), 'bob', 'end');
    const amulet = field(g, 'Amulet of Quoz');
    const s = settle(g, calm, (x) => x.active === 'alice' && x.step === 'upkeep');
    const play = (reply: Kinds) => settle(act(s, { ...uses(s, amulet)[0]!, ...at('bob') } as Action), reply, (x) => !x.stack.length || x.over);
    const paid = play(yes);
    expect([staked(paid, 'bob').length, paid.over]).toEqual([2, false]);
    const coin = play(no_);
    expect([coin.over, coin.players.alice!.lost !== coin.players.bob!.lost]).toEqual([true, true]);
    expect(uses(until(s, 'alice', 'main1'), amulet)).toHaveLength(0);
  });
  it('Bronze Tablet: ten life, or each card is the other’s', () => {
    const g = open({ ...ON, cards: ['Bronze Tablet', TITAN] });
    const [tablet, titan] = [field(g, 'Bronze Tablet'), field(g, 'Titan', 'bob')];
    mana(g);
    g.objects[tablet]!.tapped = false;
    const s = useIts(g, tablet, aim(titan), no_);
    expect([tablet, titan].map((x) => [zone(s, x), s.objects[x]!.owner])).toEqual([['exile', 'bob'], ['exile', 'alice']]);
    const t = useIts(g, tablet, aim(titan), yes);
    expect([life(t, 'bob')[0], zone(t, tablet), t.objects[tablet]!.owner, zone(t, titan), t.objects[titan]!.owner]).toEqual([life(g, 'bob')[0]! - 10, 'graveyard', 'alice', 'exile', 'bob']);
  });
  it('Tempest Efreet and Timmerian Fiends: owners changed for good', () => {
    const g = open({ ...ON, cards: ['Tempest Efreet', 'Timmerian Fiends', card('Rock', 'Artifact', '{0}', '')] });
    const efreet = field(g, 'Tempest Efreet');
    const his = [...g.zones.hand.bob!];
    const s = useIts(g, efreet, at('bob'), no_);
    const got = his.find((x) => s.objects[x]!.owner === 'alice')!;
    expect([s.zones.hand.alice!.includes(got), hand(s, 'bob'), zone(s, efreet), s.objects[efreet]!.owner, s.zones.graveyard.bob!.includes(efreet)]).toEqual([true, his.length - 1, 'graveyard', 'bob', true]);
    const t = useIts(g, efreet, at('bob'), yes);
    expect([life(t, 'bob')[0], t.objects[efreet]!.owner]).toEqual([life(g, 'bob')[0]! - 10, 'alice']);
    const [fiends, rock] = [field(g, 'Timmerian Fiends'), field(g, 'Rock', 'bob')];
    mana(g);
    const u = useIts(g, fiends, aim(rock), no_);
    expect([u.zones.graveyard.alice!.includes(rock), u.zones.graveyard.bob!.includes(fiends)]).toEqual([true, true]);
    const v = useIts(g, fiends, aim(rock), yes);
    expect([zone(v, rock), staked(v, 'bob').length]).toEqual(['battlefield', 2]);
  });
  it('the ante stays when its owner leaves the game, and is the winner’s in the end (CR 407.2, 800.4n)', () => {
    const g = open({ ...ON, carol: {} });
    const s = act(g, { type: 'concede', player: 'bob' } as Action);
    expect(staked(s, 'bob')).toHaveLength(1);
    const t = act(s, { type: 'concede', player: 'carol' } as Action);
    expect([t.winner, staked(t).length]).toEqual(['alice', 3]);
  });
});

describe('from outside the game (CR 400.11)', () => {
  const side = (s: GameState, name: string) => (s.zones.outside?.alice ?? []).find((x) => s.objects[x]!.card === name)!;
  it('Wish: one card, played this turn', () => {
    const g = open({ alice: { outside: ['Titan', 'Zip', 'Island'] }, cards: [gratis('Wish'), TITAN, ZIP] });
    expect(casts(g, side(g, 'Titan'))).toHaveLength(0);
    const s = say(g, 'Wish').g;
    expect(['Titan', 'Zip', 'Island'].map((n) => casts(s, side(s, n)).length)).toEqual([1, 1, 1]);
    const titan = side(s, 'Titan');
    // (What there is to choose from is its player's to know.)
    expect([viewFor(s, 'alice').mayPlay?.length, viewFor(s, 'bob').mayPlay?.length ?? 0, JSON.stringify(viewFor(s, 'bob')).includes(titan)]).toEqual([3, 0, false]);
    const t = settle(act(s, casts(s, titan)[0]!), calm, (x) => !x.stack.length);
    expect([zone(t, titan), casts(t, side(t, 'Zip')).length]).toEqual(['battlefield', 0]);
    expect(casts(mine(s), side(mine(s), 'Titan'))).toHaveLength(0);
  });
  it('Spawnsire of Ulamog: any number of Eldrazi', () => {
    const ZOT = beast('Zot', 'Eldrazi', '{10}', { power: '9', toughness: '9' });
    const g = open({ alice: { outside: ['Zot', 'Zot', 'Titan'] }, cards: ['Spawnsire of Ulamog', ZOT, TITAN] });
    const sire = field(g, 'Spawnsire of Ulamog');
    mana(g);
    const s = settle(act(g, uses(g, sire).at(-1)!), { ...calm, ...yes, choose_objects: ((p: { candidates: string[]; max: number }) => ({ kind: 'choose_objects', objects: p.candidates.slice(0, p.max) })) as never }, (x) => !x.stack.length);
    expect(s.zones.battlefield.filter((x) => s.objects[x]!.card === 'Zot')).toHaveLength(2);
    expect(side(s, 'Titan')).toBeTruthy();
  });
  it('The Holodeck: one permanent card in each of my turns, from there or the graveyard', () => {
    const g = open({ alice: { outside: ['Titan', 'Zip', 'Island'] }, cards: ['The Holodeck', TITAN, ZIP, BEAR] });
    field(g, 'The Holodeck');
    const bear = give(g, 'alice', 'Bear', 'graveyard');
    mana(g);
    expect([casts(g, side(g, 'Titan')).length, casts(g, side(g, 'Zip')).length, casts(g, side(g, 'Island')).length, casts(g, bear).length]).toEqual([1, 0, 1, 1]);
    const isle = side(g, 'Island');
    const s = act(g, casts(g, isle)[0]!);
    mana(s);
    expect([zone(s, isle), casts(s, side(s, 'Titan')).length, casts(s, bear).length]).toEqual(['battlefield', 0, 0]);
  });
  it('Turtles Forever: four of them, two for an opponent to choose', () => {
    const four = ['Ann', 'Ben', 'Cy', 'Dee'].map((n) => card(n, 'Legendary Creature — Turtle', '{1}', '', { power: '1', toughness: '1' }));
    const g = open({ alice: { outside: ['Ann', 'Ben'] }, cards: [gratis('Turtles Forever'), ...four] });
    const found: string[] = [];
    const replies: Kinds = {
      ...SHARE,
      search: ((p: { candidates: string[] }, x: GameState) => {
        const names = new Map(p.candidates.map((id) => [x.objects[id]!.card, id]));
        found.push(...four.map((c) => names.get(c.name)!));
        return { kind: 'search', objects: found };
      }) as never,
      ...these(),
      choose_objects: ((p: { player: string; candidates: string[] }) => ({ kind: 'choose_objects', objects: p.candidates.slice(0, p.player === 'bob' ? 2 : 0) })) as never,
    };
    const s = say(g, 'Turtles Forever', {}, replies).g;
    const zones_ = found.map((x) => zone(s, x));
    expect([zones_.filter((z) => z === 'hand').length, zones_.filter((z) => z === 'library').length]).toEqual([2, 2]);
  });
  it('Extrapolate the Impossible: two shown, one of them mine', () => {
    const g = open({ alice: { outside: ['Titan', 'Zip', 'Island'] }, cards: [gratis('Extrapolate the Impossible'), TITAN, ZIP] });
    const two = [side(g, 'Titan'), side(g, 'Zip')];
    const replies: Kinds = { ...yes, choose_objects: ((p: { player: string; candidates: string[] }) => ({ kind: 'choose_objects', objects: p.player === 'bob' ? [two[1]!] : two })) as never };
    const s = say(g, 'Extrapolate the Impossible', {}, replies).g;
    expect(two.map((x) => zone(s, x))).toEqual(['outside', 'hand']);
  });
});

describe('found by random games', () => {
  it('a search of the library and the graveyard takes a card of each description from either', () => {
    const g = open({ cards: [gratis('Journey for the Elixir')] });
    const land = give(g, 'alice', 'Forest', 'graveyard');
    const s = say(g, 'Journey for the Elixir', {}, { search: { kind: 'search', objects: [land] } as never }).g;
    expect(zone(s, land)).toBe('hand');
  });
  it('a land on the back of a card, played from the graveyard', () => {
    const g = open({ cards: ['Kazandu Mammoth // Kazandu Valley', free('Well', 'Enchantment', 'You may play lands from your graveyard.')] });
    field(g, 'Well');
    const both = give(g, 'alice', 'Kazandu Mammoth // Kazandu Valley', 'graveyard');
    const [play] = casts(g, both);
    expect(play).toMatchObject({ type: 'play_land', face: 1 });
    expect(zone(act(g, play!), both)).toBe('battlefield');
  });
  it('tapping permanents for a cost leaves the lands that pay for the spell', () => {
    const g = open({ cards: ['Guardian of the Great Door'] });
    for (const n of ['Plains', 'Plains', 'Forest', 'Forest', 'Forest', 'Forest']) give(g, 'alice', n, 'battlefield');
    expect(casts(g, give(g, 'alice', 'Guardian of the Great Door', 'hand'))).toHaveLength(1);
  });
});
