import { describe, expect, it } from 'vitest';
import type { GameState, PlayerId } from '../src/index.js';
import { act, give, toStep } from './helpers.js';
import { on, settle } from './cedh.js';
import { cast, free, game, hit, lands, onTop, pickNamed, tokens, use, yes, zone, type Kinds } from './printed.js';

/** Of the most played cards, those that were the last of theirs to be read, as printed (one-by-one-cards.json). */
const at = (player: string) => ({ kind: 'player', player }) as never;
const counters = (g: GameState, id: string) => g.objects[id]!.counters;
const mine = (g: GameState, player: PlayerId) => g.zones.battlefield.filter((x) => g.objects[x]!.controller === player);
const nextUpkeep = (g: GameState, player: PlayerId): GameState => {
  let s = toStep(g, 'end');
  while (s.step === 'end') s = act(s, { type: 'pass', player: s.priority! });
  return toStep(s, 'upkeep', player);
};
const options: string[] = [];
/** Takes the option that says this, and notes who was asked. */
const option = (says: RegExp): Kinds['choose_option'] => (p) => {
  options.push((p as { player: string }).player);
  return { kind: 'choose_option', choice: (p as { options: string[] }).options.find((x) => says.test(x))! };
};

describe('piles, halves and choices that are somebody else’s', () => {
  it('Liliana of the Veil: you make the piles, they choose the one they lose', () => {
    let g = game(['Liliana of the Veil']);
    const liliana = give(g, 'alice', 'Liliana of the Veil', 'battlefield');
    counters(g, liliana).loyalty = 6;
    const [giant, bear, elf] = [give(g, 'bob', 'Giant', 'battlefield'), give(g, 'bob', 'Bear', 'battlefield'), give(g, 'bob', 'Elf', 'battlefield')];
    options.length = 0;
    g = settle(use(g, 'alice', liliana, /two piles/, { targets: [[at('bob')]] }), { choose_objects: { kind: 'choose_objects', objects: [giant] }, choose_option: option(/^Second/) });
    expect(options).toEqual(['bob']);
    expect([zone(g, giant), zone(g, bear), zone(g, elf)]).toEqual(['battlefield', 'graveyard', 'graveyard']);
  });

  it('Zodiark, Umbral God: a half for each player, rounded down, at once, and none of them a God', () => {
    let g = game([free('Zodiark, Umbral God')]);
    for (let i = 0; i < 3; i++) give(g, 'alice', 'Cat', 'battlefield');
    for (let i = 0; i < 4; i++) give(g, 'bob', 'Bear', 'battlefield');
    const zodiark = give(g, 'alice', 'Zodiark, Umbral God', 'hand');
    g = settle(cast(g, 'alice', zodiark), { sacrifice: (p) => ({ kind: 'sacrifice', objects: (p as { candidates: string[]; count: number }).candidates.slice(0, (p as { count: number }).count) }) });
    expect(mine(g, 'alice').filter((x) => g.objects[x]!.card === 'Cat')).toHaveLength(2);
    expect(mine(g, 'bob')).toHaveLength(2);
    expect(counters(g, zodiark)['+1/+1']).toBe(3);
  });

  it('Lord Xander, the Collector: half a hand, rounded down', () => {
    let g = game([free('Lord Xander, the Collector')]);
    g.zones.hand.bob = [];
    for (let i = 0; i < 5; i++) give(g, 'bob', 'Bear', 'hand');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Lord Xander, the Collector', 'hand')), {
      trigger_targets: { kind: 'trigger_targets', targets: [[at('bob')]] } as never,
      discard: (p, s) => ({ kind: 'discard', objects: s.zones.hand.bob!.slice(0, (p as { count: number }).count) }) as never,
    });
    expect(g.zones.hand.bob).toHaveLength(3);
  });

  it('Sycorax Commander: their choice, and the cards still in hand are counted for the damage', () => {
    let g = game([free('Sycorax Commander')]);
    g.zones.hand.bob = [];
    for (let i = 0; i < 4; i++) give(g, 'bob', 'Bear', 'hand');
    options.length = 0;
    const commander = give(g, 'alice', 'Sycorax Commander', 'hand');
    const start = g;
    g = settle(cast(g, 'alice', commander), { choose_option: option(/damage/) });
    expect(options).toEqual(['bob']);
    expect(g.players.bob!.life).toBe(16);
    const h = settle(cast(start, 'alice', commander), { choose_option: option(/discards/) });
    expect(h.players.bob!.life).toBe(20);
    expect(h.zones.hand.bob).toHaveLength(3);
    expect(h.zones.graveyard.bob).toHaveLength(4);
  });

  it('Turnabout: one kind, tapped or untapped', () => {
    let g = game([free('Turnabout')]);
    const forests = lands(g, 'alice', 3);
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    for (const x of [...forests, bear]) g.objects[x]!.tapped = true;
    g = settle(cast(g, 'alice', give(g, 'alice', 'Turnabout', 'hand'), { targets: [[at('alice')]] }), { choose_option: option(/Untap all lands/) });
    expect(forests.map((x) => g.objects[x]!.tapped)).toEqual([false, false, false]);
    expect(g.objects[bear]!.tapped).toBe(true);
  });

  it('Realms Uncharted: an opponent sends two of them to the graveyard', () => {
    let g = game([free('Realms Uncharted')]);
    g.zones.library.alice = [];
    onTop(g, 'alice', 'Forest', 'Island', 'Mountain', 'Tomb', 'Bear', 'Forest');
    const hand = g.zones.hand.alice!.length;
    g = settle(cast(g, 'alice', give(g, 'alice', 'Realms Uncharted', 'hand')), {
      search: (p, s) => {
        const c = (p as unknown as { candidates: string[] }).candidates;
        return { kind: 'search', objects: ['Forest', 'Island', 'Mountain', 'Tomb'].map((n) => c.find((x) => s.objects[x]!.card === n)!) } as never;
      },
      choose_objects: (p, s) => {
        options.push((p as { player: string }).player);
        return (pickNamed('Tomb', 'Island') as (p: unknown, s: GameState) => never)(p, s);
      },
    } as Kinds);
    expect(g.zones.graveyard.alice!.map((x) => g.objects[x]!.card).sort()).toEqual(['Island', 'Realms Uncharted', 'Tomb']);
    expect(g.zones.hand.alice).toHaveLength(hand + 2);
  });

  it('Rottenmouth Viper: 4 life for each counter, or a permanent, or a card', () => {
    let g = game(['Rottenmouth Viper']);
    const viper = give(g, 'alice', 'Rottenmouth Viper', 'battlefield');
    counters(g, viper).blight = 1;
    g.zones.hand.bob = [];
    const rock = give(g, 'bob', 'Rock', 'battlefield');
    g = hit(g, 'bob', [viper], { choose_option: option(/[Ss]acrifice/), sacrifice: { kind: 'sacrifice', objects: [rock] }, pay: { kind: 'pay', pay: true } } as Kinds);
    expect(counters(g, viper).blight).toBe(2);
    expect(zone(g, rock)).toBe('graveyard');
    // One of the two was paid for; the other costs 4, and the Viper hits for 6.
    expect(g.players.bob!.life).toBe(20 - 4 - 6);
  });
});

