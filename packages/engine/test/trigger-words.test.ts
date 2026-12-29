import { describe, expect, it } from 'vitest';
import { chars, legalActions, power, toughness, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { on, settle, vanilla } from './cedh.js';
import { cast, DISCARD, free, game, hit, pickNamed, tokens, use, yes, zone, type Kinds } from './printed.js';

/** What triggers an ability (CR 603.2), read from its parts and seen by the engine: the cards as printed. */
const calm: Kinds = { ...DISCARD, declare_attackers: { kind: 'declare_attackers', attacks: [] }, declare_blockers: { kind: 'declare_blockers', blocks: [] } };
const until = (g: GameState, player: string, step: string, replies: Kinds = {}): GameState => settle(g, { ...calm, ...replies }, (x) => x.active === player && x.step === step && !x.pending && !x.stack.length);
const mana = (g: GameState, player = 'alice', n = 9) => Object.assign(g.players[player]!.pool, { W: n, U: n, B: n, R: n, G: n, C: n });
const spell = (g: GameState, name: string, more: object = {}, replies: Kinds = {}, by = 'alice') => {
  g.priority = by;
  return settle(cast(g, by, give(g, by, name, 'hand'), more), replies);
};
const aim = (player: string) => ({ kind: 'player' as const, player });
const at = (...targets: object[]): Kinds => ({ trigger_targets: { kind: 'trigger_targets', targets: targets.map((t) => [t]) } as never });
const n = (g: GameState, id: string, counter = '+1/+1') => g.objects[id]!.counters[counter] ?? 0;
const size = (g: GameState, id: string) => [power(g, g.objects[id]!), toughness(g, g.objects[id]!)];
const has = (g: GameState, id: string, k: string) => chars(g, g.objects[id]!).keywords.some((x) => x.id === k);
const hand = (g: GameState, player = 'alice') => g.zones.hand[player]!.length;
const life = (g: GameState, player = 'alice') => g.players[player]!.life;
const field = (g: GameState, name: string, player = 'alice') => give(g, player, name, 'battlefield');

const KILL = vanilla('Kill', 'Instant', '{0}', 'Destroy target permanent.');
const BURN = vanilla('Burn', 'Instant', '{0}', 'Burn deals 3 damage to any target.');
const ALL = vanilla('Sweep', 'Sorcery', '{0}', 'Sweep deals 3 damage to each creature and each player.');
const TAP = vanilla('Freeze', 'Instant', '{0}', 'Tap up to two target creatures.');
const CHARM = vanilla('Charm', 'Instant', '{0}', 'Choose one —\n• You gain 1 life.\n• You lose 1 life.');
const PHASE = vanilla('Fade', 'Instant', '{0}', 'Target creature phases out.');
const RAISE = vanilla('Raise', 'Sorcery', '{0}', 'Return target creature card from your graveyard to the battlefield.');
const HYMN = vanilla('Hymn', 'Instant', '{0}', 'Target player discards their hand.');
const LOOT = vanilla('Loot', 'Sorcery', '{0}', 'Draw a card, then discard two cards.');

describe('damage, by whom and to whom (CR 120)', () => {
  it('Auntie Blyte: a source of yours, to you, as much as it was', () => {
    let g = game(['Auntie Blyte, Bad Influence', BURN]);
    const blyte = field(g, 'Auntie Blyte, Bad Influence');
    g = spell(g, 'Burn', { targets: [[aim('alice')]] });
    expect([life(g), n(g, blyte)]).toEqual([17, 3]);
    g = spell(g, 'Burn', { targets: [[aim('bob')]] });
    g = spell(g, 'Burn', { targets: [[aim('alice')]] }, {}, 'bob');
    expect([life(g), n(g, blyte)]).toEqual([14, 3]);
  });

  it('Satyr Firedancer and Blaze Commando see a spell that has left the stack, not a creature', () => {
    let g = game(['Satyr Firedancer', 'Blaze Commando', BURN]);
    field(g, 'Satyr Firedancer');
    field(g, 'Blaze Commando');
    const giant = field(g, 'Giant', 'bob');
    g = spell(g, 'Burn', { targets: [[aim('bob')]] }, at(on(giant)));
    expect([life(g, 'bob'), g.objects[giant]!.damage, tokens(g, 'alice', 'Soldier').length]).toEqual([17, 3, 2]);
    const bear = field(g, 'Bear');
    Object.assign(g.objects[bear]!, { sick: false });
    g = hit(g, 'bob', [bear]);
    expect([life(g, 'bob'), g.objects[giant]!.damage, tokens(g, 'alice', 'Soldier').length]).toEqual([15, 3, 2]);
  });

  it('Flesh Reaver: to a creature or an opponent, once each', () => {
    let g = game(['Flesh Reaver']);
    const reaver = field(g, 'Flesh Reaver');
    Object.assign(g.objects[reaver]!, { sick: false });
    g = hit(g, 'bob', [reaver]);
    expect([life(g), life(g, 'bob')]).toEqual([16, 16]);
  });

  it('Fall of Cair Andros: only the excess, only noncombat, only theirs (CR 120.10)', () => {
    let g = game(['Fall of Cair Andros', BURN]);
    field(g, 'Fall of Cair Andros');
    const [bear, giant, mine] = [field(g, 'Bear', 'bob'), field(g, 'Giant', 'bob'), field(g, 'Bear')];
    g = spell(g, 'Burn', { targets: [[on(giant)]] });
    g = spell(g, 'Burn', { targets: [[on(mine)]] });
    expect(tokens(g, 'alice', 'Orc Army')).toEqual([]);
    g = spell(g, 'Burn', { targets: [[on(bear)]] });
    const [army] = tokens(g, 'alice', 'Orc Army');
    expect([size(g, army!), zone(g, bear)]).toEqual([[1, 1], 'graveyard']);
  });

  it('Hercules: the first damage each turn, all of it dealt at once', () => {
    let g = game(['Hercules, Olympian Hero', BURN]);
    const hero = field(g, 'Hercules, Olympian Hero');
    g.objects[hero]!.counters = { '+1/+1': 5 };
    for (let i = 0; i < 2; i++) g = spell(g, 'Burn', { targets: [[on(hero)]] });
    expect(n(g, hero)).toBe(8);
  });
});

describe('what a permanent does (CR 701, 702)', () => {
  it('Watchful Radstag evolves: a copy of it, and not where the ability finds nothing bigger', () => {
    let g = game(['Watchful Radstag', vanilla('Pup', 'Creature — Dog', '{0}', '', { power: '1', toughness: '1' }), vanilla('Hulk', 'Creature — Giant', '{0}', '', { power: '6', toughness: '6' })]);
    const stag = field(g, 'Watchful Radstag');
    g = spell(g, 'Pup');
    expect([n(g, stag), tokens(g, 'alice', 'Watchful Radstag').length]).toEqual([0, 0]);
    g = spell(g, 'Hulk');
    expect([n(g, stag), tokens(g, 'alice', 'Watchful Radstag').length]).toEqual([1, 1]);
  });

  it('Relic Seeker: once, as it becomes renowned', () => {
    let g = game(['Relic Seeker']);
    const seeker = field(g, 'Relic Seeker');
    Object.assign(g.objects[seeker]!, { sick: false });
    const sword = give(g, 'alice', 'Sword', 'library');
    g = hit(g, 'bob', [seeker], { ...yes, search: { kind: 'search', objects: [sword] } as never });
    expect([zone(g, sword), n(g, seeker), g.objects[seeker]!.renowned]).toEqual(['hand', 1, true]);
  });

  it('crewing: Speedway Fanatic as it is tapped for it, Mobilizer Mech as the ability resolves (CR 702.122b, 702.122e)', () => {
    let g = game(['Speedway Fanatic', 'Mobilizer Mech', 'Ghost Ark']);
    const [fanatic, giant, mech, ark] = [field(g, 'Speedway Fanatic'), field(g, 'Giant'), field(g, 'Mobilizer Mech'), field(g, 'Ghost Ark')];
    g = act(g, { ...legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === mech)!, costs: { crew: [fanatic, giant] } } as Action);
    expect(g.stack).toHaveLength(2);
    g = settle(g, at(on(ark)));
    expect([has(g, mech, 'haste'), chars(g, g.objects[ark]!).types]).toEqual([true, expect.arrayContaining(['Artifact', 'Creature'])]);
  });

  it("Teferi's Imp: phasing out is seen as it goes, phasing in as it is back", () => {
    let g = game(["Teferi's Imp", PHASE]);
    const imp = field(g, "Teferi's Imp");
    g.zones.hand.alice = [];
    give(g, 'alice', 'Bear', 'hand');
    g = spell(g, 'Fade', { targets: [[on(imp)]] }, { discard: (p, s) => ({ kind: 'discard', objects: s.zones.hand.alice!.slice(0, 1) }) as never });
    expect([g.objects[imp]!.phasedOut, hand(g)]).toEqual(['directly', 0]);
    g = until(g, 'bob', 'main1');
    g = until(g, 'alice', 'upkeep');
    // One for the ability; the draw step hasn't come.
    expect([g.objects[imp]!.phasedOut, hand(g)]).toEqual([undefined, 1]);
  });

  it('Foe-Razer Regent: whoever of yours fought, counters at the end step', () => {
    let g = game(['Foe-Razer Regent', vanilla('Bite', 'Sorcery', '{0}', "Target creature you control fights target creature you don't control.")]);
    field(g, 'Foe-Razer Regent');
    const [giant, bear] = [field(g, 'Giant'), field(g, 'Bear', 'bob')];
    g = spell(g, 'Bite', { targets: [[on(giant)], [on(bear)]] });
    expect(n(g, giant)).toBe(0);
    g = until(g, 'alice', 'end');
    expect(n(g, giant)).toBe(2);
  });

  it('Aloe Alchemist: as it becomes plotted, from exile', () => {
    let g = game(['Aloe Alchemist']);
    mana(g);
    const [aloe, bear] = [give(g, 'alice', 'Aloe Alchemist', 'hand'), field(g, 'Bear')];
    g = settle(act(g, { type: 'plot', player: 'alice', object: aloe, autoTap: true } as Action), at(on(bear)));
    expect([zone(g, aloe), size(g, bear)]).toEqual(['exile', [5, 4]]);
  });

  it("Norn's Inquisitor: into a Phyrexian — the Incubator token", () => {
    let g = game([free("Norn's Inquisitor")]);
    mana(g);
    g = spell(g, "Norn's Inquisitor");
    const [egg] = tokens(g, 'alice', 'Incubator');
    g = settle(use(g, 'alice', egg!, /Transform/));
    expect([size(g, egg!), n(g, egg!)]).toEqual([[3, 3], 3]);
  });

  it('Siona: an Aura of yours, on a creature of yours', () => {
    let g = game(['Siona, Captain of the Pyleas', vanilla('Rags', 'Enchantment — Aura', '{0}', 'Enchant creature\nEnchanted creature gets +1/+1.')]);
    const siona = field(g, 'Siona, Captain of the Pyleas');
    const theirs = field(g, 'Bear', 'bob');
    g = spell(g, 'Rags', { targets: [[on(theirs)]] });
    expect(tokens(g, 'alice', 'Human Soldier')).toHaveLength(0);
    g = spell(g, 'Rags', { targets: [[on(siona)]] });
    expect(tokens(g, 'alice', 'Human Soldier')).toHaveLength(1);
  });
});

