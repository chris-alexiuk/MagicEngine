import { describe, expect, it } from 'vitest';
import type { CardDef } from '@mtg/schema';
import { legalActions, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { give } from './helpers.js';
import { tokens, zone, type Kinds } from './printed.js';
import { aim, card, counters, game, has, obj, option, say as say_ } from './saying.js';
import { attacking, beast, blocking, bob, declare, first, free, mine, now, plus, yard } from './turns.js';
import { calm, field, hand, life, mana, player, size } from './scenes.js';

/** Playtest cards whose release notes say how they work: grammar/hazel.ts. */
const alice = player('alice');
const BEAR = beast('Bear', 'Bear', '{1}{G}');
const TITAN = beast('Titan', 'Giant', '{5}{R}', { power: '7', toughness: '7' });
const play = (names: (string | CardDef)[], more: object = {}): GameState => game([...names, BEAR, TITAN], more);
const say = (g: GameState, name: string, more: object = {}, replies: Kinds = {}, who = 'alice') => {
  mana(g, who);
  return say_(g, name, { autoTap: true, ...more }, { ...calm, ...replies }, 'hand', who);
};
const named = (g: GameState, name: string) => g.zones.battlefield.filter((id) => g.cards[g.objects[id]!.copyOf?.card ?? g.objects[id]!.card]!.name === name);

describe('the last playtest cards', () => {
  it('Call from the Grave: a creature from a graveyard, and its mana value as damage', () => {
    const g = play(['Call from the Grave']);
    const [mine, his] = [yard(g, 'Bear'), yard(g, 'Titan', 'bob')];
    const seen = new Set<string>();
    for (let seed = 1; seed < 12; seed++) {
      const s = say({ ...structuredClone(g), rng: seed * 65537 } as GameState, 'Call from the Grave').g;
      const back = [mine, his].filter((id) => zone(s, id) === 'battlefield');
      expect(back).toHaveLength(1);
      expect(s.objects[back[0]!]!.controller).toBe('alice');
      expect(life(s, 'alice')[0]).toBe(life(g, 'alice')[0]! - (back[0] === mine ? 2 : 6));
      seen.add(back[0]!);
    }
    expect(seen.size).toBe(2);
    // Nothing there, nothing done.
    const t = say(play(['Call from the Grave']), 'Call from the Grave').g;
    expect(life(t, 'alice')).toEqual(life(g, 'alice'));
  });
  it('Alberix, the Trade Planet: five resources, and two of them for a card', () => {
    const g = play(['Alberix, the Trade Planet']);
    const s = say(g, 'Alberix, the Trade Planet').g;
    expect(s.zones.exile).toHaveLength(5);
    const discard = ((p: { player: string; count: number }, x: GameState) => ({ kind: 'discard', objects: x.zones.hand[p.player]!.slice(0, p.count) })) as never;
    const route = (mode: number) => mine(s, { ...calm, ...first, discard, trigger_targets: { kind: 'trigger_targets', modes: [mode], targets: [] } as never });
    const t = route(0);
    expect([t.zones.exile.length, hand(t)]).toEqual([3, hand(s) + 1 - 1 + 2]);
    expect(route(1).zones.exile).toHaveLength(6);
  });
  it('Bolshack Dragon: what isn’t struck out', () => {
    const RED = card('Red', 'Sorcery', '{R}', 'You gain 1 life.');
    const g = play(['Bolshack Dragon', RED]);
    const dragon = field(g, 'Bolshack Dragon');
    for (let i = 0; i < 3; i++) yard(g, 'Red');
    yard(g, 'Bear');
    expect([has(g, dragon, 'double_strike'), size(g, dragon)[0]]).toEqual([true, 6]);
    expect(size(settle(declare(g, [dragon], calm), calm, (x) => !x.pending), dragon)[0]).toBe(9);
  });
  it('Dairy Cow, Indicate, Gleemox, Can’t Quite Recall', () => {
    const g = play(['Dairy Cow', 'Indicate', 'Gleemox', "Can't Quite Recall"]);
    for (let i = 0; i < 3; i++) field(g, 'Forest');
    const land = field(g, 'Forest', 'bob');
    const s = say(g, 'Dairy Cow').g;
    const [cow] = named(s, 'Dairy Cow');
    const forests = s.zones.battlefield.filter((id) => s.objects[id]!.card === 'Forest' && s.objects[id]!.controller === 'alice').length;
    expect(counters(s, cow!, 'milk')).toBe(5 * forests);
    const t = say(s, 'Indicate', aim(land)).g;
    expect([zone(t, land), t.stack.length]).toEqual(['battlefield', 0]);
    const mox = field(t, 'Gleemox');
    expect(legalActions(t, 'alice').filter((a) => a.type === 'activate_mana' && a.object === mox)).toHaveLength(5);
    expect(say(t, "Can't Quite Recall", { targets: [[alice]] }).g.zones.library.alice).toHaveLength(t.zones.library.alice!.length - 3);
  });
  it('Fludge, Gunk Guardian: Gunk in their library, that is no token and cycles', () => {
    const SLUG = free('Slug', 'Creature — Slug', '', { power: '1', toughness: '1' });
    const g = play(['Fludge, Gunk Guardian', SLUG]);
    field(g, 'Fludge, Gunk Guardian');
    const s = say(g, 'Slug').g;
    const gunk = s.zones.library.bob!.filter((id) => s.cards[s.objects[id]!.card]!.name === 'Gunk');
    expect([gunk.length, s.zones.library.bob!.length - g.zones.library.bob!.length, s.zones.library.alice!.length]).toEqual([3, 3, g.zones.library.alice!.length]);
    expect(gunk.map((id) => [s.objects[id]!.owner, Boolean(s.objects[id]!.token)])).toEqual(gunk.map(() => ['bob', false]));
  });
  it('Map to Lorthos’s Temple: three objectives, each checked off once', () => {
    const g = play(["Map to Lorthos's Temple", free('Rock', 'Artifact'), free('Fish', 'Creature — Merfolk', '', { power: '1', toughness: '1' }), free('Zip', 'Instant', 'You gain 1 life.')]);
    const map = field(g, "Map to Lorthos's Temple");
    const checked = (x: GameState) => x.objects[map]!.chosen?.notedTypes ?? [];
    let s = say(g, 'Rock').g;
    s = say(s, 'Rock').g;
    expect(checked(s)).toEqual(['Diving Gear']);
    s = say(s, 'Zip').g;
    expect([checked(s), zone(s, map)]).toEqual([['Diving Gear', 'Ritual'], 'battlefield']);
    s = say(s, 'Fish').g;
    expect(zone(s, map)).toBe('graveyard');
    expect(tokens(s, 'alice', 'Lorthos, the Tidemaker')).toHaveLength(1);
  });
  it('Snap Judgment: the game decides the match', () => {
    const g = play(['Snap Judgment']);
    expect(g.matchRides).toBeFalsy();
    expect(say(g, 'Snap Judgment').g.matchRides).toBe(true);
  });
  it('Two by Four: a base size that later effects overwrite, and others add to', () => {
    const SHRINK = free('Shrink', 'Instant', 'Target creature has base power and toughness 1/1 until end of turn.');
    const g = play(['Two by Four', SHRINK]);
    const bear = field(g, 'Bear');
    plus(g, bear, 1);
    const both = { modes: [0, 1], targets: [[obj(bear)], [obj(bear)]] };
    const s = say(say(g, 'Shrink', aim(bear)).g, 'Two by Four', both).g;
    expect(size(s, bear)).toEqual([5, 5]);
    expect(size(say(s, 'Shrink', aim(bear)).g, bear)).toEqual([2, 2]);
    const t = say(g, 'Two by Four', { modes: [1], targets: [[obj(bear)]] }).g;
    expect(size(t, bear)).toEqual([3, 5]);
    expect(now(t, bear).basePower).toBe(2);
  });
  it('Vuzzle Spaceship: damage takes its counters, and they its abilities', () => {
    const PING = free('Ping', 'Instant', 'Ping deals 1 damage to any target.');
    const g = play(['Vuzzle Spaceship', PING]);
    const s = say(g, 'Vuzzle Spaceship').g;
    const [ship] = named(s, 'Vuzzle Spaceship');
    expect([size(s, ship!), has(s, ship!, 'flying')]).toEqual([[6, 6], true]);
    const t = say(s, 'Ping', aim(ship!)).g;
    expect([size(t, ship!), has(t, ship!, 'flying'), t.objects[ship!]!.damage]).toEqual([[5, 5], false, 0]);
    t.objects[ship!]!.sick = false;
    const fired = attacking(structuredClone(t), [ship!], { ...calm, trigger_targets: { kind: 'trigger_targets', targets: [[bob]] } as never });
    expect(life(fired, 'bob')[0]).toBe(life(t, 'bob')[0]! - 1);
  });
  it('Who’s That Praetor?: one of six, chosen as it is cast', () => {
    const g = play(["Who's That Praetor?"]);
    const made = new Set<string>();
    for (let seed = 1; seed < 20; seed++) {
      const s = say({ ...structuredClone(g), rng: seed * 65537 } as GameState, "Who's That Praetor?").g;
      const t = s.zones.battlefield.filter((id) => s.objects[id]!.token);
      expect(t.length).toBeGreaterThan(0);
      made.add(now(s, t[0]!).name);
    }
    expect(made.size).toBeGreaterThan(3);
  });
  it('Wormhole Warp: a nonland card of their sideboard, for them to cast', () => {
    const g = play(['Wormhole Warp']);
    const titan = field(g, 'Titan', 'bob');
    const [land, bear] = [give(g, 'bob', 'Forest', 'hand'), give(g, 'bob', 'Bear', 'hand')];
    g.zones.hand.bob = g.zones.hand.bob!.filter((id) => id !== land && id !== bear);
    g.zones.outside = { ...(g.zones.outside ?? {}), bob: [land, bear] };
    for (const id of [land, bear]) Object.assign(g.objects[id]!, { zone: 'outside' });
    const s = say(g, 'Wormhole Warp', aim(titan), { cast_free: { kind: 'cast_free', cast: true } as never }).g;
    expect([zone(s, titan), zone(s, bear), s.objects[bear]!.controller, zone(s, land)]).toEqual(['exile', 'battlefield', 'bob', 'outside']);
  });
});

describe('learning (CR 701.48a)', () => {
  const LEARN = free('Study', 'Sorcery', 'Learn.');
  const TEXT = free('Textbook', 'Sorcery — Lesson', 'You gain 1 life.');
  const NOTE = free('Notes', 'Sorcery', 'You gain 2 life.');
  const at = (extra: object = {}) => game([LEARN, TEXT, NOTE, BEAR], extra);
  const may = (yes: boolean): Kinds => ({ may: { kind: 'may', yes }, discard: ((p: { player: string; count: number }, x: GameState) => ({ kind: 'discard', objects: x.zones.hand[p.player]!.slice(0, p.count) })) as never });
  const held = (g: GameState) => g.zones.hand.alice!.map((id) => g.cards[g.objects[id]!.card]!.name);
  const aside = (g: GameState) => void (g.players.alice!.outside = ['Textbook', 'Notes']);
  it('a Lesson from outside the game for whoever discards nothing', () => {
    const g = at();
    aside(g);
    const s = say(g, 'Study', {}, { ...may(false), ...option((p) => p.options.find((o) => o === 'Textbook')!) }).g;
    expect([held(s).filter((n) => n === 'Textbook').length - held(g).filter((n) => n === 'Textbook').length, s.players.alice!.outside]).toEqual([1, ['Notes']]);
  });
  it('a card for a card, and then no Lesson', () => {
    const g = at();
    aside(g);
    const s = say(g, 'Study', {}, may(true)).g;
    expect([s.players.alice!.outside, s.zones.library.alice!.length]).toEqual([['Textbook', 'Notes'], g.zones.library.alice!.length - 1]);
  });
  it('without any Lessons nothing is asked', () => {
    const g = at();
    expect(hand(say(g, 'Study', {}, may(false)).g)).toBe(hand(g) - 1);
  });
});

describe('miracle (CR 702.94a)', () => {
  const WONDER = card('Wonder', 'Sorcery', '{6}{W}', 'You gain 7 life.\nMiracle {W}');
  const PEEK = free('Peek', 'Instant', 'Draw a card.');
  const drawn = (way: 'reveal' | 'keep') => {
    const g = play([WONDER, PEEK]);
    g.zones.library.alice!.unshift(g.zones.library.alice!.splice(g.zones.library.alice!.findIndex((id) => g.objects[id]!.card === 'Wonder'), 1)[0]!);
    g.turnLog = { ...g.turnLog, drawn: {} } as never;
    return say(g, 'Peek', {}, { ...option((p) => p.options.find((o) => o.toLowerCase().startsWith(way))!), cast_free: { kind: 'cast_free', cast: true } as never });
  };
  it('is revealed only if its player says so', () => {
    const kept = drawn('keep').g;
    expect([life(kept, 'alice')[0], kept.stack.length]).toEqual([20, 0]);
    expect(life(drawn('reveal').g, 'alice')[0]).toBe(27);
  });
});

describe('found by random games', () => {
  it('an Aura that falls off gives its creature back at once (CR 704.3, 613.1b)', () => {
    const STEAL = free('Steal', 'Enchantment — Aura', 'Enchant creature\nYou control enchanted creature.');
    const SAFE = free('Safe', 'Instant', 'Target creature gains protection from blue until end of turn.');
    const g = play([{ ...STEAL, faces: [{ ...STEAL.faces[0]!, colors: ['U'] }] }, SAFE]);
    const bear = field(g, 'Bear', 'bob');
    const s = say(g, 'Steal', aim(bear)).g;
    expect(s.objects[bear]!.controller).toBe('alice');
    const t = say(s, 'Safe', aim(bear)).g;
    expect([named(t, 'Steal'), t.objects[bear]!.controller]).toEqual([[], 'bob']);
  });
  it('a double striker whose blocker is dead may still hit as though it weren’t blocked (CR 510.1c)', () => {
    const SNEAK = free('Sneak', 'Creature — Rogue', "Double strike\nYou may have Sneak assign its combat damage as though it weren't blocked.", { power: '3', toughness: '3' });
    const g = play([SNEAK]);
    const [sneak, bear] = [field(g, 'Sneak'), field(g, 'Bear', 'bob')];
    const asked: unknown[] = [];
    const hits = (second: 'suggested' | 'nobody'): Kinds => ({
      ...calm,
      assign_combat_damage: ((p: { choices: { suggested: unknown[]; blockers: string[] }[] }) => {
        asked.push(p.choices[0]!.blockers.length);
        return { kind: 'assign_combat_damage', assignments: { [sneak]: p.choices[0]!.blockers.length ? p.choices[0]!.suggested : second === 'nobody' ? [] : p.choices[0]!.suggested } };
      }) as never,
    });
    const after = (second: 'suggested' | 'nobody') => settle(blocking(g, [sneak], [[bear, sneak]], hits(second)), hits(second), (x) => x.step === 'main2' && !x.pending);
    expect(life(after('suggested'), 'bob')[0]).toBe(life(g, 'bob')[0]! - 3);
    expect(life(after('nobody'), 'bob')[0]).toBe(life(g, 'bob')[0]);
    expect(asked).toEqual([1, 0, 1, 0]);
  });
});
