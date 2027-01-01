import { describe, expect, it } from 'vitest';
import type { CardDef } from '@mtg/schema';
import { createGame, legalActions, type Action, type GameState } from '../src/index.js';
import { PLAIN, settle } from './cedh.js';
import { act, CARDS, give, start, toStep } from './helpers.js';
import { CARD, MORE, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, card, counters, dies, has, obj, say, SLAY, SMASH, type P } from './saying.js';
import { attacking, beast, blocking, bob, casts, declare, ending, free, later, now, onto, uses, useIts, yard } from './turns.js';
import { calm, field, hand, life, mana, player, size, until } from './scenes.js';

/** Stickers and tickets, and the cards that use them (CR 123): grammar/stickers.ts, the engine's stickers.rs. */
const alice = player('alice');
const SHEETS = Object.values(CARD).filter((c) => c.faces[0]!.types.includes('Stickers')).map((c) => c.name);
const BEAR = beast('Bear', 'Bear');
const TITAN = beast('Titan', 'Giant', '{0}', { power: '7', toughness: '7' });
const ROLL = free('Fortune', 'Sorcery', 'Roll a six-sided die. You gain life equal to the result.');
const BIN: Kinds = { discard: ((p: P, g: GameState) => ({ kind: 'discard', objects: g.zones.hand[p.player]!.slice(0, p.count) })) as never };
const game = (names: (string | CardDef)[], sheets = SHEETS): GameState =>
  toStep(start({ extra: [...PLAIN, ...MORE, SMASH, SLAY, BEAR, TITAN, ...[...names, ...SHEETS].map((n) => (typeof n === 'string' ? CARD[n]! : n))], stickers: sheets }), 'main1', 'alice');
/** Alice has these stickers, and so many tickets. */
const kit = (g: GameState, tickets: number, ...stickers: string[]) => {
  g.players.alice!.stickers = stickers;
  (g.players.alice!.counters ??= {}).ticket = tickets;
  return g;
};
const ability = (sheet: string, n = 0) => `ability:${sheet}:${n}`;
const sized = (sheet: string, n = 0) => `power_toughness:${sheet}:${n}`;
const art = (n = 0) => `art:Cool Fluffy Loxodon:${n}`;
const tickets = (g: GameState) => g.players.alice!.counters?.ticket ?? 0;
const on = (g: GameState, id: string) => [...(g.objects[id]!.stickers ?? [])];
/** Every sticker question answered with the first one that says this, put on this thing. */
const puts = (says: RegExp, ...where: string[]): Kinds => ({
  ...yes,
  choose_option: ((p: P) => ({ kind: 'choose_option', choice: p.options.find((o) => says.test(o)) ?? 'No sticker' })) as never,
  choose_objects: ((p: P) => ({ kind: 'choose_objects', objects: where.filter((x) => p.candidates.includes(x)).slice(0, p.max || 1) })) as never,
});
/** What a question offered, as it came. */
const asked = (g: GameState, name: string, more: Kinds = {}): { g: GameState; options: string[]; id: string } => {
  const id = give(g, 'alice', name, 'hand');
  const s = settle(act(g, { type: 'cast', player: 'alice', object: id, autoTap: true } as Action), more, (x) => x.pending?.kind === 'choose_option');
  return { g: s, options: (s.pending as unknown as P).options, id };
};
/** Put on it at once, for what it does there. */
const wearing = (g: GameState, id: string, sticker: string) => {
  const many = { ...g.players.alice!.counters, ticket: 20 };
  const had = g.players.alice!.stickers;
  g.players.alice!.stickers = [...new Set([...(had ?? []), sticker])];
  g.players.alice!.counters = many;
  const s = say(mana_(g), 'Command Performance', { modes: [2, 3] }, { ...puts(/./, id), choose_option: ((p: P) => ({ kind: 'choose_option', choice: p.options[0]! })) as never }).g;
  if (!on(s, id).includes(sticker)) throw new Error(`not put there: ${sticker}, but ${on(s, id).join()}`);
  return s;
};
const mana_ = (g: GameState) => (mana(g), g);
const worn = (names: (string | CardDef)[], what: string, sticker: string) => {
  const g = kit(game(['Command Performance', ...names]), 0, sticker);
  const id = field(g, what);
  return { g: wearing(g, id, sticker), id };
};

