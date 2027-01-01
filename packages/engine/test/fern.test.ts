import { describe, expect, it } from 'vitest';
import type { CardDef } from '@mtg/schema';
import { chars, decidesFor, legalActions, stateFromView, viewFor, type Action, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give } from './helpers.js';
import { CARD, zone, type Kinds } from './printed.js';
import { activate, aim, at, card, counters, dies, enters, game, has, obj, option, owner, refused, say as say_, zones } from './saying.js';
import { beast, blocking, casts, declare, first, free, later, now, pass, plus, SHARE, these, useIts, uses, yard } from './turns.js';
import { calm, field, hand, life, mana, size, until, wear } from './scenes.js';

/** The last nine cards of Commander that weren't automatic: grammar/fern.ts. */
const BEAR = beast('Bear', 'Bear', '{1}{G}');
const TITAN = beast('Titan', 'Giant', '{5}{R}', { power: '7', toughness: '7' });
const WALL = beast('Wall', 'Wall', '{0}', { power: '0', toughness: '8' });
const BOLT = free('Bolt', 'Instant', 'Bolt deals 3 damage to any target.');
const ZIP = free('Zip', 'Instant', 'You gain 1 life.');
const PLAINS = card('Plains', 'Basic Land — Plains', '', '({T}: Add {W}.)');
const FOREST = card('Forest', 'Basic Land — Forest', '', '({T}: Add {G}.)');
const play = (names: (string | CardDef)[], more: object = {}): GameState => game([...names, BEAR, TITAN, WALL, BOLT, ZIP, PLAINS, FOREST], more);
/** That player's turn to do something. */
const hand_ = (g: GameState, who = 'bob') => (g.priority === who || g.stack.length ? g : pass(g));
const say = (g: GameState, name: string, more: object = {}, replies: Kinds = {}, who = 'alice') => {
  mana(g, who);
  return say_(hand_(g, who), name, { autoTap: true, ...more }, { ...calm, ...replies }, 'hand', who);
};
const quiet = (x: GameState) => !x.stack.length && !x.pending;
const choose = (g: GameState, answer: object, player = g.pending!.player) => act(g, { type: 'choose', player, answer } as unknown as Action);
const pool = (g: GameState, mana_: object, who = 'alice') => Object.assign(g.players[who]!.pool, { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0, ...mana_ });

describe("Shaman's Trance", () => {
  const FLARE = card('Flare', 'Instant', '{5}', 'You gain 3 life.\nFlashback {1}');
  it('another player’s flashback is yours, and theirs is shut, this turn', () => {
    const g = play(["Shaman's Trance", FLARE]);
    const [his, hers] = [yard(g, 'Flare', 'bob'), yard(g, 'Flare')];
    mana(g, 'bob');
    expect([casts(g, his).length, casts(hand_(g), his, 'bob').length]).toEqual([0, 1]);
    const s = say(g, "Shaman's Trance").g;
    mana(s, 'bob');
    expect(casts(hand_(s), his, 'bob')).toEqual([]);
    refused(() => act(hand_(s), { type: 'cast', player: 'bob', object: his, autoTap: true } as Action));
    mana(s);
    expect([casts(s, his).length, casts(s, hers).length]).toEqual([1, 1]);
    const t = settle(act(s, casts(s, his)[0]!), calm, quiet);
    expect([life(t, 'alice')[0], zone(t, his), t.objects[his]!.owner]).toEqual([23, 'exile', 'bob']);
    const next = later(s);
    mana(next, 'bob');
    expect(casts(next, his, 'bob')).toHaveLength(1);
  });
  it('lands, if something lets you play them from your graveyard', () => {
    const g = play(["Shaman's Trance", 'Crucible of Worlds']);
    const land = yard(g, 'Forest', 'bob');
    const s = say(g, "Shaman's Trance").g;
    expect(casts(s, land)).toEqual([]);
    field(s, 'Crucible of Worlds');
    const t = settle(act(s, casts(s, land)[0]!), calm, quiet);
    expect([zone(t, land), t.objects[land]!.controller, t.players.alice!.landsPlayedThisTurn]).toEqual(['battlefield', 'alice', 1]);
  });
});