describe('tokens for each of them', () => {
  it('Multiversal Incursion: a copy of each, not legendary', () => {
    let g = game([free('Multiversal Incursion')]);
    const legend = give(g, 'alice', 'Legend', 'battlefield');
    give(g, 'alice', 'Bear', 'battlefield');
    give(g, 'bob', 'Giant', 'battlefield');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Multiversal Incursion', 'hand')));
    expect([tokens(g, 'alice', 'Legend').length, tokens(g, 'alice', 'Bear').length, tokens(g, 'alice', 'Giant').length]).toEqual([1, 1, 0]);
    expect(zone(g, legend)).toBe('battlefield');
  });

  it('Doppelgang: X copies of each of X targets', () => {
    let g = game(['Doppelgang']);
    Object.assign(g.players.alice!.pool, { G: 5, U: 5, C: 10 });
    const [bear, rock] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'bob', 'Rock', 'battlefield')];
    g = settle(cast(g, 'alice', give(g, 'alice', 'Doppelgang', 'hand'), { x: 2, targets: [[on(bear), on(rock)]] }));
    expect([tokens(g, 'alice', 'Bear').length, tokens(g, 'alice', 'Rock').length]).toEqual([2, 2]);
  });

  it('Mirror March: a hasty copy for each flip won, gone at the end', () => {
    let won = 0;
    for (let seed = 1; seed <= 12 && won < 2; seed++) {
      let g = game(['Mirror March']);
      g.rng = seed * 7919;
      give(g, 'alice', 'Mirror March', 'battlefield');
      lands(g, 'alice', 2);
      g = settle(cast(g, 'alice', give(g, 'alice', 'Bear', 'hand')));
      const made = tokens(g, 'alice', 'Bear');
      won = Math.max(won, made.length);
      g = settle(toStep(g, 'end'), {});
      expect(made.map((x) => zone(g, x)).filter((z) => z === 'battlefield')).toEqual([]);
      expect(mine(g, 'alice').filter((x) => g.objects[x]!.card === 'Bear')).toHaveLength(1);
    }
    expect(won).toBeGreaterThan(0);
  });
});

