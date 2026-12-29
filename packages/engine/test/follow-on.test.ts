import { describe, expect, it } from 'vitest';
import { legalActions, power, type Action, type GameState } from '../src/index.js';
import { act, give, toStep } from './helpers.js';
import { on, settle, vanilla, type Reply } from './cedh.js';
import { cast, DISCARD, free, game, hit, lands, onTop, pickNamed, tokens, use, yes, zone, type Kinds } from './printed.js';

/** Cards whose last sentence goes on about what the ones before it did, as printed (one-by-one-cards.json). */
const at = (player: string) => ({ kind: 'player', player }) as never;
const counters = (g: GameState, id: string) => g.objects[id]!.counters;
const option = (says: RegExp): Kinds => ({ choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options.find((x) => says.test(x))! }) });
const mana = (g: GameState, n = 8) => Object.assign(g.players.alice!.pool, { W: n, U: n, B: n, R: n, G: n, C: n });
/** On to Alice's next `step`, whatever it puts on the stack resolved. */
const nextTurn = (g: GameState, step: GameState['step'], replies: Kinds = {}): GameState => {
  const turn = g.turn;
  const there = (x: GameState) => x.turn > turn && x.active === 'alice' && x.step === step && !x.pending && !x.stack.length;
  return settle(g, { ...DISCARD, declare_attackers: { kind: 'declare_attackers', attacks: [] }, declare_blockers: { kind: 'declare_blockers', blocks: [] }, ...replies }, there);
};
const takeAll: Reply = (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates });
const crew = (g: GameState, vehicle: string): GameState => {
  const found = legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === vehicle)!;
  return act(g, found as Action);
};

