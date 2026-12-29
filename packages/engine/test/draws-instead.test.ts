import { describe, expect, it } from 'vitest';
import type { GameState, PlayerId } from '../src/index.js';
import { act, give, toStep } from './helpers.js';
import { on, settle, vanilla } from './cedh.js';
import { cast, game, lands, onTop, tokens, use, yes, zone, type Kinds } from './printed.js';

/** Something else instead of a draw (CR 121.6, 614.11), as printed (one-by-one-cards.json). */
const at = (player: string) => ({ kind: 'player', player }) as never;
const hand = (g: GameState, player: PlayerId) => g.zones.hand[player]!.length;
const FIRST: Kinds = { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, Math.max(1, (p as { min: number }).min)) }) };
const option = (says: RegExp): Kinds => ({ choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options.find((x) => says.test(x))! }) });
const TWO = vanilla('Two Cards', 'Sorcery', '{0}', 'Draw two cards.');
const REFLECTION = vanilla('Thinking Twice', 'Enchantment', '{0}', 'If you would draw a card, draw two cards instead.');
const DREDGER = vanilla('Dredger', 'Creature — Zombie', '{5}', 'Dredge 2');
const CONNIVER = vanilla('Conniver', 'Creature — Human', '{0}', 'When Conniver enters, it connives.');
/** `player`'s next turn, at its draw step or just past it, with the questions answered. */
const throughDraw = (g: GameState, player: PlayerId, replies: Kinds = {}): GameState => settle(toStep(g, 'upkeep', player), replies, (s) => s.step === 'main1' && s.active === player && !s.pending && !s.stack.length);