describe('combat', () => {
  const BIRD = beast('Bird', 'Bird', '{0}', { keywords: ['Flying'], oracle_text: 'Flying' });
  it('Camouflage: piles, each to an attacker by chance, where what can block does', () => {
    const g = play(['Camouflage', BIRD]);
    const [bird, bear, wall] = [field(g, 'Bird'), field(g, 'Bear'), field(g, 'Wall', 'bob')];
    refused(() => say(g, 'Camouflage'));
    const d = settle(declare(g, [bird, bear]), calm, (x) => x.step === 'declare_attackers' && quiet(x));
    const s = say(d, 'Camouflage').g;
    const seen = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const x = structuredClone(s);
      (x as { rng: unknown }).rng = seed * 7919;
      const q = settle(x, {}, (y) => y.pending?.kind === 'declare_blockers');
      expect(q.pending).toMatchObject({ piles: true, player: 'bob' });
      const t = choose(q, { kind: 'declare_blockers', blocks: [{ blocker: wall, attacker: bird }] });
      const blocked = Object.entries(t.combat!.attackers).filter(([, a]) => a.blocked).map(([id]) => id);
      expect([[], [bear]]).toContainEqual(blocked);
      seen.add(blocked.join());
    }
    expect([...seen].sort()).toEqual(['', bear].sort());
    const other = settle(declare(later(say(g, 'Zip').g), []), calm, (x) => x.active === 'bob' && x.step === 'main2' && quiet(x));
    expect(other.step).toBe('main2');
  });
  it('Cover of Winter: X of what one creature would deal to you and yours, divided as you say', () => {
    const TRAMPLER = beast('Trampler', 'Beast', '{0}', { power: '7', toughness: '7', oracle_text: 'Trample', keywords: ['Trample'] });
    const g = play(['Cover of Winter', TRAMPLER]);
    const cover = field(g, 'Cover of Winter');
    plus(g, cover, 2, 'age');
    const [titan, trampler, bear, wall] = [field(g, 'Titan', 'bob'), field(g, 'Trampler', 'bob'), field(g, 'Bear'), field(g, 'Wall')];
    const yes: Kinds = { ...calm, ...SHARE, pay: { kind: 'pay', pay: true } as never };
    const his = later(g, yes);
    const alice = { kind: 'player', player: 'alice' };
    // Unblocked: 2 of the 7.
    expect(life(settle(blocking(his, [titan], [], yes, alice), yes, (x) => x.step === 'main2' && quiet(x)), 'alice')).toEqual([15]);
    // Each of two: 2 of it.
    expect(life(settle(blocking(his, [titan, trampler], [], yes, alice), yes, (x) => x.step === 'main2' && quiet(x)), 'alice')).toEqual([10]);
    // Trample: 2 to the Bear and 5 to alice, and 2 of them prevented, wherever she likes.
    const asked: string[][] = [];
    const saying = (says: RegExp): Kinds => ({ ...yes, ...option((p) => (asked.push(p.options), p.options.find((o) => says.test(o))!)) });
    const end = (says: RegExp) => settle(blocking(his, [trampler], [[bear, trampler]], saying(says), alice), saying(says), (x) => x.step === 'main2' && quiet(x));
    const [all, none, one] = [end(/2 of the 5 to you$/), end(/2 of the 2 to Bear$/), end(/1 of the .* and 1 of/)];
    expect(asked[0]).toHaveLength(3);
    expect([life(all, 'alice')[0], zone(all, bear)]).toEqual([17, 'graveyard']);
    expect([life(none, 'alice')[0], zone(none, bear), none.objects[bear]!.damage]).toEqual([15, 'battlefield', 0]);
    expect([life(one, 'alice')[0], zone(one, bear), one.objects[bear]!.damage]).toEqual([16, 'battlefield', 1]);
    // Not what isn't combat damage, nor what is dealt to others.
    expect(life(say(g, 'Bolt', at('alice')).g, 'alice')).toEqual([17]);
    const mine = blocking(g, [bear], [[titan, bear]], yes);
    expect(settle(mine, yes, (x) => x.step === 'main2' && quiet(x)).objects[titan]!.damage).toBe(2);
    expect(wall).toBeDefined();
  });
});