describe('what came before, once more', () => {
  it('Tezzeret, Master of the Bridge: every artifact card among the ten, the rest stays in exile', () => {
    let g = game(['Tezzeret, Master of the Bridge']);
    const tezzeret = give(g, 'alice', 'Tezzeret, Master of the Bridge', 'battlefield');
    counters(g, tezzeret).loyalty = 8;
    const top = onTop(g, 'alice', 'Rock', 'Bear', 'Sol Ring', 'Insight');
    g = settle(use(g, 'alice', tezzeret, /top ten/));
    expect(top.map((x) => zone(g, x))).toEqual(['battlefield', 'exile', 'battlefield', 'exile']);
  });

  it('Vivien, Monsters’ Advocate: the counter of your choice on the token', () => {
    let g = game(["Vivien, Monsters' Advocate"]);
    const vivien = give(g, 'alice', "Vivien, Monsters' Advocate", 'battlefield');
    counters(g, vivien).loyalty = 3;
    g = settle(use(g, 'alice', vivien, /Beast/), option(/vigilance/));
    const [beast] = tokens(g, 'alice', 'Beast');
    expect(counters(g, beast!)).toMatchObject({ vigilance: 1 });
  });

  it('Modify Memory: three cards if both belong to others now, none if one is yours', () => {
    for (const [first, second, drawn] of [['bob', 'carol', 3], ['alice', 'bob', 0]] as const) {
      let g = game([free('Modify Memory')], { players: 3 });
      const [a, b] = [give(g, first, 'Bear', 'battlefield'), give(g, second, 'Giant', 'battlefield')];
      const spell = give(g, 'alice', 'Modify Memory', 'hand');
      const before = g.zones.hand.alice!.length;
      g = settle(cast(g, 'alice', spell, { targets: [[on(a), on(b)]] }));
      expect(g.objects[a]!.controller).toBe(second);
      expect(g.zones.hand.alice).toHaveLength(before - 1 + drawn);
    }
  });

  it('Lantern of Revealing: the card that was not put onto the battlefield may go to the bottom', () => {
    for (const [name, may, bottom] of [['Bear', true, true], ['Bear', false, false], ['Forest', true, false]] as const) {
      let g = game(['Lantern of Revealing']);
      const lantern = give(g, 'alice', 'Lantern of Revealing', 'battlefield');
      const [first, giant] = onTop(g, 'alice', name, 'Giant');
      mana(g);
      g = settle(use(g, 'alice', lantern, /Look at the top card/), { may: { kind: 'may', yes: may }, choose_objects: takeAll });
      expect(zone(g, first!)).toBe(name === 'Forest' ? 'battlefield' : 'library');
      expect(g.zones.library.alice!.at(-1) === first).toBe(bottom);
      expect(g.zones.library.alice![0]).toBe(name === 'Forest' || bottom ? giant : first);
    }
  });

  it("N'Yami-Class Mother Ship: a permanent card you leave, or any other card, goes to the hand", () => {
    for (const [name, takes, where] of [['Bear', true, 'battlefield'], ['Bear', false, 'hand'], ['Insight', true, 'hand']] as const) {
      let g = game(["N'Yami-Class Mother Ship"]);
      const ship = give(g, 'alice', "N'Yami-Class Mother Ship", 'battlefield');
      give(g, 'alice', 'Giant', 'battlefield');
      const [first] = onTop(g, 'alice', name);
      g = settle(crew(g, ship), {}, (x) => !x.stack.length && !x.pending);
      g = hit(g, 'bob', [ship], { choose_objects: takes ? takeAll : { kind: 'choose_objects', objects: [] } });
      expect(zone(g, first!)).toBe(where);
    }
  });

  it('Bucolic Ranch: into the hand, and then there is nothing to put on the bottom', () => {
    for (const [name, where, bottom] of [['Horse', 'hand', false], ['Bear', 'library', true]] as const) {
      let g = game(['Bucolic Ranch', vanilla('Horse', 'Creature — Horse Mount', '{G}', '', { power: '1', toughness: '1' })]);
      const ranch = give(g, 'alice', 'Bucolic Ranch', 'battlefield');
      const [first] = onTop(g, 'alice', name);
      mana(g);
      g = settle(use(g, 'alice', ranch, /Look at the top card/), { ...yes, choose_objects: takeAll });
      expect(zone(g, first!)).toBe(where);
      expect(g.zones.library.alice!.at(-1) === first).toBe(bottom);
    }
  });

  it('Elspeth Conquers Death: the counter of your choice on the card that came back', () => {
    let g = game(['Elspeth Conquers Death']);
    const saga = give(g, 'alice', 'Elspeth Conquers Death', 'battlefield');
    counters(g, saga).lore = 2;
    const bear = give(g, 'alice', 'Bear', 'graveyard');
    g = nextTurn(g, 'main1', option(/\+1/));
    expect(zone(g, bear)).toBe('battlefield');
    expect(counters(g, bear)).toMatchObject({ '+1/+1': 1 });
    expect(zone(g, saga)).toBe('graveyard');
  });

  it('Skullwinder: your card, and one for the opponent you choose', () => {
    let g = game([free('Skullwinder')], { players: 3 });
    const [mine, theirs, other] = [give(g, 'alice', 'Bear', 'graveyard'), give(g, 'carol', 'Giant', 'graveyard'), give(g, 'bob', 'Giant', 'graveyard')];
    g = settle(cast(g, 'alice', give(g, 'alice', 'Skullwinder', 'hand')), {
      ...option(/Carol/),
      choose_objects: takeAll,
    });
    expect([zone(g, mine), zone(g, theirs), zone(g, other)]).toEqual(['hand', 'hand', 'graveyard']);
  });

  it('Flood of Tears: four or more nontoken permanents of yours', () => {
    for (const n of [3, 4]) {
      let g = game([free('Flood of Tears')]);
      for (let i = 0; i < n; i++) give(g, 'alice', 'Bear', 'battlefield');
      give(g, 'bob', 'Bear', 'battlefield');
      const giant = give(g, 'alice', 'Giant', 'hand');
      g = settle(cast(g, 'alice', give(g, 'alice', 'Flood of Tears', 'hand')), { ...yes, choose_objects: pickNamed('Giant') });
      expect(zone(g, giant)).toBe(n === 4 ? 'battlefield' : 'hand');
      expect(g.zones.battlefield.filter((x) => g.objects[x]!.card === 'Bear')).toHaveLength(0);
    }
  });

  it('Fandaniel, Telophoroi Ascian: 2 life for each instant and sorcery card in your graveyard, not theirs', () => {
    for (const has of [true, false]) {
      let g = game(['Fandaniel, Telophoroi Ascian']);
      give(g, 'alice', 'Fandaniel, Telophoroi Ascian', 'battlefield');
      for (const card of ['Pain', 'Insight', 'Bear']) give(g, 'alice', card, 'graveyard');
      give(g, 'bob', 'Pain', 'graveyard');
      const bear = has ? give(g, 'bob', 'Bear', 'battlefield') : undefined;
      g = settle(toStep(g, 'end'), { ...yes, choose_objects: takeAll });
      expect(g.players.bob!.life).toBe(has ? 20 : 16);
      if (bear) expect(zone(g, bear)).toBe('graveyard');
    }
  });

  it('The Death of Gwen Stacy: a player with no card to discard loses the life', () => {
    let g = game(['The Death of Gwen Stacy']);
    const saga = give(g, 'alice', 'The Death of Gwen Stacy', 'battlefield');
    counters(g, saga).lore = 1;
    g = nextTurn(g, 'upkeep');
    g.zones.hand.bob = [];
    const life = [g.players.alice!.life, g.players.bob!.life];
    g = settle(g, { ...yes, discard: (p, x) => ({ kind: 'discard', objects: x.zones.hand[p.player as string]!.slice(0, 1) }) }, (x) => x.step === 'main1' && !x.pending && !x.stack.length);
    expect([g.players.alice!.life, g.players.bob!.life]).toEqual([life[0], life[1]! - 3]);
  });

  it('Bill Ferny, Bree Swindler: the Horse changes hands, he leaves combat', () => {
    let g = game(['Bill Ferny, Bree Swindler', vanilla('Horse', 'Creature — Horse', '{G}', '', { power: '1', toughness: '1' })]);
    const [bill, horse, blocker] = [give(g, 'alice', 'Bill Ferny, Bree Swindler', 'battlefield'), give(g, 'alice', 'Horse', 'battlefield'), give(g, 'bob', 'Giant', 'battlefield')];
    g = hit(g, 'bob', [bill], {
      declare_blockers: { kind: 'declare_blockers', blocks: [{ blocker, attacker: bill }] },
      trigger_targets: { kind: 'trigger_targets', modes: [1], targets: [[at('bob')], [on(horse)]] },
    });
    expect(g.objects[horse]!.controller).toBe('bob');
    expect(zone(g, bill)).toBe('battlefield');
    expect(tokens(g, 'alice', 'Treasure')).toHaveLength(3);
  });

  it('Amalia Benavides Aguirre: exactly 20', () => {
    for (const [plus, left] of [[17, 0], [16, 1]] as const) {
      let g = game(['Amalia Benavides Aguirre']);
      const amalia = give(g, 'alice', 'Amalia Benavides Aguirre', 'battlefield');
      counters(g, amalia)['+1/+1'] = plus;
      give(g, 'bob', 'Bear', 'battlefield');
      onTop(g, 'alice', 'Bear'); // explores: one more counter
      lands(g, 'alice', 3);
      g = settle(cast(g, 'alice', give(g, 'alice', 'Costly', 'hand')), yes);
      expect(power(g, g.objects[amalia]!)).toBe(plus + 3);
      expect(g.zones.battlefield.filter((x) => g.objects[x]!.card === 'Bear')).toHaveLength(left);
    }
  });

  it('Kain, Traitorous Dragoon: that much for you as he changes sides', () => {
    let g = game(['Kain, Traitorous Dragoon']);
    const kain = give(g, 'alice', 'Kain, Traitorous Dragoon', 'battlefield');
    const [hand, life, n] = [g.zones.hand.alice!.length, g.players.alice!.life, power(g, g.objects[kain]!)];
    g = hit(g, 'bob', [kain]);
    expect(g.objects[kain]!.controller).toBe('bob');
    expect(g.zones.hand.alice).toHaveLength(hand + n);
    expect(tokens(g, 'alice', 'Treasure')).toHaveLength(n);
    expect(g.players.alice!.life).toBe(life - n);
  });

  it('Lost in the Woods: the revealed card goes to the bottom, Forest or not', () => {
    for (const [name, damage] of [['Forest', 0], ['Rock', 2]] as const) {
      let g = game(['Lost in the Woods']);
      give(g, 'bob', 'Lost in the Woods', 'battlefield');
      const bear = give(g, 'alice', 'Bear', 'battlefield');
      const [card] = onTop(g, 'bob', name);
      g = hit(g, 'bob', [bear]);
      expect(g.players.bob!.life).toBe(20 - damage);
      expect(g.zones.library.bob!.at(-1)).toBe(card);
    }
  });

  it('Blow Your House Down: only the Walls among them', () => {
    let g = game([free('Blow Your House Down')]);
    const [bear, giant] = [give(g, 'bob', 'Bear', 'battlefield'), give(g, 'bob', 'Giant', 'battlefield')];
    g = settle(cast(g, 'alice', give(g, 'alice', 'Blow Your House Down', 'hand'), { targets: [[on(bear), on(giant)]] }));
    expect([zone(g, bear), zone(g, giant)]).toEqual(['battlefield', 'battlefield']);
  });

  it('Skull Raid: a card for each they were short', () => {
    let g = game([free('Skull Raid')]);
    g.zones.hand.bob = [];
    give(g, 'bob', 'Bear', 'hand');
    const before = g.zones.hand.alice!.length;
    g = settle(cast(g, 'alice', give(g, 'alice', 'Skull Raid', 'hand'), { targets: [[at('bob')]] }));
    expect(g.zones.hand.bob).toHaveLength(0);
    expect(g.zones.hand.alice).toHaveLength(before + 1);
  });

  it('Glowspore Shaman: a land card from the graveyard on top', () => {
    let g = game([free('Glowspore Shaman')]);
    const [bear, forest, rock] = onTop(g, 'alice', 'Bear', 'Forest', 'Rock');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Glowspore Shaman', 'hand')), { choose_objects: pickNamed('Forest') });
    expect(g.zones.library.alice![0]).toBe(forest);
    expect([zone(g, bear!), zone(g, rock!)]).toEqual(['graveyard', 'graveyard']);
  });

  it('Worldfire: everything, and 1 life', () => {
    let g = game([free('Worldfire')]);
    for (const p of ['alice', 'bob'] as const) give(g, p, 'Bear', 'battlefield');
    give(g, 'bob', 'Rock', 'graveyard');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Worldfire', 'hand')));
    expect([g.zones.battlefield.length, g.zones.hand.alice!.length, g.zones.hand.bob!.length, g.zones.graveyard.bob!.length]).toEqual([0, 0, 0, 0]);
    expect([g.players.alice!.life, g.players.bob!.life]).toEqual([1, 1]);
  });

  it('Canopy Gargantuan: by each one’s own toughness', () => {
    let g = game(['Canopy Gargantuan']);
    const big = give(g, 'alice', 'Canopy Gargantuan', 'battlefield');
    const [bear, giant] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Giant', 'battlefield')];
    g = nextTurn(g, 'upkeep');
    expect([counters(g, bear)['+1/+1'], counters(g, giant)['+1/+1'], counters(g, big)['+1/+1']]).toEqual([2, 5, undefined]);
  });

  it('Meathook Massacre II: 3 life, or the creature', () => {
    for (const pays of [true, false]) {
      let g = game(['Meathook Massacre II']);
      give(g, 'alice', 'Meathook Massacre II', 'battlefield');
      const bear = give(g, 'bob', 'Bear', 'battlefield');
      g = settle(cast(g, 'alice', give(g, 'alice', 'Pain', 'hand'), { targets: [[on(bear)]] }), { pay: { kind: 'pay', pay: pays } });
      expect(g.players.bob!.life).toBe(pays ? 17 : 20);
      expect(zone(g, bear)).toBe(pays ? 'graveyard' : 'battlefield');
      if (!pays) expect([g.objects[bear]!.controller, counters(g, bear).finality]).toEqual(['alice', 1]);
    }
  });

  it('Yes Man, Personal Securitron: they have him, you have two cards', () => {
    let g = game(['Yes Man, Personal Securitron']);
    const man = give(g, 'alice', 'Yes Man, Personal Securitron', 'battlefield');
    const before = g.zones.hand.alice!.length;
    g = settle(use(g, 'alice', man, /gains control/, { targets: [[at('bob')]] }));
    expect(g.objects[man]!.controller).toBe('bob');
    expect(g.zones.hand.alice).toHaveLength(before + 2);
    expect(counters(g, man).quest).toBe(1);
  });

  it('Andúril, Flame of the West: attacking with a legend, or only tapped', () => {
    for (const [name, damage] of [['Legend', 2 + 3 + 2], ['Bear', 2 + 3]] as const) {
      let g = game(['Andúril, Flame of the West']);
      const [sword, bearer] = [give(g, 'alice', 'Andúril, Flame of the West', 'battlefield'), give(g, 'alice', name, 'battlefield')];
      g.objects[sword]!.attachedTo = { id: bearer, zcc: g.objects[bearer]!.zcc };
      g = hit(g, 'bob', [bearer]);
      expect(tokens(g, 'alice', 'Spirit').map((x) => g.objects[x]!.tapped)).toEqual([true, true]);
      expect(g.players.bob!.life).toBe(20 - damage);
    }
  });
});
