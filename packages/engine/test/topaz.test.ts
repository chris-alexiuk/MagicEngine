import { describe, expect, it } from 'vitest';
import { legalActions, viewFor, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give, start } from './helpers.js';
import { CARD, lands, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at as at_, card, chapter, counters, dies, firsts, game, has, obj, option, owner, refused, say as say_, zones } from './saying.js';
import { attacking, SHARE, beast, declare, blocking, bob, casts, ending, every, first, free, later, mine, now, onto, pass, picks, plus, these, upkeep, useIts, uses, yard } from './turns.js';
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

type P_ = { candidates: string[]; count: number };
const AURA = card('Halo', 'Enchantment — Aura', '{1}', 'Enchant creature\nEnchanted creature gets +2/+2.');
const SWORD = card('Sword', 'Artifact — Equipment', '{4}', 'Equipped creature gets +1/+1.\nEquip {0}');
const ROCK = card('Rock', 'Artifact', '{3}', '{T}: Add {C}.');
const SHOT = (n: number) => free(`Shot ${n}`, 'Instant', `Shot ${n} deals ${n} damage to any target.`);
const cardIn = (g: GameState, name: string, zoneOf: string, who = 'alice') => give(g, who, name, zoneOf as 'hand');
const poolOf = (g: GameState, x: object, who = 'alice') => { drain(g, who); Object.assign(g.players[who]!.pool, x); };

describe('topaz: what permanents are and may do', () => {
  it('The Muckslinger Gang', () => {
    const g = game(['The Muckslinger Gang', BEAR, WALL]);
    const [gang, bear, inHand, inYard] = [field(g, 'The Muckslinger Gang'), field(g, 'Bear'), cardIn(g, 'Bear', 'hand'), yard(g, 'Bear')];
    const his = yard(g, 'Bear', 'bob');
    expect([size(g, bear), size(g, inHand), size(g, inYard), size(g, his)]).toEqual([[5, 5], [5, 5], [5, 5], [2, 2]]);
    const s = attacking(g, [bear, gang]);
    expect(size(s, bear)).toEqual([2, 2]);
    // As a spell too; and once it is there, like the others.
    const t = act(g, { type: 'cast', player: 'alice', object: inHand, autoTap: true } as never);
    expect(size(t, inHand)).toEqual([5, 5]);
    expect(size(settle(t), inHand)).toEqual([5, 5]);
  });

  it('Celestial Dawn', () => {
    const g = game(['Celestial Dawn', card('Red', 'Creature — Goblin', '{R}{R}', '', { power: '1', toughness: '1' }), card('Void', 'Creature — Eldrazi', '{C}', '', { power: '1', toughness: '1' }), HILLS, card('Gen', 'Instant', '{2}', 'You gain 1 life.')]);
    const [red, bolt, hills] = [field(g, 'Red'), cardIn(g, 'Red', 'hand'), field(g, 'Hills')];
    const before = [now(g, red).colors, now(g, bolt).colors];
    field(g, 'Celestial Dawn');
    const h = structuredClone(g);
    expect([before, now(h, red).colors, now(h, bolt).colors, now(h, hills).subtypes, now(h, hills).colors]).toEqual([[['R'], ['R']], ['W'], ['W'], ['Plains'], []]);
    const [void_, gen] = [cardIn(h, 'Void', 'hand'), cardIn(h, 'Gen', 'hand')];
    const can = (x: object) => {
      const y = structuredClone(h);
      y.objects[hills]!.tapped = true;
      poolOf(y, x);
      return [bolt, void_, gen].map((id) => casts(y, id).length > 0);
    };
    expect([can({ W: 2 }), can({ R: 2 }), can({ C: 2 }), can({ W: 1, R: 1 })]).toEqual([[true, false, true], [false, true, true], [false, true, true], [false, true, true]]);
  });

  it('Become the Pilot', () => {
    const g = three(['Become the Pilot', BEAR]);
    const [mine_, blocker, third] = [field(g, 'Bear'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'carol')];
    wear(g, 'Become the Pilot', mine_);
    expect(size(g, mine_)).toEqual([4, 4]);
    refused(() => blocking(g, [mine_], [[blocker, mine_]]));
    // Bob's creature, taken: it can be blocked when it attacks him, and by nobody when it attacks carol.
    const h = three(['Become the Pilot', BEAR]);
    const [taken, his, hers] = [field(h, 'Bear', 'bob'), field(h, 'Bear', 'bob'), field(h, 'Bear', 'carol')];
    h.objects[taken]!.controller = 'alice';
    wear(h, 'Become the Pilot', taken);
    expect(zone(blocking(h, [taken], [[his, taken]]), his)).toBeTruthy();
    refused(() => blocking(h, [taken], [[hers, taken]], {}, carol));
    expect(third).toBeTruthy();
  });

  it('Rasputin Dreamweaver', () => {
    const g = game(['Rasputin Dreamweaver']);
    const { g: s, id } = say(g, 'Rasputin Dreamweaver');
    expect(counters(s, id, 'dream')).toBe(7);
    expect(counters(mine(s), id, 'dream')).toBe(7);
    const h = structuredClone(s);
    plus(h, id, 3, 'dream');
    expect(counters(mine(h), id, 'dream')).toBe(4);
    // Tapped as the turn begins (it untaps later): none.
    const t = later(h);
    t.objects[id]!.tapped = true;
    expect(counters(until(t, 'alice', 'main1'), id, 'dream')).toBe(3);
  });

  it('Archangel of Strife', () => {
    const g = three(['Archangel of Strife', BEAR]);
    const [a, b, c] = ['alice', 'bob', 'carol'].map((p) => field(g, 'Bear', p));
    const { g: s, id } = say(g, 'Archangel of Strife', {}, votes({ alice: 'war', bob: 'peace', carol: 'war' }));
    expect([a!, b!, c!, id].map((x) => size(s, x))).toEqual([[5, 2], [2, 5], [5, 2], [9, 6]]);
    expect(size(dies(s, id), a!)).toEqual([2, 2]);
  });

  it('Bludgeon Brawl', () => {
    const g = game(['Bludgeon Brawl', ROCK, BEAR, SWORD, free('Hush', 'Instant', 'Destroy target enchantment.')]);
    const [brawl, rock, bear, sword] = [field(g, 'Bludgeon Brawl'), field(g, 'Rock'), field(g, 'Bear'), field(g, 'Sword')];
    expect([now(g, rock).subtypes, uses(g, rock).length, uses(g, sword).length]).toEqual([['Equipment'], 0, 1]);
    mana(g);
    const s = useIts(g, rock, aim(bear));
    expect([size(s, bear), spent(g) - spent(s)]).toEqual([[5, 2], 3]);
    // The Equipment there was is as it was; and with Bludgeon Brawl gone the artifact comes off.
    const t = say(s, 'Hush', aim(brawl)).g;
    expect([size(t, bear), t.objects[rock]!.attachedTo ?? null, now(t, rock).subtypes]).toEqual([[2, 2], null, []]);
  });

  it('Bewitching Leechcraft', () => {
    const g = game(['Bewitching Leechcraft', BEAR]);
    const bear = field(g, 'Bear', 'bob');
    const s = say(g, 'Bewitching Leechcraft', aim(bear)).g;
    expect(s.objects[bear]!.tapped).toBe(true);
    const t = later(s);
    expect(t.objects[bear]!.tapped).toBe(true);
    const h = structuredClone(s);
    plus(h, bear, 2);
    const u = later(h);
    expect([!!u.objects[bear]!.tapped, counters(u, bear)]).toEqual([false, 1]);
  });

  it('Tazri, Stalwart Survivor', () => {
    const PING = card('Pinger', 'Creature — Wizard', '{R}{G}', '{2}: Pinger deals 1 damage to any target.', { power: '1', toughness: '1' });
    const LOOT = card('Looter', 'Creature — Merfolk', '{U}', '{T}: Draw a card, then discard a card.', { power: '1', toughness: '1' });
    const g = game(['Tazri, Stalwart Survivor', BEAR, PING, LOOT, ELF]);
    const [tazri, bear, ping] = [field(g, 'Tazri, Stalwart Survivor'), field(g, 'Bear'), field(g, 'Pinger')];
    const makes = (x: string) => legalActions(g, 'alice').filter((a) => a.type === 'activate_mana' && a.object === x).length;
    expect([makes(tazri), makes(bear), makes(ping)]).toEqual([1, 0, 2]);
    const s = act(g, legalActions(g, 'alice').find((a) => a.type === 'activate_mana' && a.object === ping)!);
    const elf = cardIn(s, 'Two', 'hand');
    expect([casts(s, elf), s.players.alice!.restricted!.length]).toEqual([[], 1]);
    const top = onTop(g, 'alice', 'Looter', 'Bear', 'Pinger');
    mana(g);
    expect(zones(useIts(g, tazri), ...top)).toEqual(['hand', 'graveyard', 'hand']);
  });
});