describe('cards off the top', () => {
  it("Descendants' Path: a creature of a kind you have, cast for nothing; otherwise to the bottom", () => {
    const upkeep = (top: string, replies: Kinds) => {
      let g = game(["Descendants' Path"]);
      give(g, 'alice', "Descendants' Path", 'battlefield');
      give(g, 'alice', 'Bear', 'battlefield');
      g = toStep(g, 'end', 'bob');
      const [card] = onTop(g, 'alice', top);
      g = settle(nextUpkeep(g, 'alice'), replies);
      return { g, card: card! };
    };
    const a = upkeep('Bear', yes);
    expect(zone(a.g, a.card)).toBe('battlefield');
    const b = upkeep('Bear', { cast_free: { kind: 'cast_free', cast: false } });
    expect(b.g.zones.library.alice!.at(-1)).toBe(b.card);
    const c = upkeep('Giant', yes);
    expect(c.g.zones.library.alice!.at(-1)).toBe(c.card);
  });

  it('Rashmi, Eternities Crafter: a cheaper spell for nothing, or into the hand, for the first spell only', () => {
    let g = game(['Rashmi, Eternities Crafter']);
    give(g, 'alice', 'Rashmi, Eternities Crafter', 'battlefield');
    lands(g, 'alice', 6);
    const [bear, giant] = onTop(g, 'alice', 'Bear', 'Giant');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Big Rock', 'hand')), yes);
    expect(zone(g, bear!)).toBe('battlefield');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Insight', 'hand')), yes);
    expect(zone(g, giant!)).toBe('hand'); // drawn: Rashmi had triggered already
    let h = game(['Rashmi, Eternities Crafter']);
    give(h, 'alice', 'Rashmi, Eternities Crafter', 'battlefield');
    const [big] = onTop(h, 'alice', 'Giant');
    lands(h, 'alice', 2);
    h = settle(cast(h, 'alice', give(h, 'alice', 'Bear', 'hand')), yes);
    expect(zone(h, big!)).toBe('hand');
  });

  it('Powerbalance: only the same mana value', () => {
    for (const [top, to] of [['Rock', 'battlefield'], ['Giant', 'library']] as const) {
      let g = game(['Powerbalance']);
      give(g, 'bob', 'Powerbalance', 'battlefield');
      const [card] = onTop(g, 'bob', top);
      lands(g, 'alice', 2);
      g = settle(cast(g, 'alice', give(g, 'alice', 'Bear', 'hand')), yes);
      expect(zone(g, card!)).toBe(to);
    }
  });

  it('Deadbridge Chant: at random, a creature to the battlefield and anything else to the hand', () => {
    for (const [name, to] of [['Bear', 'battlefield'], ['Insight', 'hand']] as const) {
      let g = game(['Deadbridge Chant']);
      give(g, 'alice', 'Deadbridge Chant', 'battlefield');
      const card = give(g, 'alice', name, 'graveyard');
      g = settle(nextUpkeep(g, 'alice'));
      expect(zone(g, card)).toBe(to);
    }
  });

  it('Stargaze: two for each X, half of them kept', () => {
    let g = game(['Stargaze']);
    Object.assign(g.players.alice!.pool, { B: 6 });
    const [a, b, c, d] = onTop(g, 'alice', 'Bear', 'Giant', 'Rock', 'Elf');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Stargaze', 'hand'), { x: 2 }), { choose_objects: { kind: 'choose_objects', objects: [b!, c!] } });
    expect([a, b, c, d].map((x) => zone(g, x!))).toEqual(['graveyard', 'hand', 'hand', 'graveyard']);
    expect(g.players.alice!.life).toBe(18);
  });
});