describe('Space Beleren', () => {
  const sector = (g: GameState, id: string) => g.objects[id]!.sector;
  /** Each creature into the sector named for it. */
  const put = (where: Record<string, string>, order: string[] = []): Kinds => ({
    ...calm,
    as_enters: ((p: { object: string }) => (order.push(p.object), { kind: 'as_enters', choice: where[p.object] ?? 'gamma' })) as never,
  });
  it('divides the battlefield, opponents first, for as long as there is one', () => {
    const g = play(['Space Beleren']);
    const [bear, titan, wall] = [field(g, 'Bear'), field(g, 'Titan', 'bob'), field(g, 'Wall', 'bob')];
    const order: string[] = [];
    const where = { [bear]: 'alpha', [titan]: 'alpha', [wall]: 'beta' };
    const { g: s, id } = say(g, 'Space Beleren', {}, put(where, order));
    expect([bear, titan, wall].map((x) => sector(s, x))).toEqual(['alpha', 'alpha', 'beta']);
    expect([new Set(order.slice(0, 2)), order[2]]).toEqual([new Set([titan, wall]), bear]);
    // Only a creature of the same sector blocks it this turn.
    const one = activate(s, id, /Creatures in each sector/, {}, put({}));
    const d = settle(declare(one, [bear], put({})), {}, (x) => x.pending?.kind === 'declare_blockers');
    refused(() => choose(d, { kind: 'declare_blockers', blocks: [{ blocker: wall, attacker: bear }] }));
    expect(choose(d, { kind: 'declare_blockers', blocks: [{ blocker: titan, attacker: bear }] }).combat!.attackers[bear]!.blocked).toBe(true);
    // (Without that it may.)
    const plain = settle(declare(s, [bear], put({})), {}, (x) => x.pending?.kind === 'declare_blockers');
    expect(choose(plain, { kind: 'declare_blockers', blocks: [{ blocker: wall, attacker: bear }] }).combat!.attackers[bear]!.blocked).toBe(true);
    // A new creature is put into one as well; a counter on each of a sector.
    const { g: more, id: new_ } = say(s, 'Bear', {}, put({}));
    expect(sector(more, new_)).toBe('gamma');
    const two = activate(s, id, /Put a \+1/, {}, { ...put({}), ...option(() => 'alpha') });
    expect([bear, titan, wall].map((x) => counters(two, x))).toEqual([1, 1, 0]);
    const back = dies(s, bear, put({}));
    expect([zone(back, bear), sector(back, bear)]).toEqual(['graveyard', undefined]);
    // Gone, and with it the sectors.
    const gone = say(s, 'Bolt', aim(id)).g;
    expect([zone(gone, id), sector(gone, bear), sector(gone, wall)]).toEqual(['graveyard', undefined, undefined]);
  });
  it('destroys all creatures of a sector', () => {
    const g = play(['Space Beleren']);
    const [bear, titan, wall] = [field(g, 'Bear'), field(g, 'Titan', 'bob'), field(g, 'Wall', 'bob')];
    const { g: s, id } = say(g, 'Space Beleren', {}, put({ [bear]: 'alpha', [titan]: 'beta', [wall]: 'beta' }));
    s.objects[id]!.counters.loyalty = 5;
    const t = activate(s, id, /Destroy all/, {}, { ...put({}), ...option(() => 'beta') });
    expect(zones(t, bear, titan, wall, id)).toEqual(['battlefield', 'graveyard', 'graveyard', 'graveyard']);
  });
});