describe('sticker sheets (CR 123.2)', () => {
  it('three at random of a player’s own; each has names, three art stickers, two abilities, and two sizes', () => {
    const g = game(['Aerialephant'], ['Playable Delusionary Hydra', 'Ancestral Hot Dog Minotaur', 'Weird Angel Flame']);
    const l = [...g.players.alice!.stickers!];
    expect(l.filter((s) => !s.includes(':')).sort()).toEqual(['Ancestral', 'Angel', 'Delusionary', 'Flame', 'Hot Dog', 'Hydra', 'Minotaur', 'Playable', 'Weird']);
    expect(['art', 'ability', 'power_toughness'].map((k) => l.filter((s) => s.startsWith(`${k}:`)).length)).toEqual([9, 6, 6]);
  });
  it('ten usual ones, for a deck that says none; and none for a deck that puts none anywhere', () => {
    const of = (card: string) => createGame({ players: ['alice', 'bob'].map((id) => ({ id, name: id, deck: [...Array.from({ length: 30 }, () => 'Forest'), card] })), cards: { ...CARDS, ...CARD }, format: 'constructed', seed: 4, firstPlayer: 'alice' }).state.players.alice!.stickers;
    expect([of('Glitterflitter')?.length, of('Big Winner')]).toEqual([30, undefined]);
  });
  it('a sheet isn’t a card that can be cast', () => {
    const g = game(['Aerialephant']);
    const id = give(g, 'alice', 'Weird Angel Flame', 'hand');
    expect(casts(mana_(g), id)).toEqual([]);
  });
});

describe('putting a sticker on something (CR 123.3)', () => {
  it('offers those the tickets are enough for; the cost is paid', () => {
    const g = kit(game(['Ambassador Blorpityblorpboop']), 0, 'Hydra', art(), ability('Ancestral Hot Dog Minotaur', 1), ability('Playable Delusionary Hydra', 1), sized('Playable Delusionary Hydra', 1));
    const a = asked(mana_(g), 'Ambassador Blorpityblorpboop');
    expect(a.options).toEqual(['Hydra', '{TK}{TK}{TK} Flying', '{TK}{TK}{TK} 4/4', 'an art sticker', 'No sticker']);
    const s = settle(a.g, puts(/4\/4/));
    expect([tickets(s), on(s, a.id), size(s, a.id)]).toEqual([0, [sized('Playable Delusionary Hydra', 1)], [4, 4]]);
  });
  it('once each; not on what an opponent owns; or none at all', () => {
    const g = kit(game(['Glitterflitter']), 0, 'Hydra');
    const theirs = field(g, 'Bear', 'bob');
    const s = say(mana_(g), 'Glitterflitter', { autoTap: true }, puts(/none/)).g;
    expect([on(s, theirs), tickets(s)]).toEqual([[], 1]);
    const mine_ = field(s, 'Bear');
    let may: string[] = [];
    const t = say(mana_(s), 'Glitterflitter', { autoTap: true }, { ...puts(/Hydra/), choose_objects: ((p: P) => ((may = p.candidates), { kind: 'choose_objects', objects: [mine_] })) as never }).g;
    expect([on(t, mine_), now(t, mine_).name, may.includes(theirs)]).toEqual([['Hydra'], 'Hydra Bear', false]);
    const u = say(mana_(t), 'Glitterflitter', { autoTap: true }, calm);
    expect([tickets(u.g), on(u.g, u.id)]).toEqual([3, []]);
  });
  it('stays on it in a public zone, and is free again from a hidden one (CR 123.5)', () => {
    const { g, id } = worn([], 'Bear', sized('Playable Delusionary Hydra', 1));
    const s = dies(g, id);
    expect([on(s, id).length, now(s, id).power]).toEqual([1, 4]);
    const back = act(s, { type: 'manual', player: 'alice', op: { kind: 'move', object: id, to: 'battlefield' } } as never);
    expect(size(back, id)).toEqual([4, 4]);
    const home = act(back, { type: 'manual', player: 'alice', op: { kind: 'move', object: id, to: 'hand' } } as never);
    expect([on(home, id), now(home, id).power]).toEqual([[], 2]);
  });
  it('an ability works as one of its own (CR 123.7): looting, and flying', () => {
    const { g, id } = worn([], 'Bear', ability('Playable Delusionary Hydra'));
    const before = hand(g);
    const s = useIts(g, id, {}, { ...calm, ...BIN });
    expect([hand(s), s.objects[id]!.tapped]).toEqual([before, true]);
    const f = worn([], 'Bear', ability('Ancestral Hot Dog Minotaur', 1));
    expect(has(f.g, f.id, 'flying')).toBe(true);
  });
});