describe('what a player does', () => {
  it('Font of Agonies: life paid, not life lost; and paid for nothing counts nothing', () => {
    let g = game(['Font of Agonies', 'Mana Confluence' as never, BURN].filter((x) => x !== ('Mana Confluence' as never)).concat([vanilla('Sinkhole', 'Land', '', '{T}, Pay 2 life: Draw a card.')]));
    const [font, sink] = [field(g, 'Font of Agonies'), field(g, 'Sinkhole')];
    g = spell(g, 'Burn', { targets: [[aim('alice')]] });
    expect(n(g, font, 'blood')).toBe(0);
    g = settle(use(g, 'alice', sink, /Pay 2 life/));
    expect([n(g, font, 'blood'), life(g)]).toEqual([2, 15]);
  });

  it('Seven of Nine: a dilemma is choosing modes — for a spell, and for an ability of yours', () => {
    let g = game(['Seven of Nine', CHARM, vanilla('Fork', 'Enchantment', '{0}', 'When this enchantment enters, choose one —\n• You gain 1 life.\n• You lose 1 life.')]);
    field(g, 'Seven of Nine');
    const before = hand(g);
    g = spell(g, 'Charm', { modes: [0] });
    expect(hand(g)).toBe(before + 1);
    g = spell(g, 'Charm', { modes: [0] }, {}, 'bob');
    expect(hand(g)).toBe(before + 1);
    g = spell(g, 'Fork', {}, { trigger_targets: { kind: 'trigger_targets', targets: [], modes: [1] } as never });
    expect(hand(g)).toBe(before + 2);
  });

  it('Rielle: all of the first discard of the turn, and none of the next', () => {
    let g = game([free('Rielle, the Everwise'), LOOT]);
    field(g, 'Rielle, the Everwise');
    g.zones.hand.alice = [];
    for (let i = 0; i < 6; i++) give(g, 'alice', 'Bear', 'hand');
    const two: Kinds = { discard: (p, s) => ({ kind: 'discard', objects: s.zones.hand.alice!.slice(0, 2) }) as never };
    g = spell(g, 'Loot', {}, two);
    expect(hand(g)).toBe(6 + 1 - 2 + 2);
    g = spell(g, 'Loot', {}, two);
    expect(hand(g)).toBe(7 + 1 - 2);
  });

  it("Guerrilla Tactics, Psychic Purge: an opponent's spell makes you discard it, your own doesn't", () => {
    let g = game(['Guerrilla Tactics', 'Psychic Purge', HYMN]);
    g.zones.hand.alice = [];
    give(g, 'alice', 'Guerrilla Tactics', 'hand');
    g = spell(g, 'Hymn', { targets: [[aim('alice')]] });
    expect([life(g, 'bob'), hand(g)]).toEqual([20, 0]);
    give(g, 'alice', 'Guerrilla Tactics', 'hand');
    give(g, 'alice', 'Psychic Purge', 'hand');
    g = spell(g, 'Hymn', { targets: [[aim('alice')]] }, at(aim('bob')), 'bob');
    expect(life(g, 'bob')).toBe(20 - 4 - 5);
  });

  it("Leovold: you and a permanent of yours, a trigger each (as its rulings say); Cosi's Trickster sees a shuffle", () => {
    let g = game(['Leovold, Emissary of Trest', "Cosi's Trickster", vanilla('Both', 'Instant', '{0}', 'Both deals 1 damage to target player and 1 damage to target creature.'), vanilla('Stir', 'Instant', '{0}', 'Shuffle your library.')]);
    const leo = field(g, 'Leovold, Emissary of Trest');
    const trickster = field(g, "Cosi's Trickster");
    const before = hand(g);
    g = spell(g, 'Both', { targets: [[aim('alice')], [on(leo)]] }, yes, 'bob');
    expect(hand(g)).toBe(before + 2);
    g = spell(g, 'Stir', {}, yes);
    expect(n(g, trickster)).toBe(0);
    g = spell(g, 'Stir', {}, yes, 'bob');
    expect(n(g, trickster)).toBe(1);
  });

  it('Icewrought Sentry: each creature of theirs you tap, and only untapped ones', () => {
    let g = game(['Icewrought Sentry', TAP]);
    const [sentry, bear, cat, mine] = [field(g, 'Icewrought Sentry'), field(g, 'Bear', 'bob'), field(g, 'Cat', 'bob'), field(g, 'Elf')];
    const [p, t] = size(g, sentry) as [number, number];
    g.objects[cat]!.tapped = true;
    g = spell(g, 'Freeze', { targets: [[on(bear), on(cat)]] });
    g = spell(g, 'Freeze', { targets: [[on(mine)]] });
    expect(size(g, sentry)).toEqual([p + 2, t + 1]);
  });

  it('Fabrication Module: energy, however it is got', () => {
    let g = game(['Fabrication Module', vanilla('Spark', 'Sorcery', '{0}', 'You get {E}{E}.')]);
    field(g, 'Fabrication Module');
    const bear = field(g, 'Bear');
    g = spell(g, 'Spark', {}, at(on(bear)));
    expect([n(g, bear), g.players.alice!.counters!.energy]).toEqual([1, 2]);
  });
});