describe('Swirl the Mists', () => {
  const DOOM = free('Doom', 'Instant', 'Destroy target nonblack creature.');
  const KNIGHT = beast('Knight', 'Human Knight', '{W}', { oracle_text: 'Protection from black', keywords: ['Protection'] });
  const RAT = beast('Rat', 'Rat', '{B}');
  const DRAKE = beast('Drake', 'Drake', '{U}');
  const CROWN = free('Crown', 'Enchantment', 'White creatures get +1/+1.');
  const WILLED = card('Willed', 'Instant', '{5}', "You may exile a white card from your hand rather than pay this spell's mana cost.\nYou gain 4 life.");
  const FLICK = free('Flick', 'Instant', 'Destroy target enchantment.');
  const swirl = (g: GameState, color = 'U') => say(g, 'Swirl the Mists', {}, enters({ choice: color })).g;
  it('every color word of permanents and spells is that one', () => {
    const g = play(['Swirl the Mists', DOOM, KNIGHT, RAT, DRAKE, CROWN]);
    const [knight, rat, drake] = [field(g, 'Knight'), field(g, 'Rat'), field(g, 'Drake')];
    field(g, 'Crown');
    refused(() => say(g, 'Doom', aim(rat)));
    expect([size(g, knight), size(g, drake)]).toEqual([[3, 3], [2, 2]]);
    const s = swirl(g);
    expect([size(s, knight), size(s, drake)]).toEqual([[2, 2], [3, 3]]);
    expect(now(s, knight).keywords.map((x) => x.text)).toEqual(['blue']);
    expect(zone(say(s, 'Doom', aim(rat)).g, rat)).toBe('graveyard');
    refused(() => say(s, 'Doom', aim(drake)));
  });
  it('what is cast pays and is read as it is on the stack; not what is in a hand', () => {
    const g = play(['Swirl the Mists', WILLED, DRAKE, KNIGHT]);
    const [blue, white] = [give(g, 'alice', 'Drake', 'hand'), give(g, 'alice', 'Knight', 'hand')];
    const spell = give(g, 'alice', 'Willed', 'hand');
    const alt = (x: GameState) => legalActions(x, 'alice').filter((a) => a.type === 'cast' && a.object === spell && a.alt) as (Action & { costs?: { exile?: string[] } })[];
    pool(g, {});
    expect(alt(g)[0]!.costs!.exile).toEqual([white]);
    const s = swirl(g);
    pool(s, {});
    expect(alt(s)[0]!.costs!.exile).toEqual([blue]);
    expect(life(settle(act(s, alt(s)[0]!), calm, quiet), 'alice')).toEqual([24]);
  });
  it('a spell already cast says something else, and the same as before when it is gone', () => {
    const g = play(['Swirl the Mists', DOOM, RAT, DRAKE, FLICK]);
    const [rat, drake] = [field(g, 'Rat', 'bob'), field(g, 'Drake', 'bob')];
    const s = swirl(g);
    const mists = s.zones.battlefield.find((x) => s.objects[x]!.card === 'Swirl the Mists')!;
    const doom = give(s, 'alice', 'Doom', 'hand');
    const cast = act(s, { type: 'cast', player: 'alice', object: doom, autoTap: true, ...aim(rat) } as Action);
    // In response the Mists are destroyed: the Rat is black again, and not a target any more.
    const flick = give(cast, 'alice', 'Flick', 'hand');
    const t = settle(act(cast, { type: 'cast', player: 'alice', object: flick, ...aim(mists) } as Action), calm, quiet);
    expect(zones(t, mists, rat, drake)).toEqual(['graveyard', 'battlefield', 'battlefield']);
  });
  it('Sleight of Mind: what was done last is what counts (CR 613.7)', () => {
    const g = play(['Swirl the Mists', KNIGHT, 'Sleight of Mind', FLICK]);
    const knight = field(g, 'Knight');
    const words = (x: GameState) => now(x, knight).keywords.map((y) => y.text);
    const sleight = (x: GameState, from: string, to: string) => {
      const n = [from, to];
      return say(x, 'Sleight of Mind', aim(knight), option(() => n.shift()!)).g;
    };
    expect(words(sleight(g, 'black', 'red'))).toEqual(['red']);
    expect(words(swirl(sleight(g, 'black', 'green'), 'R'))).toEqual(['red']);
    const s = sleight(swirl(g, 'R'), 'red', 'green');
    expect(words(s)).toEqual(['green']);
    expect(words(say(s, 'Flick', aim(s.zones.battlefield.find((x) => s.objects[x]!.card === 'Swirl the Mists')!)).g)).toEqual(['black']);
  });
});

it('"Name Sticker" Goblin: mana by a die, unless it comes from a graveyard or exile', () => {
  const RAISE = free('Raise', 'Instant', 'Return target creature card from your graveyard to the battlefield.');
  const g = play(['"Name Sticker" Goblin', RAISE]);
  const made = (x: GameState, was: GameState) => x.players.alice!.pool.R - was.players.alice!.pool.R;
  const goblin = give(g, 'alice', '"Name Sticker" Goblin', 'hand');
  pool(g, { R: 3 });
  const seen = new Set<number>();
  for (let seed = 1; seed <= 12; seed++) {
    const x = { ...structuredClone(g), rng: seed * 104729 } as GameState;
    const s = settle(act(x, { type: 'cast', player: 'alice', object: goblin, autoTap: true } as Action), calm, quiet);
    seen.add(s.players.alice!.pool.R);
  }
  expect([...seen].sort()).toEqual([4, 5, 6]);
  const dead = yard(g, '"Name Sticker" Goblin');
  const s = say(g, 'Raise', aim(dead)).g;
  expect([zone(s, dead), made(s, { players: { alice: { pool: { R: 20 } } } } as never)]).toEqual(['battlefield', 0]);
  for (let i = 0; i < 9; i++) field(g, '"Name Sticker" Goblin');
  pool(g, { R: 3 });
  expect(settle(act(g, { type: 'cast', player: 'alice', object: goblin, autoTap: true } as Action), calm, quiet).players.alice!.pool.R).toBe(0);
});