describe('cards that look for stickers', () => {
  it('Croakid Amphibonaut and its friends: a stickered permanent', () => {
    for (const [name, word] of [['Croakid Amphibonaut', 'flying'], ['Big Winner', 'trample'], ['Grabby Tabby', 'vigilance'], ['Sanguine Sipper', 'lifelink'], ['Scared Stiff', 'menace']] as const) {
      const { g, id: bear } = worn([name], 'Bear', 'Hydra');
      const id = field(g, name);
      expect([has(g, id, word), has(dies(g, bear), id, word)]).toEqual([true, false]);
    }
  });
  it('Ambassador Blorpityblorpboop: as big as all the stickers together', () => {
    const { g } = worn(['Ambassador Blorpityblorpboop'], 'Bear', sized('Playable Delusionary Hydra', 1));
    const id = field(g, 'Ambassador Blorpityblorpboop');
    const s = wearing(g, field(g, 'Titan'), sized('Ancestral Hot Dog Minotaur', 1));
    const t = settle(s, { ...calm, ...yes }, (x) => x.step === 'declare_attackers' || x.pending?.kind === 'declare_attackers');
    expect(size(t, id)).toEqual([12, 10]);
  });
  it('Goblin Airbrusher: a Treasure, or two for art; Wee Champion grows, for good with art', () => {
    const go = (says: RegExp) => {
      const g = kit(game(['Goblin Airbrusher', 'Wee Champion', 'Glitterflitter']), 0, 'Hydra', art());
      const [, wee] = [field(g, 'Goblin Airbrusher'), field(g, 'Wee Champion')];
      const s = say(mana_(g), 'Glitterflitter', { autoTap: true }, puts(says, wee)).g;
      return [tokens(s, 'alice', 'Treasure').length, size(s, wee), counters(s, wee)];
    };
    expect([go(/Hydra/), go(/art sticker/)]).toEqual([[1, [1, 2], 0], [2, [1, 2], 1]]);
  });
  it('Roxi: art on one or two things, and her power with what is in the graveyard', () => {
    const g = kit(game(['Roxi, Publicist to the Stars']), 0, art(), art(1));
    const [a, b] = [field(g, 'Bear'), field(g, 'Titan')];
    let n = 0;
    const s = say(mana_(g), 'Roxi, Publicist to the Stars', { autoTap: true }, { ...puts(/art/), choose_objects: (() => ({ kind: 'choose_objects', objects: [[a, b][n++]!] })) as never });
    expect([on(s.g, a), on(s.g, b), size(s.g, s.id)]).toEqual([[art()], [art(1)], [2, 4]]);
    expect(size(dies(s.g, a), s.id)).toEqual([2, 4]);
  });
  it('Baaallerina, Proficient Pyrodancer, Sword-Swallowing Seraph: another creature with a name or art sticker', () => {
    const g = worn(['Baaallerina', 'Proficient Pyrodancer', 'Sword-Swallowing Seraph'], 'Bear', 'Hydra');
    const [baa, pyro, seraph] = ['Baaallerina', 'Proficient Pyrodancer', 'Sword-Swallowing Seraph'].map((n) => field(g.g, n));
    const plain = field(g.g, 'Titan');
    const may = (id: string) => uses(mana_(g.g), id).length;
    expect([may(baa!), may(pyro!), may(seraph!)]).toEqual([1, 0, 1]);
    expect(() => useIts(mana_(g.g), baa!, aim(plain))).toThrow();
    expect(has(useIts(mana_(g.g), baa!, aim(g.id)), g.id, 'flying')).toBe(true);
    expect(counters(useIts(mana_(g.g), seraph!, aim(g.id)), g.id)).toBe(1);
    const painted = wearing(g.g, g.id, art());
    const s = useIts(mana_(painted), pyro!, aim(g.id));
    expect([size(s, g.id), has(s, g.id, 'menace')]).toEqual([[4, 2], true]);
  });
  it('Lineprancers: what blocks a creature with a size on it, other than itself', () => {
    const g = worn(['Lineprancers'], 'Bear', sized('Playable Delusionary Hydra', 1));
    const id = field(g.g, 'Lineprancers');
    const theirs = field(g.g, 'Titan', 'bob');
    expect(() => useIts(mana_(g.g), id, aim(theirs, id))).toThrow();
    const s = useIts(mana_(g.g), id, aim(theirs, g.id));
    const t = settle(declare(s, [g.id]), calm, (x) => x.pending?.kind === 'declare_blockers');
    expect(() => act(t, { type: 'choose', player: 'bob', answer: { kind: 'declare_blockers', blocks: [] } } as Action)).toThrow();
  });
  it('A Good Day to Pie and Unlawful Entry come back; Tusk and Whiskers adds a counter', () => {
    const go = (says: RegExp) => {
      const g = kit(game(['A Good Day to Pie', 'Unlawful Entry', 'Tusk and Whiskers', 'Ambassador Blorpityblorpboop']), 0, 'Hydra', art(), ability('Spooky Clown Mox'));
      const ids = [yard(g, 'A Good Day to Pie'), yard(g, 'Unlawful Entry')];
      field(g, 'Tusk and Whiskers');
      const bear = field(g, 'Bear');
      const s = say(mana_(g), 'Ambassador Blorpityblorpboop', { autoTap: true }, puts(says, bear)).g;
      return [...ids.map((x) => zone(s, x)), counters(s, bear)];
    };
    expect([go(/Hydra/), go(/art/), go(/Vigilance/)]).toEqual([['hand', 'graveyard', 0], ['graveyard', 'hand', 0], ['graveyard', 'graveyard', 1]]);
  });
  it('Scampire: a creature card in the graveyard, back for a turn', () => {
    const g = kit(game(['Scampire']), 1, sized('Playable Delusionary Hydra'));
    const dead = yard(g, 'Bear');
    yard(g, 'Titan');
    const s = say(mana_(g), 'Scampire', { autoTap: true }, puts(/1\/5/, dead));
    expect([on(s.g, dead).length, tickets(s.g)]).toEqual([1, 0]);
    const t = useIts(mana_(s.g), s.id, aim(dead));
    expect([zone(t, dead), size(t, dead), has(t, dead, 'haste')]).toEqual(['battlefield', [1, 5], true]);
    expect(zone(later(t, calm), dead)).toBe('exile');
  });
  it('Clandestine Chameleon: abilities of stickers on other permanents, and in the graveyard', () => {
    const g = worn(['Clandestine Chameleon'], 'Bear', ability('Ancestral Hot Dog Minotaur', 1));
    const id = field(g.g, 'Clandestine Chameleon');
    expect(has(g.g, id, 'flying')).toBe(true);
    expect(has(dies(g.g, g.id), id, 'flying')).toBe(true);
    expect(has(act(g.g, { type: 'manual', player: 'alice', op: { kind: 'move', object: g.id, to: 'exile' } } as never), id, 'flying')).toBe(false);
  });
  it('Pin Collection: one that costs X or less, for nothing, and what it says is the creature’s', () => {
    const g = kit(game(['Pin Collection']), 0, ability('Ancestral Hot Dog Minotaur'), ability('Ancestral Hot Dog Minotaur', 1), ability('Cursed Firebreathing Yogurt', 1), 'Hydra');
    let may: string[] = [];
    const s = say(mana_(g), 'Pin Collection', { x: 3, autoTap: true }, { ...yes, choose_option: ((p: P) => ((may = p.options), { kind: 'choose_option', choice: p.options.find((o) => /Flying/.test(o))! })) as never });
    expect([may.length, on(s.g, s.id), tickets(s.g)]).toEqual([3, [ability('Ancestral Hot Dog Minotaur', 1)], 0]);
    const bear = field(s.g, 'Bear');
    const t = useIts(mana_(s.g), s.id, aim(bear));
    expect([has(t, bear, 'flying'), size(t, bear), has(t, s.id, 'flying')]).toEqual([true, [3, 3], true]);
  });
});