describe('a draw replaced', () => {
  it('Underrealm Lich: each of two cards, and the draw of the draw step', () => {
    let g = game(['Underrealm Lich', TWO]);
    give(g, 'alice', 'Underrealm Lich', 'battlefield');
    const top = onTop(g, 'alice', 'Bear', 'Rock', 'Giant', 'Elf', 'Cat', 'Ogre');
    const drawn = g.turnLog.drawn?.alice ?? 0;
    g = settle(cast(g, 'alice', give(g, 'alice', 'Two Cards', 'hand')), FIRST);
    expect(top.map((x) => zone(g, x))).toEqual(['hand', 'graveyard', 'graveyard', 'hand', 'graveyard', 'graveyard']);
    // Nothing was drawn (CR 121.6b).
    expect(g.turnLog.drawn?.alice ?? 0).toBe(drawn);
    const next = onTop(g, 'alice', 'Bear', 'Rock', 'Giant');
    g = throughDraw(g, 'alice', FIRST);
    expect(next.map((x) => zone(g, x))).toEqual(['hand', 'graveyard', 'graveyard']);
    expect(g.active).toBe('alice');
    expect(g.priority).toBe('alice');
  });

  it('two cards for one first, then each of them replaced (CR 616.1)', () => {
    let g = game(['Underrealm Lich', REFLECTION]);
    give(g, 'alice', 'Underrealm Lich', 'battlefield');
    give(g, 'alice', 'Thinking Twice', 'battlefield');
    onTop(g, 'alice', 'Bear', 'Rock', 'Giant', 'Elf', 'Cat', 'Ogre');
    const before = g.zones.library.alice!.length;
    g = settle(cast(g, 'alice', give(g, 'alice', 'Insight', 'hand')), FIRST);
    expect(before - g.zones.library.alice!.length).toBe(6);
  });

  it('or a dredge instead of either: the one who draws chooses', () => {
    let g = game(['Underrealm Lich', DREDGER]);
    give(g, 'alice', 'Underrealm Lich', 'battlefield');
    const dredger = give(g, 'alice', 'Dredger', 'graveyard');
    const top = onTop(g, 'alice', 'Bear', 'Rock', 'Giant');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Insight', 'hand')), option(/^Dredge/));
    expect(zone(g, dredger)).toBe('hand');
    expect(top.map((x) => zone(g, x))).toEqual(['graveyard', 'graveyard', 'library']);
  });

  it('while conniving: what came instead, then the discard', () => {
    let g = game(['Underrealm Lich', CONNIVER]);
    give(g, 'alice', 'Underrealm Lich', 'battlefield');
    const top = onTop(g, 'alice', 'Bear', 'Rock', 'Giant');
    const held = give(g, 'alice', 'Conniver', 'hand');
    g = settle(cast(g, 'alice', held), { ...FIRST, discard: { kind: 'discard', objects: [top[0]!] } as never });
    expect(zone(g, top[0]!)).toBe('graveyard');
    expect(g.objects[held]!.counters['+1/+1']).toBe(1);
  });

  it('Abundance: only if you like, and a card of the kind you chose', () => {
    let g = game(['Abundance']);
    give(g, 'alice', 'Abundance', 'battlefield');
    const top = onTop(g, 'alice', 'Bear', 'Rock', 'Forest', 'Elf');
    const kept = g;
    g = settle(cast(g, 'alice', give(g, 'alice', 'Insight', 'hand')), { ...option(/^Land$|you may/), choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates }) });
    expect(zone(g, top[2]!)).toBe('hand');
    expect([zone(g, top[0]!), zone(g, top[1]!)]).toEqual(['library', 'library']);
    expect(g.zones.library.alice!.slice(-2).sort()).toEqual([top[0], top[1]].sort());
    expect(g.zones.library.alice![0]).toBe(top[3]);
    const h = settle(cast(kept, 'alice', kept.zones.hand.alice!.at(-1)!), option(/^Draw a card$/));
    expect(zone(h, top[0]!)).toBe('hand');
  });

  it('Blood Scrivener: only with no cards in hand, and its own two aren’t replaced again (CR 614.5)', () => {
    let g = game(['Blood Scrivener', TWO]);
    give(g, 'alice', 'Blood Scrivener', 'battlefield');
    g.zones.hand.alice = [];
    const life = g.players.alice!.life;
    // Two cards: the first draw finds an empty hand and becomes two; the second doesn't.
    g = settle(cast(g, 'alice', give(g, 'alice', 'Two Cards', 'hand')));
    expect(hand(g, 'alice')).toBe(3);
    expect(g.players.alice!.life).toBe(life - 1);
  });

  it('Hullbreacher: not the first in their own draw step; the Treasure is yours', () => {
    let g = game(['Hullbreacher', TWO]);
    give(g, 'alice', 'Hullbreacher', 'battlefield');
    const before = hand(g, 'bob');
    g = throughDraw(g, 'bob');
    expect(hand(g, 'bob')).toBe(before + 1);
    expect(tokens(g, 'alice', 'Treasure')).toHaveLength(0);
    g = settle(cast(g, 'bob', give(g, 'bob', 'Two Cards', 'hand')));
    expect(hand(g, 'bob')).toBe(before + 1);
    expect(tokens(g, 'alice', 'Treasure')).toHaveLength(2);
  });

  it('Chains of Mephistopheles: a card for a card, or one milled', () => {
    let g = game(['Chains of Mephistopheles']);
    give(g, 'bob', 'Chains of Mephistopheles', 'battlefield');
    g.zones.hand.alice = [];
    const [held, top, under] = [give(g, 'alice', 'Bear', 'hand'), ...onTop(g, 'alice', 'Rock', 'Giant')];
    g = settle(cast(g, 'alice', give(g, 'alice', 'Insight', 'hand')));
    expect([zone(g, held), zone(g, top!)]).toEqual(['graveyard', 'hand']);
    g.zones.hand.alice = [];
    g = settle(cast(g, 'alice', give(g, 'alice', 'Insight', 'hand')));
    expect(zone(g, under!)).toBe('graveyard');
  });

  it('Possessed Portal: nobody draws', () => {
    let g = toStep(game(['Possessed Portal', TWO]), 'upkeep', 'bob');
    give(g, 'alice', 'Possessed Portal', 'battlefield');
    const before = hand(g, 'bob');
    g = settle(g, {}, (x) => x.step === 'main1');
    g = settle(cast(g, 'bob', give(g, 'bob', 'Two Cards', 'hand')));
    expect(hand(g, 'bob')).toBe(before);
  });

  it('Out of the Tombs: a creature from the graveyard while the library is empty, and the loss without one', () => {
    let g = game(['Out of the Tombs']);
    give(g, 'alice', 'Out of the Tombs', 'battlefield');
    const bear = give(g, 'alice', 'Bear', 'graveyard');
    g.zones.library.alice = [];
    g = settle(cast(g, 'alice', give(g, 'alice', 'Insight', 'hand')), FIRST);
    expect(zone(g, bear)).toBe('battlefield');
    expect(g.over).toBe(false);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Insight', 'hand')), FIRST, (s) => s.over);
    expect(g.players.alice!.lost).toBe(true);
  });

  it('Words of War: the next one, at the target chosen when it was activated', () => {
    let g = game(['Words of War', TWO]);
    const words = give(g, 'alice', 'Words of War', 'battlefield');
    g.players.alice!.pool.C = 1;
    g = settle(use(g, 'alice', words, /next time you would draw/, { targets: [[at('bob')]] }));
    const [life, before] = [g.players.bob!.life, hand(g, 'alice')];
    g = settle(cast(g, 'alice', give(g, 'alice', 'Two Cards', 'hand')));
    expect(g.players.bob!.life).toBe(life - 2);
    expect(hand(g, 'alice')).toBe(before + 1);
  });

  it('Urabrask, Heretic Praetor: theirs is exiled, to be played this turn', () => {
    let g = game(['Urabrask, Heretic Praetor']);
    give(g, 'alice', 'Urabrask, Heretic Praetor', 'battlefield');
    const [land] = onTop(g, 'bob', 'Forest');
    const before = hand(g, 'bob');
    g = throughDraw(g, 'bob', yes);
    expect(zone(g, land!)).toBe('exile');
    expect(hand(g, 'bob')).toBe(before);
    g = act(g, { type: 'play_land', player: 'bob', object: land! } as never);
    expect(zone(g, land!)).toBe('battlefield');
  });
});