describe('the rest', () => {
  it('Phyresis Outbreak: each creature by its own controller’s counters', () => {
    let g = game([free('Phyresis Outbreak')], { players: 3 });
    g.players.carol!.poison = 4;
    const [b1, c1, me] = [give(g, 'bob', 'Bear', 'battlefield'), give(g, 'carol', 'Giant', 'battlefield'), give(g, 'alice', 'Cat', 'battlefield')];
    g = settle(cast(g, 'alice', give(g, 'alice', 'Phyresis Outbreak', 'hand')));
    expect([g.players.bob!.poison, g.players.carol!.poison]).toEqual([1, 5]);
    expect([zone(g, b1), zone(g, c1), zone(g, me)]).toEqual(['battlefield', 'graveyard', 'battlefield']);
  });

  it('Repulsive Mutation: the counters first, then the power they made', () => {
    let g = game(['Repulsive Mutation']);
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    lands(g, 'bob', 3);
    g = toStep(g, 'main1', 'bob');
    const insight = give(g, 'bob', 'Insight', 'hand');
    g = act(cast(g, 'bob', insight), { type: 'pass', player: 'bob' });
    Object.assign(g.players.alice!.pool, { G: 1, U: 1, C: 2 });
    let asked = '';
    g = settle(cast(g, 'alice', give(g, 'alice', 'Repulsive Mutation', 'hand'), { x: 2, targets: [[on(bear)], [on(insight)]] }), { pay: (p) => { asked = JSON.stringify(p); return { kind: 'pay', pay: false }; } });
    expect(counters(g, bear)['+1/+1']).toBe(2);
    expect(zone(g, insight)).toBe('graveyard');
    // Three lands can't pay 4: not even asked.
    expect(asked === '' || asked.includes('4')).toBe(true);
  });

  it('Athreos, Shroud-Veiled: back under your control, from the graveyard or from exile', () => {
    let g = game(['Athreos, Shroud-Veiled']);
    give(g, 'alice', 'Athreos, Shroud-Veiled', 'battlefield');
    const [bear, plain] = [give(g, 'bob', 'Bear', 'battlefield'), give(g, 'bob', 'Bear', 'battlefield')];
    counters(g, bear).coin = 1;
    for (const x of [bear, plain]) g = settle(cast(g, 'alice', give(g, 'alice', 'Pain', 'hand'), { targets: [[on(x)]] }));
    expect([zone(g, bear), g.objects[bear]!.controller]).toEqual(['battlefield', 'alice']);
    expect(zone(g, plain)).toBe('graveyard');
  });

  it('Norin the Wary: away when anybody casts a spell, back at the end', () => {
    let g = game(['Norin the Wary']);
    const norin = give(g, 'alice', 'Norin the Wary', 'battlefield');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Insight', 'hand')));
    expect(zone(g, norin)).toBe('exile');
    g = settle(toStep(g, 'end'), {});
    expect(zone(g, norin)).toBe('battlefield');
  });

  it('Dalkovan Encampment: two attackers more, for this turn', () => {
    let g = game(['Dalkovan Encampment']);
    const camp = give(g, 'alice', 'Dalkovan Encampment', 'battlefield');
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    Object.assign(g.players.alice!.pool, { W: 3 });
    g = settle(use(g, 'alice', camp, /Whenever you attack/));
    g = hit(g, 'bob', [bear]);
    expect(g.players.bob!.life).toBe(16);
    expect(tokens(g, 'alice', 'Warrior')).toHaveLength(2);
    g = settle(toStep(g, 'end'), {});
    expect(tokens(g, 'alice', 'Warrior')).toHaveLength(0);
  });

  it('Another Round: out and in again, X more times', () => {
    let g = game(['Another Round', 'Norin the Wary']);
    Object.assign(g.players.alice!.pool, { W: 5, C: 5 });
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const before = g.objects[bear]!.zcc;
    g = settle(cast(g, 'alice', give(g, 'alice', 'Another Round', 'hand'), { x: 1 }), { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates }) });
    expect(zone(g, bear)).toBe('battlefield');
    expect(g.objects[bear]!.zcc).toBe(before + 4);
  });

  it('Blinkmoth Urn: for whoever’s turn it is, while it is untapped', () => {
    let g = game(['Blinkmoth Urn']);
    const urn = give(g, 'alice', 'Blinkmoth Urn', 'battlefield');
    for (let i = 0; i < 2; i++) give(g, 'bob', 'Rock', 'battlefield');
    let made = 0;
    g = settle(toStep(g, 'upkeep', 'bob'), {}, (s) => { made = Math.max(made, s.players.bob!.pool.C); return s.step === 'beginning_of_combat' || made > 0; });
    expect(made).toBe(2);
    expect(g.objects[urn]!.tapped).toBe(false);
  });
});