describe('Equinox', () => {
  const RAIN = free('Rain', 'Instant', 'Destroy target land.');
  const FALL = free('Fall', 'Instant', 'Destroy all lands.');
  const BOON = free('Boon', 'Instant', 'Destroy target land unless its controller pays {1}.');
  it('counters a spell that would destroy a land of yours, and no other', () => {
    const g = play(['Equinox', RAIN, FALL, BOON, 'Darksteel Citadel']);
    const [land, other, his, steel] = [field(g, 'Plains'), field(g, 'Forest'), field(g, 'Forest', 'bob'), field(g, 'Darksteel Citadel')];
    wear(g, 'Equinox', land);
    const response = (name: string, more: object = {}) => {
      mana(g, 'bob');
      const spell = give(g, 'bob', name, 'hand');
      const s = act(hand_(g), { type: 'cast', player: 'bob', object: spell, ...more } as Action);
      return settle(pass(s, 'bob'), calm, (x) => x.priority === 'alice' && !x.pending);
    };
    const counter = (s: GameState) => useIts(s, land, aim((s.stack[0] as { object: string }).object), calm);
    expect(zones(counter(response('Rain', aim(other))), other)).toEqual(['battlefield']);
    expect(zones(counter(response('Fall')), land, other, his)).toEqual(['battlefield', 'battlefield', 'battlefield']);
    expect(zones(counter(response('Rain', aim(his))), his)).toEqual(['graveyard']);
    expect(life(counter(response('Bolt', at('alice'))), 'alice')).toEqual([17]);
    expect(zone(counter(response('Rain', aim(steel))), steel)).toBe('battlefield');
  });
});

describe('Ice Cauldron', () => {
  it('keeps a card and the mana for it', () => {
    const g = play(['Ice Cauldron']);
    const pot = field(g, 'Ice Cauldron');
    const [bear, other] = [give(g, 'alice', 'Bear', 'hand'), give(g, 'alice', 'Bear', 'hand')];
    pool(g, { G: 1, R: 1 });
    const s = activate(g, pot, /You may exile a nonland card/, { x: 2 }, { ...calm, may: { kind: 'may', yes: true }, ...these(bear) });
    expect([zone(s, bear), counters(s, pot, 'charge'), s.objects[pot]!.chosen!.notedMana!.slice().sort()]).toEqual(['exile', 1, ['G', 'R']]);
    expect(uses(s, pot)).toEqual([]);
    const t = until(later(s, calm), 'alice', 'main1');
    pool(t, {});
    const make = legalActions(t, 'alice').find((a) => a.type === 'activate_mana' && a.object === pot)!;
    const u = act(t, make);
    expect(u.players.alice!.restricted!.map((r) => [r.color, r.amount]).sort()).toEqual([['G', 1], ['R', 1]]);
    expect([casts(u, other).length, casts(u, bear).length, counters(u, pot, 'charge')]).toEqual([0, 1, 0]);
    const v = settle(act(u, casts(u, bear)[0]!), calm, quiet);
    expect([zone(v, bear), v.players.alice!.restricted ?? []]).toEqual(['battlefield', []]);
    // The next time nothing is exiled: its mana is for the card that was, and that is gone.
    const ready = until(later(v, calm), 'alice', 'main1');
    pool(ready, { G: 2 });
    const w = activate(ready, pot, /You may exile a nonland card/, { x: 2 }, { ...calm, may: { kind: 'may', yes: false } });
    const again = until(later(w, calm), 'alice', 'main1');
    pool(again, {});
    const x = act(again, legalActions(again, 'alice').find((a) => a.type === 'activate_mana' && a.object === pot)!);
    expect([x.players.alice!.restricted!.map((r) => [r.color, r.amount]), casts(x, other)]).toEqual([[['G', 1], ['G', 1]], []]);
  });
});

