import { describe, expect, it } from 'vitest';
import type { Action, GameState } from '../src/index.js';
import { act, give, illegal } from './helpers.js';
import { on, settle, vanilla } from './cedh.js';
import { cast, DISCARD, free, game, tap, tokens, use, zone, type Kinds } from './printed.js';

/** How many counters: those it had, what else it enters with, and what was put there this turn (CR 122), as printed. */
const calm: Kinds = { ...DISCARD, declare_attackers: { kind: 'declare_attackers', attacks: [] }, declare_blockers: { kind: 'declare_blockers', blocks: [] } };
const until = (g: GameState, player: string, step: string, replies: Kinds = {}): GameState => settle(g, { ...calm, ...replies }, (x) => x.active === player && x.step === step && !x.pending && !x.stack.length);
const spell = (g: GameState, name: string, more: object = {}, replies: Kinds = {}) => settle(cast(g, 'alice', give(g, 'alice', name, 'hand'), more), replies);
const plus = (g: GameState, id: string) => g.objects[id]!.counters['+1/+1'] ?? 0;
const aim = (...ids: string[]): Kinds => ({ trigger_targets: { kind: 'trigger_targets', targets: [ids.map(on)] } as never });
const KILL = vanilla('Kill', 'Instant', '{0}', 'Destroy target permanent.');
const MARK = vanilla('Mark', 'Instant', '{0}', 'Put a +1/+1 counter on target creature.');

describe('counters it had (CR 603.10a)', () => {
  it('Yuna: as many as it had, of any kind; nothing for one without', () => {
    let g = game(['Yuna, Grand Summoner', KILL]);
    give(g, 'alice', 'Yuna, Grand Summoner', 'battlefield');
    const [bear, cat, ogre] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Cat', 'battlefield'), give(g, 'alice', 'Ogre', 'battlefield')];
    g.objects[bear]!.counters = { '+1/+1': 2, charge: 1 };
    g = spell(g, 'Kill', { targets: [[on(bear)]] }, { ...aim(ogre), may: { kind: 'may', yes: true } });
    expect(plus(g, ogre)).toBe(3);
    g = spell(g, 'Kill', { targets: [[on(cat)]] });
    expect(plus(g, ogre)).toBe(3);
  });

  it('Felisa: a tapped Inkling for each; Host of the Hereafter: the counters themselves', () => {
    let g = game(['Felisa, Fang of Silverquill', 'Host of the Hereafter', KILL]);
    give(g, 'alice', 'Felisa, Fang of Silverquill', 'battlefield');
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    g.objects[bear]!.counters = { '+1/+1': 1, flying: 1 };
    g = spell(g, 'Kill', { targets: [[on(bear)]] });
    expect(tokens(g, 'alice', 'Inkling').map((t) => g.objects[t]!.tapped)).toEqual([true, true]);
    let h = game(['Host of the Hereafter', KILL]);
    give(h, 'alice', 'Host of the Hereafter', 'battlefield');
    const [cat, ogre] = [give(h, 'alice', 'Cat', 'battlefield'), give(h, 'alice', 'Ogre', 'battlefield')];
    h.objects[cat]!.counters = { '+1/+1': 1, flying: 1 };
    h = spell(h, 'Kill', { targets: [[on(cat)]] }, aim(ogre));
    expect(h.objects[ogre]!.counters).toMatchObject({ '+1/+1': 1, flying: 1 });
  });

  it('Oft-Nabbed Goat: its owner draws that many, each other player loses that much', () => {
    let g = game(['Oft-Nabbed Goat', KILL], { players: 3 });
    const goat = give(g, 'alice', 'Oft-Nabbed Goat', 'battlefield');
    g.objects[goat]!.counters = { '-1/-1': 2 };
    const kill = give(g, 'alice', 'Kill', 'hand');
    const hand = g.zones.hand.alice!.length;
    g = settle(cast(g, 'alice', kill, { targets: [[on(goat)]] }));
    expect(g.zones.hand.alice!.length).toBe(hand - 1 + 2);
    expect(['alice', 'bob', 'carol'].map((p) => g.players[p]!.life)).toEqual([20, 18, 18]);
  });

  it('Bounty Board: the opponents of its controller', () => {
    let g = game(['Bounty Board', KILL], { players: 3 });
    give(g, 'alice', 'Bounty Board', 'battlefield');
    const ogre = give(g, 'bob', 'Ogre', 'battlefield');
    g.objects[ogre]!.counters = { bounty: 1 };
    g = spell(g, 'Kill', { targets: [[on(ogre)]] });
    expect(['alice', 'bob', 'carol'].map((p) => g.players[p]!.life)).toEqual([22, 20, 22]);
  });
});

