import { describe, expect, it } from 'vitest';
import { apply, legalActions, type GameState } from '../src/index.js';
import { chars } from '../src/characteristics.js';
import { act, actWithEvents, give, illegal, toStep } from './helpers.js';
import { at, cast, mana, on, onTop, settle, table, tokensOf, vanilla, zone } from './cedh.js';

const yes = { kind: 'may', yes: true } as const;
const no = { kind: 'may', yes: false } as const;
const pick = (...objects: string[]) => ({ kind: 'choose_objects', objects }) as const;
const option = (choice: string) => ({ kind: 'choose_option', choice }) as const;
const castable = (g: GameState, player: string, id: string) => legalActions(g, player).some((a) => (a.type === 'cast' || a.type === 'play_land') && a.object === id);

describe('cards exiled to be played', () => {
  it('Mnemonic Betrayal: the opponents’ graveyards for a turn, for mana of any type; what is left goes back to its owner', () => {
    let g = table(['Mnemonic Betrayal'], { players: 3 });
    const shock = give(g, 'bob', 'Shock', 'graveyard');
    const bear = give(g, 'carol', 'Bear', 'graveyard');
    const forest = give(g, 'carol', 'Forest', 'graveyard');
    const mine = give(g, 'alice', 'Shock', 'graveyard');
    mana(g, 'alice', { U: 1, B: 1, C: 1 });
    const spell = give(g, 'alice', 'Mnemonic Betrayal', 'hand');
    g = settle(act(g, { type: 'cast', player: 'alice', object: spell } as never));
    expect([shock, bear, forest, mine, spell].map((id) => zone(g, id))).toEqual(['exile', 'exile', 'exile', 'graveyard', 'exile']);
    expect(castable(g, 'alice', forest)).toBe(false);
    mana(g, 'alice', { C: 1 });
    g = settle(act(g, { type: 'cast', player: 'alice', object: shock, targets: [[at('bob')]] } as never));
    expect([g.players.bob!.life, zone(g, shock)]).toEqual([18, 'graveyard']);
    g = settle(toStep(g, 'end'));
    expect([zone(g, bear), g.objects[bear]!.owner, zone(g, forest)]).toEqual(['graveyard', 'carol', 'graveyard']);
  });

  it('Ral, Leyline Prodigy −8: instants and sorceries among them for nothing, this turn, and nothing else', () => {
    let g = table(['Ral, Monsoon Mage // Ral, Leyline Prodigy']);
    const ral = give(g, 'alice', 'Ral, Monsoon Mage // Ral, Leyline Prodigy', 'battlefield');
    g.objects[ral]!.face = 1;
    g.objects[ral]!.counters.loyalty = 9;
    const [shock, bear] = onTop(g, 'alice', 'Shock', 'Bear', 'Rock');
    g = settle(act(g, { type: 'activate', player: 'alice', object: ral, ability: 2 } as never));
    expect(g.zones.exile).toHaveLength(8);
    expect([castable(g, 'alice', shock!), castable(g, 'alice', bear!)]).toEqual([true, false]);
    g = settle(act(g, { type: 'cast', player: 'alice', object: shock!, targets: [[at('bob')]] } as never));
    expect(g.players.bob!.life).toBe(18);
  });

  it('Ral, Leyline Prodigy enters with a counter more for each instant and sorcery cast this turn', () => {
    let g = table(['Ral, Monsoon Mage // Ral, Leyline Prodigy']);
    const ral = give(g, 'alice', 'Ral, Monsoon Mage // Ral, Leyline Prodigy', 'battlefield');
    let seen = 0;
    for (let i = 0; i < 30 && g.objects[ral]!.face === 0; i++) {
      g = settle(cast(g, 'alice', 'Insight'), { may: yes });
      seen++;
    }
    expect(g.objects[ral]!.face).toBe(1);
    // Printed loyalty 2, and one for each sorcery cast — the one that triggered it too.
    expect(g.objects[ral]!.counters.loyalty).toBe(2 + seen);
  });

  it('Glimpse the Impossible: three cards for a turn, then a Spawn for each that wasn’t played', () => {
    let g = table(['Glimpse the Impossible']);
    const [forest, bear, rock] = onTop(g, 'alice', 'Forest', 'Bear', 'Rock');
    mana(g, 'alice', { R: 1, C: 2 });
    g = settle(cast(g, 'alice', 'Glimpse the Impossible'));
    expect([castable(g, 'alice', forest!), castable(g, 'alice', bear!)]).toEqual([true, false]);
    g = act(g, { type: 'play_land', player: 'alice', object: forest! } as never);
    g = settle(toStep(g, 'end'));
    expect([zone(g, bear!), zone(g, rock!), zone(g, forest!)]).toEqual(['graveyard', 'graveyard', 'battlefield']);
    const spawn = tokensOf(g, 'alice');
    expect(spawn).toHaveLength(2);
    expect(act(g, { type: 'activate_mana', player: 'alice', object: spawn[0]!, ability: 0 } as never).players.alice!.pool.C).toBe(1);
  });

  it('Chandra, Flameshaper +2: three red, and one of three cards to play this turn', () => {
    let g = table(['Chandra, Flameshaper']);
    const chandra = give(g, 'alice', 'Chandra, Flameshaper', 'battlefield');
    g.objects[chandra]!.counters.loyalty = 6;
    const [shock, blue] = onTop(g, 'alice', 'Shock', 'Blue Bolt', 'Forest');
    g = settle(act(g, { type: 'activate', player: 'alice', object: chandra, ability: 0 } as never), { choose_objects: pick(shock!) });
    expect([g.players.alice!.pool.R, castable(g, 'alice', shock!), castable(g, 'alice', blue!), g.zones.exile.length]).toEqual([3, true, false, 3]);
  });

  it('Virtue of Courage: noncombat damage to an opponent, and as many cards to play this turn — if you want them', () => {
    for (const want of [true, false]) {
      let g = table(['Virtue of Courage // Embereth Blaze']);
      give(g, 'alice', 'Virtue of Courage // Embereth Blaze', 'battlefield');
      const [forest, second] = onTop(g, 'alice', 'Forest', 'Insight');
      mana(g, 'alice', { R: 1 });
      g = settle(cast(g, 'alice', 'Shock', { targets: [[at('bob')]] }), { may: want ? yes : no });
      expect([zone(g, forest!), zone(g, second!)]).toEqual(want ? ['exile', 'exile'] : ['library', 'library']);
      expect(castable(g, 'alice', forest!)).toBe(want);
    }
  });

  it('Hex Magic: the hand exiled, as many drawn, and the old one still to be played until the end of your next turn', () => {
    let g = table(['Hex Magic']);
    const insight = give(g, 'alice', 'Insight', 'hand');
    const hand = g.zones.hand.alice!.length;
    mana(g, 'alice', { R: 1, C: 2 });
    g = settle(cast(g, 'alice', 'Hex Magic'));
    expect([g.zones.hand.alice!.length, g.zones.exile.length, zone(g, insight)]).toEqual([hand, hand, 'exile']);
    g = toStep(toStep(g, 'main1', 'bob'), 'main1', 'alice');
    expect(castable(g, 'alice', insight)).toBe(true);
    g = toStep(toStep(g, 'main1', 'bob'), 'main1', 'alice');
    expect(castable(g, 'alice', insight)).toBe(false);
  });

  it('Soul Partition: its owner may play it for as long as it is exiled — an opponent for {2} more', () => {
    let g = table(['Soul Partition']);
    const bear = give(g, 'bob', 'Bear', 'battlefield');
    const mine = give(g, 'alice', 'Elf', 'battlefield');
    mana(g, 'alice', { W: 1, C: 1 });
    g = settle(cast(g, 'alice', 'Soul Partition', { targets: [[on(bear)]] }));
    mana(g, 'alice', { W: 1, C: 1 });
    g = settle(cast(g, 'alice', 'Soul Partition', { targets: [[on(mine)]] }));
    expect([zone(g, bear), zone(g, mine)]).toEqual(['exile', 'exile']);
    mana(g, 'alice', { G: 1 });
    g = settle(act(g, { type: 'cast', player: 'alice', object: mine } as never));
    expect(zone(g, mine)).toBe('battlefield');
    g = toStep(g, 'main1', 'bob');
    mana(g, 'bob', { G: 1, C: 2 });
    expect(illegal(g, { type: 'cast', player: 'bob', object: bear } as never)).toMatch(/mana/i);
    mana(g, 'bob', { G: 1, C: 3 });
    g = settle(act(g, { type: 'cast', player: 'bob', object: bear } as never));
    expect(zone(g, bear)).toBe('battlefield');
  });

  it('Rev, Tithe Extractor: a Treasure, and their top card to cast for as long as it is exiled — a secret from them', () => {
    let g = table(['Rev, Tithe Extractor']);
    give(g, 'alice', 'Rev, Tithe Extractor', 'battlefield');
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const [shock] = onTop(g, 'bob', 'Shock');
    g = settle(g, { declare_attackers: { kind: 'declare_attackers', attacks: [{ attacker: bear, target: at('bob') }] } as never, trigger_targets: { kind: 'trigger_targets', targets: [[on(bear)]] } as never, declare_blockers: { kind: 'declare_blockers', blocks: [] } as never }, (s) => s.step === 'main2');
    expect([tokensOf(g, 'alice').length, zone(g, shock!), g.objects[shock!]!.hiddenFor]).toEqual([1, 'exile', 'alice']);
    mana(g, 'alice', { R: 1 });
    expect(castable(g, 'alice', shock!)).toBe(true);
    g = settle(act(g, { type: 'cast', player: 'alice', object: shock!, targets: [[at('bob')]] } as never));
    expect(g.players.bob!.life).toBe(16);
  });

  it('Apple of Eden, Isu Relic: a hand for a turn; its owner draws for each card played, and gets the rest back', () => {
    let g = table(['Apple of Eden, Isu Relic']);
    const apple = give(g, 'alice', 'Apple of Eden, Isu Relic', 'battlefield');
    for (const id of [...g.zones.hand.bob!]) { g.zones.hand.bob!.splice(0, 1); g.zones.library.bob!.push(id); g.objects[id]!.zone = 'library'; }
    const [forest, blue, bear] = ['Forest', 'Blue Bolt', 'Bear'].map((n) => give(g, 'bob', n, 'hand'));
    g = settle(act(g, { type: 'activate', player: 'alice', object: apple, ability: 0, targets: [[at('bob')]] } as never), { choose_objects: pick() });
    expect([g.players.alice!.life, zone(g, apple), g.zones.hand.bob!.length, g.objects[bear!]!.hiddenFor]).toEqual([16, 'graveyard', 0, 'alice']);
    g = settle(act(g, { type: 'play_land', player: 'alice', object: forest! } as never));
    expect(g.zones.hand.bob).toHaveLength(1);
    mana(g, 'alice', { C: 1 });
    g = settle(act(g, { type: 'cast', player: 'alice', object: blue!, targets: [[at('bob')]] } as never));
    expect([g.zones.hand.bob!.length, g.players.bob!.life]).toEqual([2, 18]);
    // Another spell isn't one of those.
    g = settle(cast(g, 'alice', 'Insight'));
    expect(g.zones.hand.bob).toHaveLength(2);
    g = settle(toStep(g, 'end'));
    expect([zone(g, bear!), g.zones.hand.bob!.length]).toEqual(['hand', 3]);
  });
});