describe('Illusionary Mask', () => {
  const cast = (g: GameState, mask: string, mana_: object, x: number, pick: string, seen: string[] = []) => {
    pool(g, mana_);
    return activate(g, mask, /You may choose a creature card/, { x }, { ...calm, choose_objects: ((p: { candidates: string[] }) => (seen.push(...p.candidates), { kind: 'choose_objects', objects: p.candidates.filter((c) => c === pick) })) as never });
  };
  const ENTERS = beast('Enters', 'Elf', '{G}', { power: '5', toughness: '6', oracle_text: 'First strike\nWhen Enters enters, you gain 1 life.', keywords: ['First strike'] });
  it('offers what the mana could have paid for, and casts it face down', () => {
    const g = play(['Illusionary Mask', ENTERS]);
    const mask = field(g, 'Illusionary Mask');
    const [bear, elf, wall, titan] = ['Bear', 'Enters', 'Wall', 'Titan'].map((n) => give(g, 'alice', n, 'hand')) as [string, string, string, string];
    give(g, 'alice', 'Bolt', 'hand');
    const offered = (mana_: object, x: number) => {
      const seen: string[] = [];
      cast(structuredClone(g), mask, mana_, x, '', seen);
      return seen.sort();
    };
    expect(offered({ U: 2 }, 2)).toEqual([wall]);
    expect(offered({ G: 1 }, 1)).toEqual([elf, wall].sort());
    expect(offered({ G: 1, U: 1 }, 2)).toEqual([bear, elf, wall].sort());
    expect(offered({ R: 1, C: 5 }, 6)).toEqual([wall, titan].sort());
    const s = cast(g, mask, { G: 1 }, 1, elf);
    expect([zone(s, elf), s.objects[elf]!.faceDown !== undefined, size(s, elf), life(s, 'alice')]).toEqual(['battlefield', true, [2, 2], [20]]);
    expect(legalActions(s, 'alice').filter((a) => a.type === 'turn_face_up')).toEqual([]);
  });
  it('is turned face up as it would be tapped, dealt damage or assign it', () => {
    const g = play(['Illusionary Mask', ENTERS]);
    const mask = field(g, 'Illusionary Mask');
    const elf = give(g, 'alice', 'Enters', 'hand');
    const s = cast(g, mask, { G: 1 }, 1, elf);
    const up = (x: GameState) => x.objects[elf]!.faceDown === undefined;
    const shot = say(s, 'Bolt', aim(elf)).g;
    expect([up(shot), zone(shot, elf), shot.objects[elf]!.damage]).toEqual([true, 'battlefield', 3]);
    expect(up(say(s, 'Zip').g)).toBe(false);
    // It attacks, and is tapped for that.
    const mine = until(later(s, calm), 'alice', 'main1');
    const d = declare(mine, [elf], calm);
    expect([up(d), d.objects[elf]!.tapped]).toEqual([true, true]);
    // It blocks face down, and is turned up as it deals its damage: 5, in the one combat damage step there is.
    const his = later(s, calm);
    const bear = field(his, 'Bear', 'bob');
    const b = blocking(his, [bear], [[elf, bear]], calm, { kind: 'player', player: 'alice' });
    expect(up(b) || b.step !== 'declare_blockers').toBe(up(b));
    const after = settle(b, calm, (x) => x.step === 'main2' && quiet(x));
    expect([up(after), zone(after, bear), after.objects[elf]!.damage]).toEqual([true, 'graveyard', 2]);
  });
});