describe('name stickers (CR 123.6)', () => {
  const entering = (name: string, sticker: string, replies: Kinds = {}, set: (g: GameState) => unknown = () => 0, more: object = {}) => {
    const g = kit(game([name]), 0, ...sticker.split(','));
    set(g);
    const r = say(mana_(g), name, { autoTap: true, ...more }, { ...calm, ...puts(new RegExp(`^(?:${sticker.replace(',', '|')})$`)), ...replies });
    return { ...r, before: g };
  };
  it('_____ Bird Gets the Worm, _____-o-saurus: for each different vowel', () => {
    const bird = entering('_____ Bird Gets the Worm', 'Delusionary');
    expect(life(bird.g, 'alice')[0]! - life(bird.before, 'alice')[0]!).toBe(6);
    const dino = entering('_____-o-saurus', 'Hydra');
    expect(counters(dino.g, dino.id)).toBe(2);
  });
  it('_____ _____ _____ Trespasser and _____ _____ Rocketship', () => {
    const t = entering('_____ _____ _____ Trespasser', 'Hydra');
    const s = useIts(mana_(t.g), t.id);
    const wall = field(s, 'Titan', 'bob');
    s.objects[t.id]!.sick = false;
    expect(size(s, t.id)).toEqual([3, 1]);
    expect(attacking(s, [t.id], { declare_blockers: ((p: P & { blockers: string[] }) => (expect(p.blockers ?? []).not.toContain(wall), { kind: 'declare_blockers', blocks: [] })) as never }).combat).toBeDefined();
    const r = entering('_____ _____ Rocketship', 'Hydra,Hot Dog');
    expect(on(r.g, r.id).sort()).toEqual(['Hot Dog', 'Hydra']);
  });
  it('_____ Balls of Fire: o’s; Make a _____ Splash: u’s', () => {
    const theirs = (x: GameState) => x.zones.battlefield.filter((i) => x.objects[i]!.controller === 'bob');
    // (A trigger for each sticker: one u, then two.)
    const aimed_ = { trigger_targets: ((p: { counts?: number[] }, x: GameState) => ({ kind: 'trigger_targets', targets: [theirs(x).filter((i) => !x.objects[i]!.tapped).slice(0, 3).map(obj)] })) as never };
    const three = (x: GameState) => ['Titan', 'Bear', 'Titan', 'Bear'].forEach((n) => field(x, n, 'bob'));
    expect(() => entering('Make a _____ Splash', 'Juggler', aimed_, three)).toThrow();
    const one = { trigger_targets: ((_: P, x: GameState) => ({ kind: 'trigger_targets', targets: [theirs(x).slice(0, 1).map(obj)] })) as never };
    expect(theirs(entering('Make a _____ Splash', 'Juggler', one, three).g).map((i) => i).length).toBe(4);
    const two = { trigger_targets: ((_: P, x: GameState) => ({ kind: 'trigger_targets', targets: [theirs(x).slice(0, 2).map(obj)] })) as never };
    const wet = entering('Make a _____ Splash', 'Uncouth', two, three).g;
    expect(theirs(wet).filter((i) => wet.objects[i]!.tapped).length).toBe(2);
    const fire = entering('_____ Balls of Fire', 'Hot Dog', { trigger_targets: { kind: 'trigger_targets', targets: [[bob]] } as never });
    expect(life(fire.g, 'bob')[0]! - life(fire.before, 'bob')[0]!).toBe(-2);
  });
  it('Wizards of the _____: as many cards as vowels', () => {
    let seen = 0;
    const w = entering('Wizards of the _____', 'Hydra', { choose_objects: ((p: P) => ((seen = p.candidates.length), { kind: 'choose_objects', objects: [p.candidates[0]!] })) as never });
    expect([seen, hand(w.g) - (hand(w.before) - 1)]).toEqual([2, 1]);
  });
});