describe('libraries, graveyards and artifacts', () => {
  it('Transmute Artifact: found for no more than the sacrificed one goes onto the battlefield; for more, you pay the difference or bin it', () => {
    for (const [find, pay, expected] of [['Rock', null, 'battlefield'], ['Big Rock', true, 'battlefield'], ['Big Rock', false, 'graveyard']] as const) {
      let g = table(['Transmute Artifact']);
      const old = give(g, 'alice', 'Rock', 'battlefield');
      const found = give(g, 'alice', find, 'library');
      mana(g, 'alice', { U: 2 });
      g = cast(g, 'alice', 'Transmute Artifact');
      mana(g, 'alice', { C: 3 });
      const asked: string[] = [];
      g = settle(g, { choose_objects: pick(old), sacrifice: { kind: 'sacrifice', objects: [old] } as never, search: { kind: 'search', objects: [found] }, pay: (p) => { asked.push((p as { cost: string }).cost); return { kind: 'pay', pay: pay! } as never; } });
      expect([zone(g, old), zone(g, found), asked]).toEqual(['graveyard', expected, pay === null ? [] : ['{3}']]);
      expect(g.players.alice!.pool.C).toBe(pay ? 0 : 3);
    }
  });

  it('Arcum Dagsson: its controller sacrifices it and may find a noncreature artifact', () => {
    let g = table(['Arcum Dagsson', vanilla('Myr', 'Artifact Creature — Myr', '{2}')]);
    const arcum = give(g, 'alice', 'Arcum Dagsson', 'battlefield');
    const myr = give(g, 'bob', 'Myr', 'battlefield');
    const rock = give(g, 'bob', 'Rock', 'library');
    const other = give(g, 'bob', 'Myr', 'library');
    g = settle(act(g, { type: 'activate', player: 'alice', object: arcum, ability: 0, targets: [[on(myr)]] } as never), {
      may: (p) => (expect((p as { player: string }).player).toBe('bob'), yes),
      search: (p) => (expect([(p as { player: string }).player, (p as { candidates: string[] }).candidates.includes(other)]).toEqual(['bob', false]), { kind: 'search', objects: [rock] }),
    });
    expect([zone(g, myr), zone(g, rock), g.objects[rock]!.controller]).toEqual(['graveyard', 'battlefield', 'bob']);
  });

  it('Goblin Welder: one artifact for another, at once — and nothing if either is gone', () => {
    let g = table(['Goblin Welder']);
    const welder = give(g, 'alice', 'Goblin Welder', 'battlefield');
    const rock = give(g, 'bob', 'Rock', 'battlefield');
    const big = give(g, 'bob', 'Big Rock', 'graveyard');
    const mine = give(g, 'alice', 'Big Rock', 'graveyard');
    expect(apply(g, { type: 'activate', player: 'alice', object: welder, ability: 0, targets: [[on(rock)], [on(mine)]] } as never).ok).toBe(false);
    const used = act(g, { type: 'activate', player: 'alice', object: welder, ability: 0, targets: [[on(rock)], [on(big)]] } as never);
    g = settle(used);
    expect([zone(g, rock), zone(g, big), g.objects[big]!.controller]).toEqual(['graveyard', 'battlefield', 'bob']);
    const gone = structuredClone(used);
    gone.objects[big]!.zcc++;
    expect(zone(settle(gone), rock)).toBe('battlefield');
  });

  it('Quiet Speculation: up to three cards with flashback, into that player’s graveyard', () => {
    let g = table(['Quiet Speculation', vanilla('Back', 'Sorcery', '{U}', 'Draw a card.\nFlashback {U}')]);
    const backs = ['Back', 'Back'].map((n) => give(g, 'bob', n, 'library'));
    const plain = give(g, 'bob', 'Insight', 'library');
    mana(g, 'alice', { U: 1, C: 1 });
    g = settle(cast(g, 'alice', 'Quiet Speculation', { targets: [[at('bob')]] }), { search: (p) => (expect((p as { candidates: string[] }).candidates).not.toContain(plain), { kind: 'search', objects: backs }) });
    expect(g.zones.graveyard.bob).toEqual(expect.arrayContaining(backs));
  });

  it("Urza's Bauble: one card of a hand, seen by you alone, and a card next turn", () => {
    let g = table(["Urza's Bauble"]);
    const bauble = give(g, 'alice', "Urza's Bauble", 'battlefield');
    const { state, events } = actWithEvents(g, { type: 'activate', player: 'alice', object: bauble, ability: 0, targets: [[at('bob')]] } as never);
    expect(events.some((e) => e.type === 'revealed')).toBe(false);
    const hand = state.zones.hand.alice!.length;
    let seen: string[] = [];
    g = settle(state, { choose_objects: (p) => ((seen = (p as { seen: string[] }).seen), pick()) });
    expect([seen.length, state.zones.hand.bob!.includes(seen[0]!)]).toEqual([1, true]);
    g = settle(toStep(g, 'upkeep', 'bob'));
    expect(g.zones.hand.alice).toHaveLength(hand + 1);
  });

  it('Birthing Ritual: seven cards seen first, then a creature for one of up to one more', () => {
    for (const sacrifice of [true, false]) {
      let g = table(['Birthing Ritual']);
      give(g, 'alice', 'Birthing Ritual', 'battlefield');
      const elf = give(g, 'alice', 'Elf', 'battlefield');
      const [bear] = onTop(g, 'alice', 'Bear', 'Rock', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest');
      const library = g.zones.library.alice!.length;
      let looked = 0;
      g = settle(toStep(g, 'main2'), {
        choose_objects: (p) => {
          const q = p as { candidates: string[]; seen?: string[] };
          if (q.candidates.includes(elf)) return pick(elf);
          if (q.candidates.includes(bear!)) return pick(bear!);
          looked = q.seen?.length ?? 0;
          return pick();
        },
        sacrifice: { kind: 'sacrifice', objects: [elf] } as never,
        may: sacrifice ? yes : no,
      }, (s) => s.step === 'end' && !s.stack.length && !s.pending && s.priority !== null && looked > 0);
      expect(looked).toBe(7);
      expect([zone(g, elf), zone(g, bear!), g.zones.library.alice!.length]).toEqual(sacrifice ? ['graveyard', 'battlefield', library - 1] : ['battlefield', 'library', library]);
      expect(g.zones.library.alice!.slice(0, 5)).not.toContain(bear);
    }
  });

  it('Cream of the Crop: as many cards as the creature has power, one kept on top', () => {
    let g = table(['Cream of the Crop']);
    give(g, 'alice', 'Cream of the Crop', 'battlefield');
    const [first, second, third] = onTop(g, 'alice', 'Rock', 'Shock', 'Insight');
    mana(g, 'alice', { G: 1, C: 1 });
    g = settle(cast(g, 'alice', 'Bear'), { may: yes, choose_objects: (p) => (expect((p as { candidates: string[] }).candidates).toEqual([first, second]), pick(second!)) });
    expect([g.zones.library.alice![0], g.zones.library.alice![1], g.zones.library.alice!.at(-1)]).toEqual([second, third, first]);
  });

  it('Nick Fury: power-up once, cheaper the turn he enters; a double-faced card may be turned over', () => {
    let g = table(['Nick Fury, Agent of S.H.I.E.L.D.', vanilla('Blade', 'Artifact — Equipment', '{9}', 'Equip {1}')]);
    const fury = give(g, 'alice', 'Nick Fury, Agent of S.H.I.E.L.D.', 'battlefield');
    const [blade] = onTop(g, 'alice', 'Blade', 'Bear');
    mana(g, 'alice', { W: 1, U: 1, B: 1, R: 1, G: 1 });
    g = settle(act(g, { type: 'activate', player: 'alice', object: fury, ability: 0 } as never), { choose_objects: pick(blade!) });
    expect([g.objects[fury]!.counters['+1/+1'], zone(g, blade!)]).toEqual([2, 'battlefield']);
    mana(g, 'alice', { W: 1, U: 1, B: 1, R: 1, G: 1 });
    expect(apply(g, { type: 'activate', player: 'alice', object: fury, ability: 0 } as never).ok).toBe(false);
  });

  it('Karn, the Great Creator −2: an artifact card you own, face up in exile', () => {
    let g = table(['Karn, the Great Creator']);
    const karn = give(g, 'alice', 'Karn, the Great Creator', 'battlefield');
    g.objects[karn]!.counters.loyalty = 5;
    const rock = give(g, 'alice', 'Rock', 'exile');
    give(g, 'bob', 'Rock', 'exile');
    give(g, 'alice', 'Bear', 'exile');
    const at2 = g.cards[g.objects[karn]!.card]!.faces[0]!.abilities.filter((a) => a.kind === 'activated').findIndex((a) => (a as { cost: { loyalty?: number } }).cost.loyalty === -2);
    g = settle(act(g, { type: 'activate', player: 'alice', object: karn, ability: at2 } as never), { choose_objects: (p) => (expect((p as { candidates: string[] }).candidates).toEqual([rock]), pick(rock)), may: yes });
    expect(zone(g, rock)).toBe('hand');
  });
});

describe('spells cast from elsewhere', () => {
  it('Storm of Memories: a cheap spell from the graveyard at random, cast for nothing, exiled after', () => {
    let g = table(['Storm of Memories']);
    const shock = give(g, 'alice', 'Shock', 'graveyard');
    const dear = give(g, 'alice', 'Rock', 'graveyard');
    mana(g, 'alice', { R: 3, C: 2 });
    g = settle(cast(g, 'alice', 'Storm of Memories'), { cast_free: { kind: 'cast_free', cast: true, targets: [[at('bob')]] } as never });
    expect([zone(g, shock), zone(g, dear), g.players.bob!.life]).toEqual(['exile', 'graveyard', 18]);
  });

  it('Finale of Promise: an instant and a sorcery, exiled after; at X 10 each is copied twice', () => {
    for (const [x, damage, drawn] of [[1, 2, 1], [10, 6, 3]] as const) {
      let g = table(['Finale of Promise']);
      const shock = give(g, 'alice', 'Shock', 'graveyard');
      const insight = give(g, 'alice', 'Insight', 'graveyard');
      const hand = g.zones.hand.alice!.length;
      mana(g, 'alice', { R: 2, C: x });
      g = settle(cast(g, 'alice', 'Finale of Promise', { x, targets: [[on(shock)], [on(insight)]] }), {
        cast_free: (p) => ({ kind: 'cast_free', cast: true, ...((p as { object: string }).object === shock ? { targets: [[at('bob')]] } : {}) }) as never,
        copy_targets: { kind: 'copy_targets', targets: null } as never,
      });
      expect([20 - g.players.bob!.life, g.zones.hand.alice!.length - hand, zone(g, shock), zone(g, insight)]).toEqual([damage, drawn, 'exile', 'exile']);
    }
  });

  it('Invoke Calamity: up to two, from hand and graveyard, of total mana value 6 at most; all exiled', () => {
    let g = table(['Invoke Calamity', vanilla('Five', 'Sorcery', '{4}{R}', 'Five deals 5 damage to any target.')]);
    const five = give(g, 'alice', 'Five', 'graveyard');
    const other = give(g, 'alice', 'Five', 'hand');
    const shock = give(g, 'alice', 'Shock', 'hand');
    mana(g, 'alice', { R: 4, C: 1 });
    const spell = give(g, 'alice', 'Invoke Calamity', 'hand');
    g = act(g, { type: 'cast', player: 'alice', object: spell } as never);
    while (!g.pending) g = act(g, { type: 'pass', player: g.priority! });
    expect(illegal(g, { type: 'choose', player: 'alice', answer: pick(five, other) } as never)).toMatch(/total mana value 6/);
    g = settle(act(g, { type: 'choose', player: 'alice', answer: pick(five, shock) } as never), { cast_free: { kind: 'cast_free', cast: true, targets: [[at('bob')]] } as never });
    expect([g.players.bob!.life, zone(g, five), zone(g, shock), zone(g, spell), zone(g, other)]).toEqual([13, 'exile', 'exile', 'exile', 'hand']);
  });

  it('Delay: countered, exiled with three time counters, and cast for nothing when the last is gone', () => {
    let g = table(['Delay']);
    const bear = give(g, 'alice', 'Bear', 'hand');
    mana(g, 'alice', { G: 1, C: 1 });
    g = act(act(g, { type: 'cast', player: 'alice', object: bear } as never), { type: 'pass', player: 'alice' });
    mana(g, 'bob', { U: 1, C: 1 });
    g = settle(cast(g, 'bob', 'Delay', { targets: [[on(bear)]] }));
    expect([zone(g, bear), g.objects[bear]!.counters.time]).toEqual(['exile', 3]);
    for (const left of [2, 1]) {
      g = settle(toStep(toStep(g, 'main1', 'bob'), 'upkeep', 'alice'));
      expect(g.objects[bear]!.counters.time).toBe(left);
    }
    g = settle(toStep(toStep(g, 'main1', 'bob'), 'upkeep', 'alice'), { may: yes, cast_free: { kind: 'cast_free', cast: true } as never });
    expect([zone(g, bear), chars(g, g.objects[bear]!).keywords.some((k) => k.id === 'haste')]).toEqual(['battlefield', true]);
  });

  it('Subtlety: a creature spell, to the top or the bottom as its owner likes', () => {
    let g = table(['Subtlety']);
    const bear = give(g, 'alice', 'Bear', 'hand');
    mana(g, 'alice', { G: 1, C: 1 });
    g = act(act(g, { type: 'cast', player: 'alice', object: bear } as never), { type: 'pass', player: 'alice' });
    mana(g, 'bob', { U: 2, C: 2 });
    g = settle(cast(g, 'bob', 'Subtlety'), { trigger_targets: { kind: 'trigger_targets', targets: [[on(bear)]] } as never, choose_option: (p) => (expect((p as { player: string }).player).toBe('alice'), option('bottom')) });
    expect([zone(g, bear), g.zones.library.alice!.at(-1)]).toEqual(['library', bear]);
  });

  it('Sudden Substitution: a creature for a spell — and the spell’s new controller may aim it anew', () => {
    let g = table(['Sudden Substitution']);
    const bear = give(g, 'bob', 'Bear', 'battlefield');
    mana(g, 'alice', { R: 1 });
    const shock = give(g, 'alice', 'Shock', 'hand');
    g = act(act(g, { type: 'cast', player: 'alice', object: shock, targets: [[at('bob')]] } as never), { type: 'pass', player: 'alice' });
    mana(g, 'bob', { U: 2, C: 2 });
    g = settle(cast(g, 'bob', 'Sudden Substitution', { targets: [[on(shock)], [on(bear)]] }), { copy_targets: (p) => (expect((p as { player: string }).player).toBe('bob'), { kind: 'copy_targets', targets: [[at('alice')]] }) as never });
    expect([g.objects[bear]!.controller, g.players.alice!.life, g.players.bob!.life]).toEqual(['alice', 18, 20]);
  });
});

describe('the rest of the new wordings', () => {
  it('Dwarven Armorer: a +0/+1 counter or a +1/+0 counter', () => {
    for (const [choice, size] of [['a +0/+1 counter', [2, 3]], ['a +1/+0 counter', [3, 2]]] as const) {
      let g = table(['Dwarven Armorer']);
      const dwarf = give(g, 'alice', 'Dwarven Armorer', 'battlefield');
      const bear = give(g, 'alice', 'Bear', 'battlefield');
      const card = give(g, 'alice', 'Insight', 'hand');
      mana(g, 'alice', { R: 1 });
      g = settle(act(g, { type: 'activate', player: 'alice', object: dwarf, ability: 0, targets: [[on(bear)]], costs: { discard: [card] } } as never), { choose_option: option(choice) });
      expect([chars(g, g.objects[bear]!).power, chars(g, g.objects[bear]!).toughness]).toEqual(size);
    }
  });

  it('Dwarven Scorcher: 1 to the creature, unless its controller takes 2', () => {
    for (const take of [true, false]) {
      let g = table(['Dwarven Scorcher']);
      const dwarf = give(g, 'alice', 'Dwarven Scorcher', 'battlefield');
      const elf = give(g, 'bob', 'Elf', 'battlefield');
      g = settle(act(g, { type: 'activate', player: 'alice', object: dwarf, ability: 0, targets: [[on(elf)]] } as never), {
        choose_option: (p) => {
          const { player, options } = p as { player: string; options: string[] };
          expect(player).toBe('bob');
          return option(take ? options[0]! : options.at(-1)!);
        },
      });
      expect([zone(g, elf), g.players.bob!.life]).toEqual(take ? ['battlefield', 18] : ['graveyard', 20]);
    }
  });

  it('Invert: up to two creatures switched', () => {
    let g = table(['Invert // Invent', vanilla('Wall', 'Creature — Wall', '{1}', '', { power: '1', toughness: '4' })]);
    const [a, b] = [give(g, 'alice', 'Wall', 'battlefield'), give(g, 'bob', 'Wall', 'battlefield')];
    mana(g, 'alice', { U: 1 });
    g = settle(cast(g, 'alice', 'Invert // Invent', { targets: [[on(a), on(b)]] }));
    expect([zone(g, a), zone(g, b)]).toEqual(['battlefield', 'battlefield']);
    expect([chars(g, g.objects[a]!).power, chars(g, g.objects[a]!).toughness]).toEqual([4, 1]);
  });

  it('Teferi, Who Slows the Sunset: yours untapped, theirs tapped; the emblem untaps and draws on every opponent’s turn', () => {
    let g = table(['Teferi, Who Slows the Sunset'], { players: 3 });
    const teferi = give(g, 'alice', 'Teferi, Who Slows the Sunset', 'battlefield');
    g.objects[teferi]!.counters.loyalty = 8;
    const ring = give(g, 'alice', 'Sol Ring', 'battlefield');
    g.objects[ring]!.tapped = true;
    const bear = give(g, 'bob', 'Bear', 'battlefield');
    const up = settle(act(g, { type: 'activate', player: 'alice', object: teferi, ability: 0, targets: [[on(ring)], [on(bear)], []] } as never));
    expect([up.objects[ring]!.tapped, up.objects[bear]!.tapped, up.players.alice!.life]).toEqual([false, true, 22]);
    g = settle(act(g, { type: 'activate', player: 'alice', object: teferi, ability: 2 } as never));
    for (const id of g.zones.hand.alice!.splice(3)) { g.zones.library.alice!.push(id); g.objects[id]!.zone = 'library'; }
    const hand = 3;
    g = toStep(g, 'draw', 'bob');
    expect([g.zones.hand.alice!.length, g.objects[ring]!.tapped]).toEqual([hand + 1, false]);
    g = toStep(g, 'draw', 'carol');
    expect(g.zones.hand.alice).toHaveLength(hand + 2);
  });

  it("Zoyowa's Justice: shuffled away, and its owner discovers its mana value", () => {
    let g = table(["Zoyowa's Justice"]);
    const rock = give(g, 'bob', 'Rock', 'battlefield');
    const [big, elf] = onTop(g, 'bob', 'Big Rock', 'Elf');
    void big;
    // (Whatever the shuffle makes of it: the card found has mana value 2 or less.)
    void elf;
    mana(g, 'alice', { R: 1, C: 1 });
    let asked = '';
    g = settle(cast(g, 'alice', "Zoyowa's Justice", { targets: [[on(rock)]] }), { cast_free: (p, s) => { asked = `${(p as { player: string }).player} ${s.cards[s.objects[(p as { object: string }).object]!.card]!.cmc <= 2}`; return { kind: 'cast_free', cast: false } as never; } });
    expect(zone(g, rock)).not.toBe('battlefield');
    expect(asked).toBe('bob true');
  });

  it('Bottle-Cap Blast: a tapped Treasure for each point too many — for a permanent, not a player', () => {
    for (const [target, made] of [['bear', 3], ['bob', 0]] as const) {
      let g = table(['Bottle-Cap Blast']);
      const bear = give(g, 'bob', 'Bear', 'battlefield');
      mana(g, 'alice', { R: 1, C: 4 });
      g = settle(cast(g, 'alice', 'Bottle-Cap Blast', { targets: [[target === 'bear' ? on(bear) : at('bob')]] }));
      const treasures = tokensOf(g, 'alice');
      expect([treasures.length, treasures.every((id) => g.objects[id]!.tapped)]).toEqual([made, true]);
    }
  });

  it("Abdel Adrian, Gorion's Ward: any number exiled until he leaves, a Soldier for each", () => {
    let g = table(["Abdel Adrian, Gorion's Ward"]);
    const [ring, forest] = [give(g, 'alice', 'Sol Ring', 'battlefield'), give(g, 'alice', 'Forest', 'battlefield')];
    const rock = give(g, 'alice', 'Rock', 'battlefield');
    mana(g, 'alice', { W: 1, C: 4 });
    const abdel = give(g, 'alice', "Abdel Adrian, Gorion's Ward", 'hand');
    g = settle(act(g, { type: 'cast', player: 'alice', object: abdel } as never), { choose_objects: (p) => (expect((p as { candidates: string[] }).candidates.sort()).toEqual([ring, rock].sort()), pick(ring, rock)) });
    expect([zone(g, ring), zone(g, rock), zone(g, forest), tokensOf(g, 'alice').length]).toEqual(['exile', 'exile', 'battlefield', 2]);
    mana(g, 'alice', { R: 2 });
    for (let i = 0; i < 2; i++) { mana(g, 'alice', { R: 1 }); g = settle(cast(g, 'alice', 'Shock', { targets: [[on(abdel)]] })); }
    expect([zone(g, abdel), zone(g, ring), zone(g, rock)]).toEqual(['graveyard', 'battlefield', 'battlefield']);
  });

  it('Clown Car: a die for each X — a Clown for an odd one, a counter for an even one', () => {
    let g = table(['Clown Car']);
    mana(g, 'alice', { C: 5 });
    const car = give(g, 'alice', 'Clown Car', 'hand');
    g = settle(act(g, { type: 'cast', player: 'alice', object: car, x: 5 } as never));
    const [clowns, counters] = [tokensOf(g, 'alice').length, g.objects[car]!.counters['+1/+1'] ?? 0];
    expect(clowns + counters).toBe(5);
    if (clowns) expect(chars(g, g.objects[tokensOf(g, 'alice')[0]!]!).types).toEqual(expect.arrayContaining(['Artifact', 'Creature']));
  });

  it('Trickbind: the ability countered, and that permanent’s abilities gone for the turn', () => {
    let g = table(['Trickbind', vanilla('Pinger', 'Artifact', '{2}', '{1}: Pinger deals 1 damage to any target.\n{T}: Add {C}.')]);
    const pinger = give(g, 'alice', 'Pinger', 'battlefield');
    mana(g, 'alice', { C: 2 });
    g = act(g, { type: 'activate', player: 'alice', object: pinger, ability: 0, targets: [[at('bob')]] } as never);
    const entry = (g.stack[0] as { id: string }).id;
    g = act(g, { type: 'pass', player: 'alice' });
    mana(g, 'bob', { U: 1, C: 1 });
    g = settle(cast(g, 'bob', 'Trickbind', { targets: [[{ kind: 'ability', entry }]] }));
    expect(g.players.bob!.life).toBe(20);
    expect(apply(g, { type: 'activate', player: 'alice', object: pinger, ability: 0, targets: [[at('bob')]] } as never).ok).toBe(false);
    expect(apply(g, { type: 'activate_mana', player: 'alice', object: pinger, ability: 0 } as never).ok).toBe(false);
    g = toStep(toStep(g, 'main1', 'bob'), 'main1', 'alice');
    expect(apply(g, { type: 'activate_mana', player: 'alice', object: pinger, ability: 0 } as never).ok).toBe(true);
  });

  it('Mandate of Peace: combat is over, the stack is exiled, and the second main phase begins', () => {
    let g = table(['Mandate of Peace']);
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    g = settle(g, { declare_attackers: { kind: 'declare_attackers', attacks: [{ attacker: bear, target: at('bob') }] } as never }, (s) => s.step === 'declare_attackers' && s.priority !== null);
    g = act(g, { type: 'pass', player: 'alice' });
    mana(g, 'bob', { W: 1, C: 1 });
    const mandate = give(g, 'bob', 'Mandate of Peace', 'hand');
    g = act(g, { type: 'cast', player: 'bob', object: mandate } as never);
    g = settle(g, {}, (s) => s.step !== 'declare_attackers');
    expect([g.step, g.combat, zone(g, mandate), g.players.bob!.life, g.active]).toEqual(['main2', null, 'exile', 20, 'alice']);
    const insight = give(g, 'alice', 'Insight', 'hand');
    expect(castable(g, 'alice', insight)).toBe(false);
  });

  it("Biomancer's Familiar: the next adapt puts the counters on whatever is there", () => {
    let g = table(["Biomancer's Familiar", vanilla('Shark', 'Creature — Shark', '{3}', '{4}: Adapt 2.')]);
    const familiar = give(g, 'alice', "Biomancer's Familiar", 'battlefield');
    const shark = give(g, 'alice', 'Shark', 'battlefield');
    const adapt = () => { mana(g, 'alice', { C: 2 }); g = settle(act(g, { type: 'activate', player: 'alice', object: shark, ability: 0 } as never)); };
    adapt();
    expect(g.objects[shark]!.counters['+1/+1']).toBe(2);
    adapt();
    expect(g.objects[shark]!.counters['+1/+1']).toBe(2);
    g = settle(act(g, { type: 'activate', player: 'alice', object: familiar, ability: 0, targets: [[on(shark)]] } as never));
    adapt();
    adapt();
    expect(g.objects[shark]!.counters['+1/+1']).toBe(4);
  });

  it('Void Mirror: a spell no colored mana was spent on is countered — whatever its color, and whoever cast it', () => {
    const g = table(['Void Mirror']);
    give(g, 'bob', 'Void Mirror', 'battlefield');
    const survives = (name: string, pool: Parameters<typeof mana>[2]) => {
      const s = structuredClone(g);
      mana(s, 'alice', pool);
      const id = give(s, 'alice', name, 'hand');
      return zone(settle(act(s, { type: 'cast', player: 'alice', object: id } as never)), id) === 'battlefield';
    };
    expect([survives('Rock', { C: 2 }), survives('Rock', { C: 1, G: 1 }), survives('Bear', { C: 1, G: 1 })]).toEqual([false, true, true]);
    const free = settle(cast(g, 'alice', 'Insight'));
    expect(free.zones.hand.alice).toHaveLength(g.zones.hand.alice!.length - 1);
  });

  it("Wernog, Rider's Chaplain: each opponent investigates or loses 1 life; you, once and once for each who did", () => {
    let g = table(["Wernog, Rider's Chaplain"], { players: 4 });
    mana(g, 'alice', { W: 1, B: 1 });
    g = settle(cast(g, 'alice', "Wernog, Rider's Chaplain"), { may: [yes, no, yes] });
    expect(['alice', 'bob', 'carol', 'dave'].map((p) => [tokensOf(g, p).length, g.players[p]!.life])).toEqual([[3, 20], [1, 20], [0, 19], [1, 20]]);
  });

  it('Wheel of Misfortune: the highest pays for it; everyone but the lowest has a new hand', () => {
    let g = table(['Wheel of Misfortune'], { players: 3 });
    mana(g, 'alice', { R: 1, C: 2 });
    const chosen: Record<string, string> = { alice: '6', bob: '0', carol: '6' };
    const bobs = [...g.zones.hand.bob!];
    g = settle(cast(g, 'alice', 'Wheel of Misfortune'), { choose_option: (p) => option(chosen[(p as { player: string }).player]!) });
    expect(['alice', 'bob', 'carol'].map((p) => g.players[p]!.life)).toEqual([14, 20, 14]);
    expect([g.zones.hand.alice!.length, g.zones.hand.carol!.length, g.zones.hand.bob]).toEqual([7, 7, bobs]);
  });

  it('Dack Fayden, Helping Hand: a creature for each opponent, given away and goaded for good', () => {
    let g = table(['Dack Fayden, Helping Hand'], { players: 3 });
    const [, bear, , elf, later] = onTop(g, 'alice', 'Forest', 'Bear', 'Rock', 'Elf', 'Bear');
    mana(g, 'alice', { W: 2, C: 4 });
    g = settle(cast(g, 'alice', 'Dack Fayden, Helping Hand'), { choose_option: (p) => (expect((p as { options: string[] }).options).toEqual(['bob', 'carol']), option('carol')) });
    expect([g.objects[bear!]!.controller, g.objects[elf!]!.controller, zone(g, later!), g.objects[bear!]!.owner]).toEqual(['carol', 'bob', 'library', 'alice']);
    // Bob's Elf has to attack, and not Alice — on his second turn as on his first.
    const discard = (p: unknown, s: GameState) => ({ kind: 'discard_to_hand_size', objects: s.zones.hand[(p as { player: string }).player]!.slice(0, (p as { count: number }).count) }) as never;
    const elfAttacks = { kind: 'declare_attackers', attacks: [{ attacker: elf, target: at('carol') }] } as never;
    const attackers = (p: unknown) => ((p as { player: string }).player === 'bob' ? elfAttacks : (p as { player: string }).player === 'carol' ? ({ kind: 'declare_attackers', attacks: [{ attacker: bear, target: at('bob') }] } as never) : ({ kind: 'declare_attackers', attacks: [] } as never));
    g = settle(g, { declare_attackers: attackers, declare_blockers: { kind: 'declare_blockers', blocks: [] } as never, discard_to_hand_size: discard }, (s) => s.active === 'alice' && s.turn > 1 && s.priority !== null);
    expect(g.objects[elf!]!.goadedBy).toEqual(['alice']);
    g = settle(g, { discard_to_hand_size: discard, declare_attackers: { kind: 'declare_attackers', attacks: [] } as never }, (s) => s.pending?.kind === 'declare_attackers' && s.active === 'bob');
    expect(apply(g, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [] } } as never).ok).toBe(false);
    expect(apply(g, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [{ attacker: elf, target: at('alice') }] } } as never).ok).toBe(false);
    expect(apply(g, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [{ attacker: elf, target: at('carol') }] } } as never).ok).toBe(true);
  });

  it('Emperor of Bones: a creature card he exiled comes back for a turn, with a finality counter', () => {
    let g = table(['Emperor of Bones']);
    const emperor = give(g, 'alice', 'Emperor of Bones', 'battlefield');
    const bear = give(g, 'bob', 'Bear', 'graveyard');
    g = settle(g, { trigger_targets: { kind: 'trigger_targets', targets: [[on(bear)]] } as never }, (s) => zone(s, bear) === 'exile' && !s.stack.length && s.priority === 'alice');
    mana(g, 'alice', { B: 1, C: 1 });
    g = settle(act(g, { type: 'activate', player: 'alice', object: emperor, ability: 0 } as never), {}, (s) => !s.stack.length && s.priority !== null && !s.pending && zone(s, bear) === 'battlefield');
    expect([g.objects[bear]!.controller, g.objects[bear]!.counters.finality, chars(g, g.objects[bear]!).keywords.some((k) => k.id === 'haste')]).toEqual(['alice', 1, true]);
    g = settle(toStep(g, 'end'));
    expect(zone(g, bear)).toBe('exile');
  });
});

describe('counters with a rule of their own', () => {
  it('a finality counter: exiled instead of put into a graveyard from the battlefield (CR 122.1h), and only then', () => {
    let g = table([]);
    const bear = give(g, 'bob', 'Bear', 'battlefield');
    g.objects[bear]!.counters.finality = 1;
    mana(g, 'alice', { R: 1 });
    g = settle(cast(g, 'alice', 'Shock', { targets: [[on(bear)]] }));
    expect(zone(g, bear)).toBe('exile');
  });

  it('a hone counter: +1/+0 for the creature the Equipment is attached to (CR 122.1j)', () => {
    const g = table([vanilla('Sword', 'Artifact — Equipment', '{1}', 'Equip {1}')]);
    const [bear, sword] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Sword', 'battlefield')];
    g.objects[sword]!.counters.hone = 2;
    expect(chars(g, g.objects[bear]!).power).toBe(2);
    g.objects[sword]!.attachedTo = { id: bear, zcc: g.objects[bear]!.zcc };
    g.clock++;
    expect([chars(g, g.objects[bear]!).power, chars(g, g.objects[bear]!).toughness]).toEqual([4, 2]);
  });
});