describe('from other zones', () => {
  it('Watcher of Hours and Riftmarked Knight, suspended: each time counter; the last one', () => {
    let g = game(['Watcher of Hours', 'Riftmarked Knight']);
    const [watcher, knight] = [give(g, 'alice', 'Watcher of Hours', 'exile'), give(g, 'alice', 'Riftmarked Knight', 'exile')];
    Object.assign(g.objects[watcher]!, { suspended: true, counters: { time: 3 } });
    Object.assign(g.objects[knight]!, { suspended: true, counters: { time: 1 } });
    let looked = 0;
    g = until(g, 'bob', 'main1');
    g = until(g, 'alice', 'main1', { ...yes, surveil: (p) => (looked++, { kind: 'surveil', graveyard: [], top: (p as { objects: string[] }).objects }) as never });
    expect([looked, n(g, watcher, 'time'), tokens(g, 'alice', 'Knight').length, zone(g, knight)]).toEqual([1, 2, 1, 'battlefield']);
  });

  it('Boneyard Scourge: a Dragon of yours dies while it is in your graveyard', () => {
    let g = game(['Boneyard Scourge', vanilla('Wyrm', 'Creature — Dragon', '{1}'), KILL]);
    mana(g);
    const [scourge, wyrm, other] = [give(g, 'alice', 'Boneyard Scourge', 'graveyard'), field(g, 'Wyrm'), field(g, 'Bear')];
    g = spell(g, 'Kill', { targets: [[on(other)]] });
    expect(zone(g, scourge)).toBe('graveyard');
    g = spell(g, 'Kill', { targets: [[on(wyrm)]] }, { pay: { kind: 'pay', pay: true } });
    expect(zone(g, scourge)).toBe('battlefield');
  });

  it('Phyrexian Dragon Engine: from your graveyard, not from the hand', () => {
    let g = game([free('Phyrexian Dragon Engine'), RAISE]);
    g.zones.hand.alice = [];
    g = spell(g, 'Phyrexian Dragon Engine', {}, yes);
    expect(hand(g)).toBe(0);
    const engine = give(g, 'alice', 'Phyrexian Dragon Engine', 'graveyard');
    give(g, 'alice', 'Bear', 'hand');
    g = spell(g, 'Raise', { targets: [[on(engine)]] }, yes);
    expect([zone(g, engine), hand(g)]).toEqual(['battlefield', 3]);
  });

  it('Haunt (CR 702.55): exiled haunting a creature, and again as that creature dies; for a spell, as it resolves', () => {
    let g = game(['Blind Hunter', free('Cry of Contrition'), KILL]);
    const [hunter, bear] = [field(g, 'Blind Hunter'), field(g, 'Bear', 'bob')];
    g = spell(g, 'Kill', { targets: [[on(hunter)]] }, at(on(bear)));
    expect([zone(g, hunter), g.objects[hunter]!.haunts?.id, life(g)]).toEqual(['exile', bear, 20]);
    const cat = field(g, 'Cat', 'bob');
    g.zones.hand.bob = [];
    for (let i = 0; i < 3; i++) give(g, 'bob', 'Rock', 'hand');
    const drop: Kinds = { discard: (_p, s) => ({ kind: 'discard', objects: s.zones.hand.bob!.slice(0, 1) }) as never };
    g = spell(g, 'Cry of Contrition', { targets: [[aim('bob')]] }, { ...at(on(cat)), ...drop });
    expect([g.zones.exile.length, hand(g, 'bob')]).toEqual([2, 2]);
    g = spell(g, 'Kill', { targets: [[on(bear)]] }, at(aim('bob')));
    expect([life(g), life(g, 'bob')]).toEqual([22, 18]);
    g = spell(g, 'Kill', { targets: [[on(cat)]] }, { ...at(aim('bob')), ...drop });
    expect([hand(g, 'bob'), life(g)]).toEqual([1, 22]);
  });
});