describe('topaz: spells and abilities', () => {
  it('Captain America, First Avenger', () => {
    const g = game(['Captain America, First Avenger', SWORD, BEAR]);
    const [cap, sword, a, b] = [field(g, 'Captain America, First Avenger'), field(g, 'Sword'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    mana(g);
    expect(uses(g, cap)).toEqual([]);
    const s = useIts(g, sword, aim(cap));
    const hits = uses(s, cap)[0]!;
    const t = settle(act(s, { ...hits, targets: [[obj(a), obj(b), bob]], divide: [1, 2, 1], costs: { returned: [sword] }, autoTap: true } as never));
    expect([t.objects[sword]!.attachedTo ?? null, zone(t, a), zone(t, b), life(t, 'bob')]).toEqual([null, 'battlefield', 'graveyard', [19]]);
    refused(() => act(s, { ...hits, targets: [[obj(a), obj(b), bob]], divide: [2, 2, 1], costs: { returned: [sword] }, autoTap: true } as never));
    const v = until(t, 'alice', 'main2', onto(sword));
    expect((v.objects[sword]!.attachedTo as { id: string } | undefined)?.id).toBe(cap);
  });

  it('Riku of Many Paths', () => {
    const CHARM = card('Choices', 'Instant', '{0}', 'Choose one or more —\n• You gain 1 life.\n• You gain 2 life.\n• You gain 4 life.');
    const g = game(['Riku of Many Paths', CHARM, ZIP]);
    const riku = field(g, 'Riku of Many Paths');
    const modes = (...l: number[]): Kinds => ({ trigger_targets: { kind: 'trigger_targets', modes: l, targets: [] } as never });
    const s = say(g, 'Choices', { modes: [0, 1] }, modes(1, 2)).g;
    expect([life(s, 'alice'), counters(s, riku), has(s, riku, 'trample'), tokens(s, 'alice', 'Bird').length]).toEqual([[23], 1, true, 1]);
    refused(() => say(g, 'Choices', { modes: [0] }, modes(1, 2)));
    expect(counters(say(g, 'Choices', { modes: [2] }, modes(1)).g, riku)).toBe(1);
    expect(counters(say(g, 'Zip', {}, modes(1)).g, riku)).toBe(0);
  });

  it('Clay Golem', () => {
    const g = game(['Clay Golem', BEAR]);
    const [golem, bear] = [field(g, 'Clay Golem'), field(g, 'Bear', 'bob')];
    mana(g);
    const s = act(g, { ...uses(g, golem)[0]!, autoTap: true } as never);
    const n = (s.stack.at(-1) as { x: number }).x;
    expect(n).toBeGreaterThan(0);
    const t = settle(s, onto(bear));
    expect([counters(t, golem), zone(t, bear)]).toEqual([n, 'graveyard']);
    expect(rolled(g, (x) => act(x, { ...uses(x, golem)[0]!, autoTap: true } as never), (x) => (x.stack.at(-1) as { x: number }).x === 8)).toBeTruthy();
  });

  it('Eye for an Eye; Blood of the Martyr', () => {
    const g = game(['Eye for an Eye', 'Blood of the Martyr', BEAR, SHOT(3)]);
    const [his, own] = [field(g, 'Bear', 'bob'), field(g, 'Bear')];
    const t = later(g);
    const s = say(seconds(t, 'alice'), 'Eye for an Eye', {}, these(his)).g;
    const hit = until(attacks(facing(s), [[his, alice]]), 'alice', 'main1', calm);
    expect(life(hit, 'alice', 'bob')).toEqual([18, 18]);
    // Damage to creatures, one hit at a time, to her instead if she likes.
    const u = say(g, 'Blood of the Martyr').g;
    const saved = say(u, 'Shot 3', aim(own), { ...yes, choose_option: ((p: Asked) => ({ kind: 'choose_option', choice: p.options[0]! })) as never }).g;
    expect([zone(saved, own), life(saved, 'alice')]).toEqual(['battlefield', [17]]);
    const left_ = say(u, 'Shot 3', aim(own), option((p) => p.options.find((o) => /Leave/.test(o)) ?? p.options[0]!)).g;
    expect([zone(left_, own), life(left_, 'alice')]).toEqual(['graveyard', [20]]);
  });

  it('Ghastly Conscription; Expose the Culprit', () => {
    const SPY = card('Spy', 'Creature — Rogue', '{2}{U}', 'Disguise {U}', { power: '3', toughness: '3' });
    const g = game(['Ghastly Conscription', 'Expose the Culprit', BEAR, TITAN, ZIP, SPY]);
    const [bear, titan, zip] = [yard(g, 'Bear', 'bob'), yard(g, 'Titan', 'bob'), yard(g, 'Zip', 'bob')];
    const s = say(g, 'Ghastly Conscription', at_('bob')).g;
    expect([owner(s, bear, titan), size(s, titan), now(s, titan).name ?? '', zone(s, zip)]).toEqual([['alice', 'alice'], [2, 2], '', 'graveyard']);
    const [spy, plain] = [field(g, 'Spy'), field(g, 'Bear')];
    const t = say(g, 'Expose the Culprit', { modes: [1] }, these(spy, plain)).g;
    expect([size(t, spy), !!t.objects[spy]!.faceDown, has(t, spy, 'ward'), size(t, plain)]).toEqual([[2, 2], true, true, [2, 2]]);
    const u = say(t, 'Expose the Culprit', { modes: [0], ...aim(spy) }).g;
    expect(size(u, spy)).toEqual([3, 3]);
  });

  it("Duelist's Flame", () => {
    const g = game(["Duelist's Flame", BEAR, TITAN, NINE, HILLS]);
    const [bear, wall] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    const [a, b] = onTop(g, 'alice', 'Hills', 'Nine', 'Bear', 'Bear', 'Bear');
    mana(g);
    refused(() => say(g, "Duelist's Flame", { x: 3, ...aim(bear) }));
    const fight_ = blocking(g, [bear], [[wall, bear]]);
    const s = until(say(fight_, "Duelist's Flame", { x: 3, ...aim(bear) }).g, 'alice', 'main2', { ...yes, ...SHARE, ...picks((p) => p.candidates.filter((x) => x === b)) });
    // Five power, two for the blocker, three through: three cards seen, and nine life.
    expect([life(s, 'bob', 'alice'), zone(s, a!), zone(s, b!)]).toEqual([[17, 29], 'library', 'graveyard']);
  });

  it('The Caves of Androzani; Oath of Lim-Dûl', () => {
    const g = game(['The Caves of Androzani', 'Oath of Lim-Dûl', BEAR, SHOT(3)]);
    const [bear, his] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    plus(g, bear, 1);
    plus(g, his, 1, 'stun');
    const s = chapter(g, 'The Caves of Androzani', 2, yes).g;
    expect([counters(s, bear), counters(s, his, 'stun')]).toEqual([2, 2]);
    expect(counters(chapter(g, 'The Caves of Androzani', 2, NO).g, bear)).toBe(1);
    const h = game(['Oath of Lim-Dûl', BEAR, SHOT(3)]);
    const [a, b, oath] = [field(h, 'Bear'), field(h, 'Bear'), field(h, 'Oath of Lim-Dûl')];
    const n = hand(h);
    const t = say(structuredClone(h), 'Shot 3', { targets: [[alice]] }, { ...yes, ...bin, ...pay(true) }).g;
    expect([zones(t, a, b, oath), n - hand(t)]).toEqual([['battlefield', 'battlefield', 'battlefield'], 3]);
    const u = say(h, 'Shot 3', { targets: [[alice]] }, { ...NO, ...pay(false), sacrifice: ((p: P_) => ({ kind: 'sacrifice', objects: p.candidates.slice(0, p.count) })) as never }).g;
    expect([zones(u, a, b, oath), n - hand(u)]).toEqual([['graveyard', 'graveyard', 'battlefield'], 0]);
  });

  it('Synthesis Pod', () => {
    const g = game(['Synthesis Pod', ELF, NINE, card('Three', 'Creature — Ox', '{3}', '', { power: '3', toughness: '3' }), BEAR]);
    const pod = field(g, 'Synthesis Pod');
    const [bear, three_] = onTop(g, 'bob', 'Bear', 'Three');
    mana(g);
    const elf = cardIn(g, 'Two', 'hand');
    const cast_ = act(g, { type: 'cast', player: 'alice', object: elf, autoTap: true } as never);
    const s = settle(act(cast_, { ...uses(cast_, pod)[0]!, ...at_('bob'), costs: { exile: [elf] }, autoTap: true } as never), yes);
    expect([zone(s, elf), zone(s, three_!), owner(s, three_!), zone(s, bear!)]).toEqual(['exile', 'battlefield', ['alice'], 'library']);
  });

  it('Close Encounter', () => {
    const WARP = card('Warper', 'Creature — Alien', '{5}', 'Warp {0}', { power: '5', toughness: '5' });
    const g = game(['Close Encounter', BEAR, TITAN, WARP]);
    const [bear, his] = [field(g, 'Bear'), field(g, 'Titan', 'bob')];
    const s = say(g, 'Close Encounter', { ...aim(his), costs: { reveal: [bear] } }).g;
    expect((s.objects[his] as unknown as { damage: number }).damage).toBe(2);
    refused(() => say(g, 'Close Encounter', { ...aim(his), costs: { reveal: [his] } }));
    const w = cardIn(g, 'Warper', 'hand');
    const warped = mine(settle(act(g, casts(g, w).find((a) => (a as { alt?: string }).alt === 'warp')!)));
    expect(zone(warped, w)).toBe('exile');
    const t = say(warped, 'Close Encounter', { ...aim(his), costs: { reveal: [w] } }).g;
    expect([(t.objects[his] as unknown as { damage: number }).damage, zone(t, w)]).toEqual([5, 'exile']);
  });

  it('Light Up the Night', () => {
    const g = game(['Light Up the Night', 'Ashiok, Wicked Manipulator', TITAN, BEAR]);
    const [titan, jace, id] = [field(g, 'Titan', 'bob'), loyal(g, 'Ashiok, Wicked Manipulator', 3), yard(g, 'Light Up the Night')];
    mana(g);
    expect((say(g, 'Light Up the Night', { x: 2, ...aim(titan) }).g.objects[titan] as unknown as { damage: number }).damage).toBe(3);
    expect(life(say(g, 'Light Up the Night', { x: 2, ...at_('bob') }).g, 'bob')).toEqual([18]);
    const how = casts(g, id)[0]!;
    const cast_ = (x: number) => settle(act(g, { ...how, x, ...at_('bob'), costs: { removed: x ? [{ object: jace, counter: 'loyalty', n: x }] : [] }, autoTap: true } as never));
    const s = cast_(2);
    expect([life(s, 'bob'), counters(s, jace, 'loyalty'), zone(s, id)]).toEqual([[18], 1, 'exile']);
    refused(() => cast_(0));
  });

  it('Arcanum Wings', () => {
    const g = game(['Arcanum Wings', AURA, BEAR]);
    const bear = field(g, 'Bear');
    const wings = wear(g, 'Arcanum Wings', bear);
    const halo = cardIn(g, 'Halo', 'hand');
    mana(g);
    const s = useIts(g, wings, {}, these(halo));
    expect([zone(s, wings), zone(s, halo), size(s, bear), has(s, bear, 'flying')]).toEqual(['hand', 'battlefield', [4, 4], false]);
    const t = useIts(g, wings, {}, none_);
    expect(zone(t, wings)).toBe('battlefield');
  });
});

describe('topaz: triggers, exile and lands', () => {
  it('Fractured Powerstone; Ichor Elixir', () => {
    const g = game(['Fractured Powerstone', 'Ichor Elixir', card('Dicey', 'Enchantment', '{0}', 'Whenever you roll one or more dice, you gain 1 life.')]);
    const [stone] = [field(g, 'Fractured Powerstone'), field(g, 'Ichor Elixir'), field(g, 'Dicey')];
    // CR 901.3a: there is no planar die to roll outside a Planechase game.
    const s = useIts(g, stone);
    expect([life(s, 'alice'), !!s.objects[stone]!.tapped]).toEqual([[20], true]);
    expect(uses(later(g), stone)).toEqual([]);
  });

  it('Spellweaver Helix', () => {
    const GAIN = card('Gain', 'Sorcery', '{0}', 'You gain 3 life.');
    const HURT = card('Hurt', 'Sorcery', '{5}', 'Each opponent loses 5 life.');
    const g = game(['Spellweaver Helix', GAIN, HURT, ZIP]);
    const [a, b] = [yard(g, 'Gain'), yard(g, 'Hurt')];
    const { g: s } = say(g, 'Spellweaver Helix', {}, { ...yes, ...to(obj(a), obj(b)) });
    expect(zones(s, a, b)).toEqual(['exile', 'exile']);
    const t = say(s, 'Gain', {}, yes).g;
    expect([life(t, 'alice', 'bob'), zones(t, a, b)]).toEqual([[23, 15], ['exile', 'exile']]);
    expect(life(say(s, 'Hurt', {}, yes).g, 'alice', 'bob')).toEqual([23, 15]);
    expect(life(say(s, 'Zip', {}, yes).g, 'alice', 'bob')).toEqual([21, 20]);
    expect(life(say(s, 'Gain', {}, no_).g, 'alice', 'bob')).toEqual([23, 20]);
  });

  it('Invasion of Alara // Awaken the Maelstrom', () => {
    const g = game(['Invasion of Alara // Awaken the Maelstrom', HILLS, ZIP, BEAR, NINE, ROCK]);
    const [a, b, c, d, e] = onTop(g, 'alice', 'Hills', 'Nine', 'Zip', 'Bear', 'Rock');
    const s = say(g, 'Invasion of Alara // Awaken the Maelstrom', {}, { ...yes, ...picks((p) => (p.candidates.includes(c!) ? [c!] : p.candidates.slice(0, 1))), ...enters_({ player: 'bob' }) }).g;
    expect([life(s, 'alice'), zones(s, a!, b!, d!, e!)]).toEqual([[21], ['library', 'library', 'hand', 'library']]);
    // Its other side, cast for nothing.
    const [bear, his] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    const maelstrom = { ...CARD['Invasion of Alara // Awaken the Maelstrom']!.faces[1]!, manaCost: '{0}' };
    const h = game([{ ...ZIP, id: 'awaken', name: 'Awaken', faces: [{ ...maelstrom, name: 'Awaken' }] } as never, BEAR, ROCK]);
    expect([bear, his].every(Boolean)).toBe(true);
    const [own, foe, rock] = [field(h, 'Bear'), field(h, 'Bear', 'bob'), cardIn(h, 'Rock', 'hand')];
    const n = hand(h);
    const t = say(h, 'Awaken', { targets: [[alice], [obj(foe)]] }, { ...yes, ...these(own, rock) }).g;
    expect([hand(t) - n, zone(t, rock), zone(t, foe), coins(t).map((x) => now(t, x).name), counters(t, own)]).toEqual([1, 'battlefield', 'graveyard', ['Bear'], 3]);
  });

  it('Braided Net // Braided Quipu', () => {
    const g = game(['Braided Net // Braided Quipu', ROCK, card('Untapper', 'Instant', '{0}', 'Untap target permanent.')]);
    const [net, rock] = [field(g, 'Braided Net // Braided Quipu'), field(g, 'Rock', 'bob')];
    plus(g, net, 3, 'net');
    const makes = (x: GameState) => legalActions(x, 'bob').filter((a) => a.type === 'activate_mana' && a.object === rock).length;
    const s = useIts(g, net, aim(rock));
    expect([!!s.objects[rock]!.tapped, counters(s, net, 'net')]).toEqual([true, 2]);
    // Untapped, it works again: also when it is tapped once more.
    const t = later(s);
    expect([!!t.objects[rock]!.tapped, makes(t)]).toEqual([false, 1]);
    expect(t.effects.length).toBe(g.effects.length);
  });

  it("Kaya, Spirits' Justice", () => {
    const g = game(["Kaya, Spirits' Justice", BEAR, TITAN, TOKEN, free('Exiler', 'Instant', 'Exile target creature.'), free('Dig', 'Instant', 'Exile all cards from your graveyard.')]);
    loyal(g, "Kaya, Spirits' Justice", 3);
    const s = say(g, 'Muster').g;
    const [soldier, titan] = [coins(s)[0]!, field(s, 'Titan')];
    const t = say(s, 'Exiler', aim(titan), { ...onto(soldier), ...these(titan) }).g;
    expect([size(t, soldier), has(t, soldier, 'flying'), now(t, soldier).name]).toEqual([[7, 7], true, 'Titan']);
    expect(size(later(t), soldier)).toEqual([1, 1]);
    const bear = yard(s, 'Bear');
    expect(size(say(s, 'Dig', {}, { ...onto(soldier), ...these(bear) }).g, soldier)).toEqual([2, 2]);
  });

  it('Lagrella, the Magpie', () => {
    const g = three(['Lagrella, the Magpie', BEAR, TITAN]);
    const [own, own2, his, hers] = [field(g, 'Bear'), field(g, 'Titan'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'carol')];
    const { g: s, id } = say(g, 'Lagrella, the Magpie', {}, to(obj(own), obj(his), obj(hers)));
    expect(zones(s, own, his, hers)).toEqual(['exile', 'exile', 'exile']);
    const t = dies(s, id);
    expect([zones(t, own, his, hers), counters(t, own), counters(t, his), counters(t, hers)]).toEqual([['battlefield', 'battlefield', 'battlefield'], 2, 0, 0]);
    refused(() => say(g, 'Lagrella, the Magpie', {}, to(obj(own), obj(own2))));
  });

  it('The Book of Vile Darkness', () => {
    const EYE = card('Eye of Vecna', 'Legendary Artifact', '{2}', 'At the beginning of your upkeep, you draw a card.');
    const HAND = card('Hand of Vecna', 'Legendary Artifact', '{2}', 'At the beginning of your end step, you gain 5 life.');
    const g = game(['The Book of Vile Darkness', EYE, HAND, SHOT(3)]);
    const [book, eye] = [field(g, 'The Book of Vile Darkness'), field(g, 'Eye of Vecna')];
    expect(uses(g, book)).toEqual([]);
    const h = field(g, 'Hand of Vecna');
    const s = useIts(g, book, { costs: { exile: [eye, h] } });
    const [vecna] = coins(s);
    expect([zones(s, book, eye, h), size(s, vecna!), has(s, vecna!, 'indestructible'), now(s, vecna!).name]).toEqual([['exile', 'exile', 'exile'], [8, 8], true, 'Vecna']);
    expect(life(until(s, 'bob', 'upkeep'), 'alice')[0]).toBeGreaterThanOrEqual(25);
    // The Book's own too: a Zombie, for the life lost.
    expect([coins(until(say(s, 'Shot 3', { targets: [[alice]] }).g, 'bob', 'upkeep')).length, coins(until(s, 'bob', 'upkeep')).length]).toEqual([2, 1]);
  });

  it('Battletide Alchemist', () => {
    const g = game(['Battletide Alchemist', beast('Priest', 'Cleric'), SHOT(3)]);
    field(g, 'Battletide Alchemist');
    field(g, 'Priest');
    const ask = (w: RegExp) => option((p) => p.options.find((o) => w.test(o)) ?? p.options[0]!);
    expect(life(say(g, 'Shot 3', at_('bob'), ask(/^(?!Don)/)).g, 'bob')).toEqual([19]);
    expect(life(say(g, 'Shot 3', at_('bob'), ask(/^Don/)).g, 'bob')).toEqual([17]);
  });

  it('Starfleet Communicator; Chief Montgomery Scott', () => {
    const SHIP = card('Shuttle', 'Artifact — Spacecraft', '{3}', 'Station');
    const g = game(['Starfleet Communicator', 'Chief Montgomery Scott', BEAR, HILLS, FOREST, SHIP, TITAN]);
    const [a, b, c] = [field(g, 'Bear'), field(g, 'Bear'), field(g, 'Bear')];
    [a, b, c].forEach((x) => { const id = field(g, 'Starfleet Communicator'); g.objects[id]!.attachedTo = { id: x, zcc: g.objects[x]!.zcc } as never; });
    const land = cardIn(g, 'Hills', 'hand');
    const n = hand(g);
    const s = attacking(g, [a], these(land));
    expect([hand(s) - n, zone(s, land), !!s.objects[land]!.tapped]).toEqual([1, 'battlefield', true]);
    const h = game(['Chief Montgomery Scott', HILLS, FOREST, SHIP, TITAN]);
    const [scott, ship, titan] = [field(h, 'Chief Montgomery Scott'), cardIn(h, 'Shuttle', 'hand'), cardIn(h, 'Titan', 'hand')];
    ['Hills', 'Hills', 'Woods'].forEach((x) => field(h, x));
    mana(h);
    const t = useIts(h, scott, {}, these(titan));
    expect([size(t, titan), counters(t, titan, 'charge')]).toEqual([[9, 9], 0]);
    const u = useIts(h, scott, {}, these(ship));
    expect([counters(u, ship, 'charge'), counters(u, ship)]).toEqual([2, 0]);
  });

  it('Arboria', () => {
    const g = three(['Arboria', BEAR, ZIP, HILLS]);
    field(g, 'Arboria');
    const bear = field(g, 'Bear', 'bob');
    // Alice cast nothing in her turn: nobody can attack her.
    const t = facing(g);
    refused(() => attacks(t, [[bear, alice]]));
    const s = facing(say(g, 'Zip').g);
    expect(attacks(s, [[bear, alice]]).pending?.kind).not.toBe('declare_attackers');
    // A land will do.
    expect(attacks(facing(drop(g, 'Hills').g), [[bear, alice]]).pending?.kind).not.toBe('declare_attackers');
    // Carol hasn't had a turn at all.
    refused(() => attacks(s, [[bear, carol]]));
  });

  it('The Madcap Jester', () => {
    const g = game(['The Madcap Jester', card('Thief', 'Sorcery', '{0}', "Exile the top two cards of target opponent's library."), NINE, HILLS]);
    field(g, 'The Madcap Jester');
    const [a, b] = onTop(g, 'bob', 'Nine', 'Hills');
    const s = say(g, 'Thief', at_('bob')).g;
    expect(zones(s, a!, b!)).toEqual(['exile', 'exile']);
    poolOf(s, { G: 9 });
    expect([casts(s, a!).length, casts(s, b!).length]).toEqual([1, 1]);
    const t = mine(s);
    poolOf(t, { R: 9 });
    expect([casts(t, a!).length, casts(t, b!).length]).toEqual([1, 1]);
    const u = mine(t);
    mana(u);
    expect(casts(u, a!)).toEqual([]);
  });

  it('Goramou the Coral-Taken', () => {
    const g = game(['Goramou the Coral-Taken', HILLS, FOREST, card('Toss', 'Instant', '{0}', 'Discard two cards.')]);
    field(g, 'Goramou the Coral-Taken');
    emptied(g, 'alice');
    const [a, b] = [cardIn(g, 'Hills', 'hand'), cardIn(g, 'Woods', 'hand')];
    const s = say(g, 'Toss', {}, { ...bin, ...these(a) }).g;
    expect(zones(s, a, b)).toEqual(['exile', 'graveyard']);
    const t = settle(until(s, 'alice', 'end'));
    expect([zone(t, a), !!t.objects[a]!.tapped]).toEqual(['battlefield', true]);
  });

  it('The Unluckiest Planeswalker', () => {
    const CURSE = card('Hex', 'Enchantment — Aura Curse', '{0}', 'Enchant player\nAt the beginning of enchanted player\u2019s upkeep, that player loses 1 life.');
    const g = game(['The Unluckiest Planeswalker', AURA, CURSE, BEAR, ELF]);
    const [walker, bear] = [loyal(g, 'The Unluckiest Planeswalker', 3), field(g, 'Bear')];
    const costs = g.cards[g.objects[walker]!.card]!.faces[0]!.abilities.filter((a) => a.kind === 'activated').map((a) => (a as { cost?: { loyalty?: number } }).cost?.loyalty);
    const loyalty = (n: number) => uses(g, walker).find((a) => costs[(a as { ability: number }).ability] === n)!;
    const s = settle(act(g, loyalty(1)), option((p) => p.options.find((o) => o === 'G') ?? p.options[0]!));
    const t = say_(s, 'Halo', aim(bear)).g;
    expect([size(t, bear), coins(t).length]).toEqual([[4, 4], 1]);
    // The Auras on her go to an opponent, and count while she draws.
    const h = structuredClone(g);
    const hex = field(h, 'Hex', 'bob');
    (h.objects[hex] as unknown as { attachedToPlayer: string }).attachedToPlayer = 'alice';
    wear(h, 'Halo', bear);
    wear(h, 'Halo', bear);
    const u = settle(act(h, loyalty(-3)));
    expect([hand(u), (u.objects[hex] as unknown as { attachedToPlayer: string }).attachedToPlayer]).toEqual([4, 'bob']);
  });

  it('Cultivator Drone', () => {
    const g = game(['Cultivator Drone', ELF, card('Scion', 'Creature — Eldrazi', '{1}', '', { power: '1', toughness: '1' }), card('Gadget', 'Artifact', '{0}', '{1}: You gain 1 life.'), card('Needy', 'Enchantment', '{G}', '{C}: You gain 2 life.\n{1}: You gain 3 life.')]);
    const [drone, gadget, needy] = [field(g, 'Cultivator Drone'), field(g, 'Gadget'), field(g, 'Needy')];
    const made = act(g, legalActions(g, 'alice').find((a) => a.type === 'activate_mana' && a.object === drone)!);
    const scion = cardIn(made, 'Scion', 'hand');
    const green = cardIn(made, 'Needy', 'hand');
    expect([casts(made, scion).length, casts(made, green).length, uses(made, gadget).length, uses(made, needy).length]).toEqual([1, 0, 1, 1]);
    expect(life(useIts(made, needy), 'alice')).toEqual([22]);
  });

  it('Defensive Formation', () => {
    const g = game(['Defensive Formation', BEAR, WALL, TITAN]);
    field(g, 'Defensive Formation');
    const [titan, a, b] = [field(g, 'Titan', 'bob'), field(g, 'Bear'), field(g, 'Wall')];
    const s = settle(attacks(facing(g), [[titan, alice]]), {}, (x) => x.pending?.kind === 'declare_blockers');
    const t = settle(act(s, { type: 'choose', player: 'alice', answer: { kind: 'declare_blockers', blocks: [a, b].map((blocker) => ({ blocker, attacker: titan })) } } as never), {}, (x) => x.pending?.kind === 'assign_combat_damage');
    expect(t.pending!.player).toBe('alice');
    const u = act(t, { type: 'choose', player: 'alice', answer: { kind: 'assign_combat_damage', assignments: { [titan]: [{ to: { kind: 'permanent', object: b }, amount: 7 }] } } } as never);
    expect(zones(settle(u, {}, (x) => x.step !== 'combat_damage' || x.priority !== null), a, b)).toEqual(['battlefield', 'battlefield']);
  });

  it('Back from the Brink', () => {
    const g = game(['Back from the Brink', ELF, card('Dear', 'Creature — Ox', '{9}', '', { power: '9', toughness: '9' })]);
    const [brink, elf, dear] = [field(g, 'Back from the Brink'), yard(g, 'Two'), yard(g, 'Dear')];
    expect(uses(g, brink)).toEqual([]);
    poolOf(g, { G: 3 });
    const how = uses(g, brink)[0]!;
    const s = settle(act(g, { ...how, costs: { exile: [elf] }, autoTap: true } as never));
    expect([zone(s, elf), coins(s).map((x) => now(s, x).name), spent(s)]).toEqual(['exile', ['Two'], 1]);
    refused(() => act(g, { ...how, costs: { exile: [dear] }, autoTap: true } as never));
    expect(uses(later(g), brink)).toEqual([]);
  });

  it('H.M.S. Bounty, Unlikely Timeship', () => {
    const g = game(['H.M.S. Bounty, Unlikely Timeship', beast('Humpback', 'Whale'), BEAR]);
    const ship = field(g, 'H.M.S. Bounty, Unlikely Timeship');
    plus(g, ship, 50, 'charge');
    const n = hand(g);
    const s = attacking(g, [ship]);
    const t = until(s, 'alice', 'main2');
    expect(hand(t) - n).toBe(1);
    expect(until(t, 'bob', 'upkeep').active).toBe('bob');
    const h = structuredClone(g);
    field(h, 'Humpback');
    const u = settle(until(attacking(h, [ship]), 'alice', 'main2'), calm, (x) => x.step === 'upkeep' && !x.stack.length);
    expect(u.active).toBe('alice');
    // Once a game.
    const again_ = until(u, 'alice', 'main1');
    const v = settle(until(attacking(again_, [ship]), 'alice', 'main2'), calm, (x) => x.step === 'upkeep' && !x.stack.length);
    expect(v.active).toBe('bob');
  });

  it('Agent Maria Hill; Spikeshell Harrier', () => {
    const TEAM = card('Assemble', 'Sorcery', '{0}', 'Teamwork 2\nYou gain 1 life. If this spell was cast using teamwork, you gain 5 life instead.');
    const g = game(['Agent Maria Hill', 'Spikeshell Harrier', TEAM, BEAR]);
    const hill = field(g, 'Agent Maria Hill');
    const id = cardIn(g, 'Assemble', 'hand');
    const n = hand(g);
    const how = casts(g, id).find((a) => JSON.stringify(a).includes('teamwork'))!;
    const s = settle(act(g, { ...how, costs: { crew: [hill] }, autoTap: true } as never));
    expect([counters(s, hill), hand(s) - n]).toEqual([1, 0]);
    const h = three(['Spikeshell Harrier', BEAR]);
    const his = field(h, 'Bear', 'bob');
    const speed = (a: number, b: number, c: number) => {
      const y = structuredClone(h);
      Object.entries({ alice: a, bob: b, carol: c }).forEach(([p, v]) => { (y.players[p]! as unknown as { speed?: number }).speed = v || undefined; });
      const t = say(y, 'Spikeshell Harrier', {}, onto(his)).g;
      return [zone(t, his), (t.players.bob as unknown as { speed?: number }).speed];
    };
    expect([speed(1, 3, 2), speed(3, 3, 0), speed(0, 1, 0)]).toEqual([['hand', 2], ['hand', 3], ['hand', 1]]);
  });

  it('Dimensional Breach', () => {
    const g = game(['Dimensional Breach', BEAR, TITAN, HILLS]);
    const [bear, titan, his] = [field(g, 'Bear'), field(g, 'Titan'), field(g, 'Bear', 'bob')];
    const s = say(g, 'Dimensional Breach').g;
    expect(zones(s, bear, titan, his)).toEqual(['exile', 'exile', 'exile']);
    const t = later(s, first);
    expect(zones(t, bear, titan, his)).toEqual(['exile', 'exile', 'battlefield']);
    const u = until(t, 'alice', 'main1', these(titan));
    expect(zones(u, bear, titan)).toEqual(['exile', 'battlefield']);
    expect(zones(mine(u, first), bear, titan)).toEqual(['battlefield', 'battlefield']);
  });

  it('C.A.M.P.', () => {
    const g = game(['C.A.M.P.', HILLS, BEAR, card('Ruby', 'Creature — Goblin', '{R}', '', { power: '1', toughness: '1' })]);
    const [camp, hills, ruby, bear] = [field(g, 'C.A.M.P.'), field(g, 'Hills'), field(g, 'Ruby'), field(g, 'Bear')];
    g.objects[camp]!.attachedTo = { id: hills, zcc: g.objects[hills]!.zcc } as never;
    const makes = (x: string) => settle(act(g, legalActions(g, 'alice').find((a) => a.type === 'activate_mana' && a.object === hills)!), onto(x));
    const [s, t] = [makes(ruby), makes(bear)];
    expect([counters(s, ruby), tokens(s, 'alice', 'Junk').length]).toEqual([1, 1]);
    expect([counters(t, bear), tokens(t, 'alice', 'Junk').length]).toEqual([1, 0]);
  });

  it('Curse of Leeches // Leeching Lurker', () => {
    const g = three(['Curse of Leeches // Leeching Lurker']);
    const s = say(g, 'Curse of Leeches // Leeching Lurker', at_('bob'));
    expect((s.g.objects[s.id] as unknown as { attachedToPlayer: string }).attachedToPlayer).toBe('bob');
    // Night, and a creature; day again, and on whom she likes.
    const h = structuredClone(s.g);
    (h as unknown as { dayNight: string }).dayNight = 'night';
    const night = later(h);
    expect(now(night, s.id).types).toEqual(['Creature']);
  });
});