describe('Word of Command', () => {
  const ROCK = card('Rock', 'Artifact', '{0}', '{T}: Add {C}{C}{C}.');
  const DRAIN = card('Drain', 'Sorcery', '{1}{R}', 'Drain deals 4 damage to any target. You may draw a card.');
  const BLAZE_ = card('Blaze_', 'Sorcery', '{X}{R}', 'Blaze_ deals X damage to any target.');
  const MOUNTAIN = card('Mountain', 'Basic Land — Mountain', '', '({T}: Add {R}.)');
  const table = () => play(['Word of Command', ROCK, DRAIN, BLAZE_, MOUNTAIN]);
  const command = (g: GameState, pick: string, replies: Kinds = {}, who: string[] = []) =>
    say(g, 'Word of Command', at('bob'), {
      ...these(pick),
      cast_free: ((p: { player: string }, x: GameState) => (who.push(decidesFor(x, p.player)), { kind: 'cast_free', cast: true, targets: [[{ kind: 'player', player: 'bob' }]] })) as never,
      ...replies,
    }).g;
  it('a spell of theirs, cast as you say with their lands, and you decide while it resolves', () => {
    const g = table();
    const lands = [field(g, 'Mountain', 'bob'), field(g, 'Mountain', 'bob')];
    const rock = field(g, 'Rock', 'bob');
    const drain = give(g, 'bob', 'Drain', 'hand');
    give(g, 'bob', 'Zip', 'hand');
    const who: string[] = [];
    const n = hand(g, 'bob');
    const s = command(g, drain, { may: ((p: { player: string }, x: GameState) => (who.push(decidesFor(x, p.player)), { kind: 'may', yes: false })) as never }, who);
    expect([zone(s, drain), life(s, 'alice', 'bob'), hand(s, 'bob')]).toEqual(['graveyard', [20, 16], n - 1]);
    expect([lands.every((l) => s.objects[l]!.tapped), s.objects[rock]!.tapped]).toEqual([true, false]);
    expect([who, s.controlled, s.told]).toEqual([['alice', 'alice'], undefined, undefined]);
  });
  it('not one their lands can’t pay for, whatever else they have', () => {
    const g = table();
    field(g, 'Mountain', 'bob');
    field(g, 'Rock', 'bob');
    const drain = give(g, 'bob', 'Drain', 'hand');
    const s = command(g, drain, { cast_free: { kind: 'cast_free', cast: false } as never });
    expect([zone(s, drain), s.controlled, life(s, 'bob')]).toEqual(['hand', undefined, [20]]);
  });
  it('a permanent of theirs: what is chosen as it enters is your choice, and nothing after that', () => {
    const PRISM = card('Prism', 'Artifact', '{1}', 'As this artifact enters, choose a color.\nWhen this artifact enters, you may draw a card.');
    const g = play(['Word of Command', PRISM]);
    field(g, 'Forest', 'bob');
    const prism = give(g, 'bob', 'Prism', 'hand');
    const who: string[] = [];
    const say_who = (answer: object) => ((p: { player: string }, x: GameState) => (who.push(`${p.player} by ${decidesFor(x, p.player)}`), answer)) as never;
    const s = command(g, prism, { as_enters: say_who({ kind: 'as_enters', choice: 'R' }), may: say_who({ kind: 'may', yes: false }), cast_free: say_who({ kind: 'cast_free', cast: true }) });
    expect([zone(s, prism), owner(s, prism), who]).toEqual(['battlefield', ['bob'], ['bob by alice', 'bob by alice', 'bob by bob']]);
  });
  it('X as you choose; a land only in their own turn', () => {
    const g = table();
    for (let i = 0; i < 4; i++) field(g, 'Mountain', 'bob');
    const blaze = give(g, 'bob', 'Blaze_', 'hand');
    const asked: string[][] = [];
    const s = command(g, blaze, option((p) => (asked.push(p.options), '2')));
    expect([asked, life(s, 'bob')]).toEqual([[['0', '1', '2', '3']], [18]]);
    const land = give(g, 'bob', 'Forest', 'hand');
    expect(zone(command(g, land), land)).toBe('hand');
    const his = command(later(g), land);
    expect([zone(his, land), his.objects[land]!.controller, his.players.bob!.landsPlayedThisTurn]).toEqual(['battlefield', 'bob', 1]);
  });
});