describe('the rest of the cards', () => {
  it('Finishing Move: the sticker first, then its new power as damage', () => {
    const g = kit(game(['Finishing Move']), 0, sized('Trendy Circus Pirate'));
    const [a, b] = [field(g, 'Bear'), field(g, 'Titan', 'bob')];
    const s = say(mana_(g), 'Finishing Move', { autoTap: true, ...aim(a, b) }, puts(/5\/1/)).g;
    expect([s.objects[b]!.damage, tickets(s)]).toEqual([5, 0]);
  });
  it('Done for the Day: a ticket or a Treasure; with all three kinds, a sticker too', () => {
    const run = (names: string[], says: RegExp) => {
      const g = kit(game(['Done for the Day', 'Park Bleater', 'Robo-Piñata', 'Glitterflitter']), 0, 'Hydra');
      const ids = ['Done for the Day', ...names].map((n) => field(g, n));
      const s = until(ending(g, { ...calm, ...puts(says, ids[0]!) }), 'bob', 'upkeep', { ...calm, ...puts(says, ids[0]!) });
      return [tickets(s), tokens(s, 'alice', 'Treasure').length, on(s, ids[0]!).length];
    };
    expect([run([], /./), run(['Park Bleater'], /Get|Hydra/), run(['Park Bleater', 'Robo-Piñata', 'Glitterflitter'], /Treasure|Hydra/)]).toEqual([[0, 0, 0], [1, 0, 0], [0, 1, 1]]);
  });
  it('Park Bleater: a ticket for each other creature you own; a sticker on one that came this turn', () => {
    const g = kit(game(['Park Bleater', BEAR]), 0, 'Hydra');
    const [goat, old] = [field(g, 'Park Bleater'), field(g, 'Titan')];
    const r = say(mana_(g), 'Bear', {});
    expect(tickets(r.g)).toBe(1);
    const s = useIts(mana_(r.g), goat, {}, puts(/Hydra/, r.id));
    expect([on(s, r.id), on(s, old)]).toEqual([['Hydra'], []]);
  });
  it('Wicker Picker: {1} more, for a ticket and a sticker as the spell is cast (CR 702.33h)', () => {
    const g = kit(game(['Wicker Picker']), 1, sized('Playable Delusionary Hydra'));
    field(g, 'Wicker Picker');
    const id = give(mana_(g), 'alice', 'Bear', 'hand');
    const ways = casts(g, id) as unknown as { extras?: string[] }[];
    expect(ways.map((w) => w.extras ?? [])).toEqual([[], ['sticker_kicker']]);
    const cast = act(g, { type: 'cast', player: 'alice', object: id, autoTap: true, extras: ['sticker_kicker'] } as Action);
    expect([cast.pending?.kind, cast.stack.length, tickets(cast)]).toEqual(['choose_option', 1, 2]);
    const on_ = settle(cast, puts(/1\/5/), (x) => !x.pending);
    expect([on_.stack.length, now(on_, id).toughness, on_.objects[id]!.cast?.kicked]).toEqual([1, 5, true]);
    const s = settle(on_, calm);
    expect([size(s, id), tickets(s)]).toEqual([[1, 5], 0]);
    const other = give(mana_(g), 'alice', 'Costly', 'hand');
    expect((casts(g, other) as unknown as { extras?: string[] }[]).every((w) => !w.extras)).toBe(true);
  });
  it('Robo-Piñata: tickets, or a sticker; Prize Wall: one and then the other', () => {
    const g = kit(game(['Robo-Piñata', 'Prize Wall']), 0, 'Hydra');
    const [robot, wall] = [field(g, 'Robo-Piñata'), field(g, 'Prize Wall')];
    expect(tickets(dies(g, robot, { trigger_targets: { kind: 'trigger_targets', modes: [0], targets: [] } as never }))).toBe(2);
    expect(on(dies(g, robot, { ...puts(/Hydra/, wall), trigger_targets: { kind: 'trigger_targets', modes: [1], targets: [] } as never }), wall)).toEqual(['Hydra']);
    expect(tickets(activate(mana_(g), wall, /You get/))).toBe(1);
    expect(on(activate(mana_(g), wall, /put a sticker/, {}, puts(/Hydra/, robot)), robot)).toEqual(['Hydra']);
  });
  it('Fight the _____ Fight: a fight when a name is put on it, and toughness for long ones', () => {
    const g = kit(game(['Fight the _____ Fight']), 0, 'Hydra', 'Delusionary');
    const [a, b] = [field(g, 'Titan'), field(g, 'Bear', 'bob')];
    const s = say(mana_(g), 'Fight the _____ Fight', { autoTap: true, ...aim(a) }, { ...puts(/Delusionary/), ...onto(b) });
    expect([zone(s.g, b), size(s.g, a), now(s.g, s.id).name]).toEqual(['graveyard', [7, 9], 'Fight the Delusionary Fight']);
    const t = say(mana_(g), 'Fight the _____ Fight', { autoTap: true, ...aim(a) }, { ...puts(/none/), ...onto(b) });
    expect([zone(t.g, b), size(t.g, a)]).toEqual(['battlefield', [7, 7]]);
  });
  it('Last Voyage of the _____: an Aura on what it brings back, which goes with it', () => {
    const g = kit(game(['Last Voyage of the _____']), 0, 'Hydra');
    const dead = yard(g, 'Bear');
    const s = say(mana_(g), 'Last Voyage of the _____', { autoTap: true }, { ...puts(/Hydra/, dead) });
    expect([zone(s.g, dead), s.g.objects[s.id]!.attachedTo?.id, size(s.g, dead)]).toEqual(['battlefield', dead, [4, 2]]);
    const gone = act(s.g, { type: 'manual', player: 'alice', op: { kind: 'move', object: s.id, to: 'graveyard' } } as never);
    expect(zone(settle(gone, calm), dead)).toBe('graveyard');
    expect(zone(say(mana_(kit(game(['Last Voyage of the _____']), 0, 'Hydra')), 'Last Voyage of the _____', { autoTap: true }, puts(/Hydra/)).g, 'x')).toBeUndefined();
  });
  it('Wolf in _____ Clothing: up to as many creatures as vowels', () => {
    const g = kit(game(['Wolf in _____ Clothing']), 0, 'Hydra');
    const [a, b] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob')];
    const s = say(mana_(g), 'Wolf in _____ Clothing', { autoTap: true }, { ...puts(/Hydra/), trigger_targets: { kind: 'trigger_targets', targets: [[obj(a), obj(b)]] } as never });
    expect([size(s.g, a), size(s.g, b)]).toEqual([[1, 1], [6, 6]]);
  });
});