describe('what else it enters with (CR 614.1c)', () => {
  it('Coin of Mastery: one for each mana from an artifact', () => {
    let g = game(['Coin of Mastery']);
    give(g, 'alice', 'Coin of Mastery', 'battlefield');
    for (let i = 0; i < 2; i++) g = spell(g, 'Treasure Maker');
    const [one, two] = tokens(g, 'alice', 'Treasure');
    g = tap(g, 'alice', one!, { choice: 'G' });
    g = tap(g, 'alice', two!, { choice: 'G' });
    const bear = give(g, 'alice', 'Bear', 'hand');
    g = settle(cast(g, 'alice', bear));
    expect(plus(g, bear)).toBe(2);
    // Without any artifact mana, none.
    g.players.alice!.pool.G = 2;
    const other = give(g, 'alice', 'Bear', 'hand');
    g = settle(cast(g, 'alice', other));
    expect(plus(g, other)).toBe(0);
  });

  it('Thunderous Velocipede: one, or three for mana value 5 and more; not theirs', () => {
    let g = game(['Thunderous Velocipede', vanilla('Free Bear', 'Creature — Bear', '{0}', '', { power: '2', toughness: '2' }), vanilla('Reanimate All', 'Sorcery', '{0}', 'Return all creature cards from all graveyards to the battlefield under their owners’ control.'.replace('’', "'"))]);
    give(g, 'alice', 'Thunderous Velocipede', 'battlefield');
    const all = [give(g, 'alice', 'Cat', 'graveyard'), give(g, 'alice', 'Giant', 'graveyard'), give(g, 'bob', 'Bear', 'graveyard')];
    g = spell(g, 'Reanimate All');
    expect(all.map((x) => [zone(g, x), plus(g, x)])).toEqual([['battlefield', 1], ['battlefield', 3], ['battlefield', 0]]);
  });

  it('Vampire Socialite: only once an opponent has lost life; Zameck Guildmage: only this turn', () => {
    const VAMP = vanilla('Vamp', 'Creature — Vampire', '{0}', '', { power: '1', toughness: '1' });
    let g = game(['Vampire Socialite', 'Zameck Guildmage', VAMP]);
    give(g, 'alice', 'Vampire Socialite', 'battlefield');
    const enter = () => {
      const v = give(g, 'alice', 'Vamp', 'hand');
      g = settle(cast(g, 'alice', v));
      return plus(g, v);
    };
    expect(enter()).toBe(0);
    g = spell(g, 'Pain', { targets: [[{ kind: 'player', player: 'bob' }]] });
    expect(enter()).toBe(1);
    const mage = give(g, 'alice', 'Zameck Guildmage', 'battlefield');
    Object.assign(g.players.alice!.pool, { G: 1, U: 1 });
    g = settle(use(g, 'alice', mage, /This turn, each creature/));
    expect(enter()).toBe(2);
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1');
    expect(enter()).toBe(0);
  });
});

describe('counters put this turn', () => {
  it('Lasting Tarfire: you put one on a creature, whoever’s; not on another permanent', () => {
    for (const [first, hurt] of [[true, 2], [false, 0]] as const) {
      let g = game(['Lasting Tarfire', MARK]);
      give(g, 'alice', 'Lasting Tarfire', 'battlefield');
      const ogre = give(g, 'bob', 'Ogre', 'battlefield');
      if (first) g = spell(g, 'Mark', { targets: [[on(ogre)]] });
      g = until(g, 'bob', 'upkeep');
      expect(g.players.bob!.life).toBe(20 - hurt);
    }
  });

  it('Wakka: a counter put on him by anyone', () => {
    for (const on_ of ['wakka', 'bear'] as const) {
      let g = game(['Wakka, Devoted Guardian', MARK]);
      const [wakka, bear, cat] = [give(g, 'alice', 'Wakka, Devoted Guardian', 'battlefield'), give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Cat', 'battlefield')];
      const mark = give(g, 'bob', 'Mark', 'hand');
      // Bob answers with it.
      g = act(cast(g, 'alice', give(g, 'alice', 'Free Draw', 'hand')), { type: 'pass', player: 'alice' } as Action);
      g = settle(cast(g, 'bob', mark, { targets: [[on(on_ === 'wakka' ? wakka : bear)]] }));
      g = until(g, 'bob', 'upkeep', aim(bear));
      expect(plus(g, cat)).toBe(on_ === 'wakka' ? 1 : 0);
    }
  });
});

describe('so many, and then something happens (CR 603.8)', () => {
  it('Mazemind Tome: exiled at the fourth page counter, for 4 life', () => {
    let g = game(['Mazemind Tome']);
    const tome = give(g, 'alice', 'Mazemind Tome', 'battlefield');
    g.objects[tome]!.counters = { page: 3 };
    g.players.alice!.pool.C = 2;
    g = settle(use(g, 'alice', tome, /Draw a card/));
    expect([zone(g, tome), g.players.alice!.life]).toEqual(['exile', 24]);
  });

  it('Incremental Growth: three different creatures', () => {
    let g = game([free('Incremental Growth')]);
    const [a, b, c] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Cat', 'battlefield'), give(g, 'bob', 'Ogre', 'battlefield')];
    const spellCard = give(g, 'alice', 'Incremental Growth', 'hand');
    expect(illegal(g, { type: 'cast', player: 'alice', object: spellCard, targets: [[on(a)], [on(b)], [on(a)]] } as Action)).toBeTruthy();
    g = settle(cast(g, 'alice', spellCard, { targets: [[on(a)], [on(b)], [on(c)]] }));
    expect([a, b, c].map((x) => plus(g, x))).toEqual([1, 2, 3]);
  });

  it('Suspend: a token is gone, a card comes back in two turns, with haste', () => {
    let g = game([free('Suspend')]);
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    g = spell(g, 'Suspend', { targets: [[on(bear)]] });
    expect(g.objects[bear]).toMatchObject({ zone: 'exile', counters: { time: 2 } });
    const yes: Kinds = { cast_free: { kind: 'cast_free', cast: true } };
    g = until(until(g, 'bob', 'upkeep', yes), 'alice', 'main1', yes);
    expect(g.objects[bear]).toMatchObject({ zone: 'exile', counters: { time: 1 } });
    g = until(until(g, 'bob', 'upkeep', yes), 'alice', 'main1', yes);
    expect(zone(g, bear)).toBe('battlefield');
  });
});