describe('keyword counters that do more than say so (CR 122.1b)', () => {
  it('Emissary of Soulfire: each exalted counter is an instance of exalted', () => {
    const g = play(['Emissary of Soulfire']);
    const [emissary, bear, other] = [field(g, 'Emissary of Soulfire'), field(g, 'Bear'), field(g, 'Bear')];
    g.players.alice!.counters = { energy: 4 };
    const put = (x: GameState) => activate(x, emissary, /exalted counter/, aim(bear), calm);
    const s = put(put(g));
    expect([counters(s, bear, 'exalted'), now(s, bear).keywords.map((x) => x.id)]).toEqual([2, ['exalted', 'exalted']]);
    // Another creature attacks alone: +1/+1 for each.
    expect(size(settle(declare(s, [other], calm), calm, quiet), other)).toEqual([4, 4]);
    expect(size(settle(declare(s, [other, bear], calm), calm, quiet), other)).toEqual([2, 2]);
  });
  it('Rot-Curse Rakshasa: a decayed creature can’t block, and is sacrificed after it attacks', () => {
    const g = play(['Rot-Curse Rakshasa']);
    const [bear, his] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    const card_ = yard(g, 'Rot-Curse Rakshasa');
    mana(g);
    const s = activate(g, card_, /decayed counter/, { x: 2, targets: [[obj(bear), obj(his)]] }, calm);
    expect([counters(s, bear, 'decayed'), counters(s, his, 'decayed')]).toEqual([1, 1]);
    const d = settle(declare(s, [bear], calm), {}, (x) => x.pending?.kind === 'declare_blockers' || x.step === 'combat_damage');
    expect(d.pending?.kind).not.toBe('declare_blockers');
    expect(zone(settle(d, calm, (x) => x.step === 'main2' && quiet(x)), bear)).toBe('graveyard');
  });
  it('Crystalline Giant: a first strike counter gives first strike', () => {
    const g = play(['Crystalline Giant']);
    const giant = field(g, 'Crystalline Giant');
    const found = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      const s = settle({ ...structuredClone(g), rng: seed * 65537 } as GameState, calm, (x) => x.step === 'beginning_of_combat' && quiet(x) && Object.keys(x.objects[giant]!.counters).length > 0);
      const [kind] = Object.keys(s.objects[giant]!.counters);
      found.add(kind!);
      if (kind !== '+1/+1') expect(has(s, giant, kind!)).toBe(true);
    }
    expect(found.has('first_strike')).toBe(true);
  });
});

describe('decayed that something gave (CR 702.147a)', () => {
  it('Ghouls’ Night Out: what it returns can’t block, and is sacrificed after it attacks', () => {
    const g = play(["Ghouls' Night Out"]);
    const [mine, his] = [yard(g, 'Bear'), yard(g, 'Titan', 'bob')];
    const s = say(g, "Ghouls' Night Out").g;
    expect([zone(s, mine), zone(s, his), s.objects[his]!.controller]).toEqual(['battlefield', 'battlefield', 'alice']);
    expect([now(s, mine).rules.has('cant_block'), now(s, his).rules.has('cant_block')]).toEqual([true, true]);
    // (A turn later, as they can attack.)
    const t = until(s, 'main1', 'alice');
    expect(zone(settle(declare(t, [mine], calm), calm, (x) => x.step === 'main2' && quiet(x)), mine)).toBe('graveyard');
  });
});

describe('what a player is shown', () => {
  it('CR 702.26d: what has phased out, and what it is', () => {
    const OUT = free('Out', 'Instant', 'Target creature phases out.');
    const g = play([OUT]);
    const bear = field(g, 'Bear');
    const s = say(g, 'Out', aim(bear)).g;
    expect(s.zones.battlefield).not.toContain(bear);
    for (const who of ['alice', 'bob']) {
      const v = viewFor(s, who);
      expect([v.phasedOut, v.objects[bear]?.card, Boolean(v.cards.Bear)]).toEqual([[bear], 'Bear', true]);
    }
  });
  it('CR 113.7a: the ability of a token that is gone, and what could answer it', () => {
    const CLUE = free('Clue Maker', 'Instant', 'Investigate.');
    const STOP = free('Stop', 'Instant', 'Counter target activated ability from an artifact source.');
    const g = play([CLUE, STOP]);
    const made = say(g, 'Clue Maker').g;
    const clue = made.zones.battlefield.find((id) => made.objects[id]!.token)!;
    give(made, 'bob', 'Stop', 'hand');
    mana(made);
    const s = act(made, { type: 'activate', player: 'alice', object: clue, ability: 0, autoTap: true } as unknown as Action);
    expect(s.objects[clue]).toBeUndefined();
    const t = structuredClone(s);
    t.priority = 'bob';
    const seen = stateFromView(viewFor(t, 'bob'));
    expect(legalActions(seen, 'bob').filter((a) => a.type === 'cast').length).toBe(legalActions(t, 'bob').filter((a) => a.type === 'cast').length);
    expect(legalActions(seen, 'bob').some((a) => a.type === 'cast')).toBe(true);
  });
});