describe('what the sheets say', () => {
  it('Bamboozling Beeble and Squid Fire Knight: one die more, and a roll of your choice ignored', () => {
    const g = game(['Bamboozling Beeble', ROLL]);
    const id = field(g, 'Bamboozling Beeble');
    const s = useIts(mana_(g), id, { targets: [[bob]] });
    expect(s.players.bob!.life).toBe(20);
    const t = useIts(mana_(g), id, { targets: [[alice]] });
    const gains = (from: GameState, to_: GameState) => life(to_, 'alice')[0]! - life(from, 'alice')[0]!;
    let rolls: string[] = [];
    let u = { g: t, id: '' };
    // (Two alike are one and the same to ignore: nobody is asked.)
    for (let seed = 1; seed < 20 && !rolls.length; seed++) {
      const x = structuredClone(t);
      (x as { rng: unknown }).rng = seed;
      u = say(x, 'Fortune', {}, { choose_option: ((p: P) => ((rolls = p.options), { kind: 'choose_option', choice: p.options[0]! })) as never });
    }
    expect([rolls.length, gains(t, u.g)]).toEqual([2, Number(rolls[1])]);
    const again = say(u.g, 'Fortune', {}, {});
    expect(life(again.g, 'alice')[0]).toBeGreaterThan(life(u.g, 'alice')[0]!);
  });
  it('undying and persist: back with the sticker, as it was not there before', () => {
    const { g, id } = worn([], 'Bear', ability('Phyrexian Midway Bamboozle', 1));
    const s = dies(g, id);
    expect([zone(s, id), counters(s, id), on(s, id).length]).toEqual(['battlefield', 1, 1]);
    expect(zone(dies(s, id), id)).toBe('graveyard');
  });
  it('protection: from odd or even mana values, from creatures of two types, from noncreature permanents', () => {
    const ZAP = (cost: string) => card(`Zap ${cost.length}`, 'Instant', cost, 'Destroy target creature.');
    const names = [ZAP('{B}'), ZAP('{1}{B}')];
    const open = (g: GameState, id: string, name: string) => (casts(mana_(g), give(g, 'alice', name, 'hand')).length ? (() => { try { say(mana_(g), name, { autoTap: true, ...aim(id) }); return true; } catch { return false; } })() : false);
    const odd = worn(names, 'Bear', ability('Squid Fire Knight', 1));
    expect([open(odd.g, odd.id, 'Zap 3'), open(odd.g, odd.id, 'Zap 6')]).toEqual([false, true]);
    const even = worn(names, 'Bear', ability('Weird Angel Flame', 1));
    expect([open(even.g, even.id, 'Zap 3'), open(even.g, even.id, 'Zap 6')]).toEqual([true, false]);
  });
  it('Notorious Sliver War: creatures with two or more types can’t block it', () => {
    const ELF = beast('Two Types', 'Elf Druid');
    const { g, id } = worn([ELF], 'Bear', ability('Notorious Sliver War', 1));
    const [two, one] = [field(g, 'Two Types', 'bob'), field(g, 'Titan', 'bob')];
    expect(() => blocking(g, [id], [[two, id]], calm)).toThrow();
    expect(blocking(g, [id], [[one, id]], calm).combat).toBeDefined();
  });
  it('Misunderstood Trapeze Elf: the generic mana in what you cast', () => {
    const { g, id } = worn([], 'Bear', ability('Misunderstood Trapeze Elf'));
    expect(size(say(mana_(g), 'Costly', { autoTap: true }).g, id)).toEqual([5, 5]);
  });
  it('Unique Charmed Pants: one for each supertype, type and subtype', () => {
    const HERO = free('Hero', 'Legendary Artifact Creature — Human Scout', '', { power: '1', toughness: '1' });
    const { g, id } = worn([HERO], 'Hero', ability('Unique Charmed Pants', 1));
    expect(size(attacking(g, [id], calm), id)).toEqual([6, 1]);
  });
  it('Unhinged Beast Hunt: what has the same power or toughness is tapped', () => {
    const THREE = beast('Three', 'Cat', '{0}', { power: '2', toughness: '3' });
    const { g, id } = worn([THREE], 'Bear', ability('Unhinged Beast Hunt', 1));
    const [same, half, other] = [field(g, 'Bear', 'bob'), field(g, 'Three', 'bob'), field(g, 'Titan', 'bob')];
    const s = attacking(g, [id], calm);
    expect([same, half, other].map((x) => !!s.objects[x]!.tapped)).toEqual([true, true, false]);
  });
  it('Eldrazi Guacamole Tightrope: cast from the graveyard for 2 life more', () => {
    const PAID = beast('Paid', 'Ox', '{2}');
    const { g, id } = worn([PAID], 'Paid', ability('Eldrazi Guacamole Tightrope', 1));
    const s = mana_(dies(g, id));
    const way = casts(s, id)[0]!;
    const t = settle(act(s, { ...way, autoTap: true } as Action), calm);
    expect([zone(t, id), life(t, 'alice')[0]! - life(s, 'alice')[0]!, on(t, id).length]).toEqual(['battlefield', -2, 1]);
  });
  it('Unglued Pea-Brained Dinosaur: two colorless mana for creature spells', () => {
    const { g, id } = worn([], 'Bear', ability('Unglued Pea-Brained Dinosaur'));
    const s = act(g, legalActions(g, 'alice').find((a) => a.type === 'activate_mana' && a.object === id)!);
    expect(JSON.stringify(s.players.alice!.restricted)).toMatch(/Creature/);
  });
});