describe('two events, a state, or while something holds', () => {
  it('Voice of Resurgence: a spell of theirs only on your turn; and its own death on any', () => {
    let g = game(['Voice of Resurgence', CHARM, KILL]);
    const voice = field(g, 'Voice of Resurgence');
    g = spell(g, 'Charm', { modes: [0] }, {}, 'bob');
    expect(tokens(g, 'alice', 'Elemental')).toHaveLength(1);
    g = until(g, 'bob', 'main1');
    g = spell(g, 'Charm', { modes: [0] }, {}, 'bob');
    expect(tokens(g, 'alice', 'Elemental')).toHaveLength(1);
    g = spell(g, 'Kill', { targets: [[on(voice)]] }, {}, 'bob');
    expect(tokens(g, 'alice', 'Elemental')).toHaveLength(2);
  });

  it('Hologram Janeway: as you attack with 8 power in all', () => {
    const attack = (more: string[]) => {
      let g = game(['Hologram Janeway']);
      const [jane, bear] = [field(g, 'Hologram Janeway'), field(g, 'Bear')];
      for (const x of more) field(g, x);
      Object.assign(g.objects[bear]!, { sick: false });
      g = hit(g, 'bob', [bear], at(on(bear)));
      return [n(g, bear), power(g, g.objects[jane]!)] as const;
    };
    const jane = attack([])[1];
    expect(attack([])[0]).toBe(0);
    expect(attack(jane + 2 + 5 >= 8 ? ['Giant'] : ['Giant', 'Giant'])[0]).toBe(1);
  });

  it('Goblins of the Flarg: with a Dwarf of yours, not of theirs (CR 603.8)', () => {
    let g = game(['Goblins of the Flarg', vanilla('Miner', 'Creature — Dwarf', '{0}', 'Flash')]);
    const goblins = field(g, 'Goblins of the Flarg');
    g = spell(g, 'Miner', {}, {}, 'bob');
    expect(zone(g, goblins)).toBe('battlefield');
    g = spell(g, 'Miner');
    expect(zone(g, goblins)).toBe('graveyard');
  });

  it('Slagstone Refinery: to the graveyard or to exile, itself or another; Dreadhound: dying, or milled', () => {
    let g = game(['Slagstone Refinery', 'Dreadhound', KILL, vanilla('Banish', 'Instant', '{0}', 'Exile target permanent.'), vanilla('Mill', 'Sorcery', '{0}', 'Target player mills a card.')]);
    const refinery = field(g, 'Slagstone Refinery');
    field(g, 'Dreadhound');
    g = spell(g, 'Banish', { targets: [[on(field(g, 'Rock'))]] });
    g = spell(g, 'Kill', { targets: [[on(refinery)]] });
    expect([tokens(g, 'alice', 'Powerstone').length, life(g, 'bob')]).toEqual([2, 20]);
    g.zones.library.bob = [give(g, 'bob', 'Bear', 'library')];
    g = spell(g, 'Mill', { targets: [[aim('bob')]] });
    expect(life(g, 'bob')).toBe(19);
  });

  it("Banish into Fable, from the hand: a copy for each, with new targets for either; Battlegate Mimic: both colors", () => {
    let g = game([free('Banish into Fable'), 'Battlegate Mimic', vanilla('Red Rite', 'Sorcery', '{0}', '', { colors: ['R'] } as never), vanilla('Boros Rite', 'Sorcery', '{0}', '', { colors: ['R', 'W'] } as never)]);
    field(g, 'Rock');
    field(g, 'Shrine');
    const [bear, cat] = [field(g, 'Bear', 'bob'), field(g, 'Cat', 'bob')];
    let asked = 0;
    g = spell(g, 'Banish into Fable', { targets: [[on(bear)]] }, { copy_targets: () => (asked++, { kind: 'copy_targets', targets: [[on(cat)]] }) as never });
    expect([asked, zone(g, bear), zone(g, cat)]).toEqual([2, 'hand', 'hand']);
  });

  it('Amphibious Kavu: once, however many of them block', () => {
    let g = game(['Amphibious Kavu', vanilla('Merfolk', 'Creature — Merfolk', '{U}')]);
    const kavu = field(g, 'Amphibious Kavu');
    Object.assign(g.objects[kavu]!, { sick: false });
    const blockers = [field(g, 'Merfolk', 'bob'), field(g, 'Merfolk', 'bob')];
    const [p] = size(g, kavu) as [number, number];
    let s = settle(g, {}, (x) => x.pending?.kind === 'declare_attackers');
    s = act(s, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: kavu, target: { kind: 'player', player: 'bob' } }] } } as Action);
    s = settle(s, { declare_blockers: { kind: 'declare_blockers', blocks: blockers.map((blocker) => ({ blocker, attacker: kavu })) } }, (x) => x.step === 'declare_blockers' && !x.stack.length && !x.pending);
    expect(size(s, kavu)[0]).toBe(p + 3);
  });

  it('Ellie: the attacking player makes it, attacking that opponent; Dack Fayden: those permanents', () => {
    let g = game(['Ellie, Brick Master', 'Dack Fayden', TAP], { players: 3 });
    field(g, 'Ellie, Brick Master');
    const bear = field(g, 'Bear');
    Object.assign(g.objects[bear]!, { sick: false });
    g = hit(g, 'bob', [bear]);
    const [infected] = tokens(g, 'alice', 'Cordyceps Infected');
    expect([g.cards[g.objects[infected!]!.card]!.name, life(g, 'bob'), life(g, 'carol')]).toEqual(['Cordyceps Infected', 17, 20]);
    g = until(g, 'alice', 'main2');
    const dack = field(g, 'Dack Fayden');
    g.objects[dack]!.counters.loyalty = 6;
    g = settle(use(g, 'alice', dack, /emblem/));
    const [a, b] = [field(g, 'Giant', 'bob'), field(g, 'Ogre', 'carol')];
    g = spell(g, 'Freeze', { targets: [[on(a), on(b)]] });
    expect([a, b].map((x) => g.objects[x]!.controller)).toEqual(['alice', 'alice']);
  });

  it("Fire Giant's Fury: as many cards as the damage it deals, to be played next turn too", () => {
    let g = game([free("Fire Giant's Fury")]);
    const giant = field(g, 'Giant');
    Object.assign(g.objects[giant]!, { sick: false });
    g = spell(g, "Fire Giant's Fury", { targets: [[on(giant)]] });
    g = hit(g, 'bob', [giant]);
    expect([life(g, 'bob'), g.zones.exile.length]).toEqual([13, 7]);
  });
});
