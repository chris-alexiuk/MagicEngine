import { describe, expect, it } from 'vitest';
import { chars, legalActions, power, toughness, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { on, settle, vanilla } from './cedh.js';
import { cast, DISCARD, game, hit, lands, pickNamed, tokens, yes, zone, type Kinds } from './printed.js';

/** What an "if" asks, put together from who and what (grammar/condition-words.ts): the cards as printed. */
const calm: Kinds = { ...DISCARD, declare_attackers: { kind: 'declare_attackers', attacks: [] }, declare_blockers: { kind: 'declare_blockers', blocks: [] } };
const until = (g: GameState, player: string, step: string, more: Kinds = {}): GameState => settle(g, { ...calm, ...more }, (x) => x.active === player && x.step === step && !x.pending && !x.stack.length);
const mana = (g: GameState, player = 'alice', n = 20) => Object.assign(g.players[player]!.pool, { W: n, U: n, B: n, R: n, G: n, C: n });
const field = (g: GameState, name: string, player = 'alice') => {
  const id = give(g, player, name, 'battlefield');
  Object.assign(g.objects[id]!, { sick: false });
  return id;
};
const play = (g: GameState, player: string, name: string, more: object = {}, replies: Kinds = {}) => settle(cast(g, player, give(g, player, name, 'hand'), more), replies);
const at = (...targets: object[]): Kinds => ({ trigger_targets: { kind: 'trigger_targets', targets: targets.map((t) => [t]) } as never });
const size = (g: GameState, id: string) => [power(g, g.objects[id]!), toughness(g, g.objects[id]!)];
const plus = (g: GameState, id: string) => g.objects[id]!.counters['+1/+1'] ?? 0;
const hand = (g: GameState, player = 'alice') => g.zones.hand[player]!.length;
const offered = (g: GameState, type: string, object: string, player = 'alice') => legalActions(g, player).filter((a) => a.type === type && 'object' in a && a.object === object);
const attack = (g: GameState, attacker: string, target = 'bob', block: string | null = null): GameState => {
  let s = settle(g, DISCARD, (x) => x.pending?.kind === 'declare_attackers');
  s = act(s, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker, target: { kind: 'player', player: target } }] } } as Action);
  return settle(s, { declare_blockers: { kind: 'declare_blockers', blocks: block ? [{ blocker: block, attacker }] : [] } as never }, (x) => x.step === 'end_of_combat' || x.step === 'main2');
};
const SHOCK = vanilla('Shock2', 'Instant', '{0}', 'Shock2 deals 2 damage to any target.');
const BOLT5 = vanilla('Blast', 'Instant', '{0}', 'Blast deals 5 damage to any target.');
const BIG = vanilla('Big Spell', 'Sorcery', '{4}{R}', 'You gain 1 life.');
const SMALL = vanilla('Small Spell', 'Sorcery', '{0}', 'You gain 1 life.');
const RAISE = vanilla('Raise', 'Sorcery', '{0}', 'Return target creature card from your graveyard to the battlefield.');

describe('another player, asked in the second person (CR 109.5)', () => {
  it('Whiplash Trap costs {U} once an opponent had two creatures enter under their control this turn', () => {
    const start = game(['Whiplash Trap', vanilla('Twins', 'Sorcery', '{0}', 'Create two 1/1 white Cat creature tokens.')]);
    const trap = give(start, 'bob', 'Whiplash Trap', 'hand');
    const blue = lands(start, 'bob', 1, 'Island');
    void blue;
    const [a, b] = [field(start, 'Ogre'), field(start, 'Giant')];
    const ways = (g: GameState) => {
      const s = g.priority === 'bob' ? g : act(g, { type: 'pass', player: 'alice' } as Action);
      return offered(s, 'cast', trap, 'bob').length;
    };
    void [a, b];
    // (Permanents put there by the test didn't enter.)
    expect(ways(start)).toBe(0);
    expect(ways(play(start, 'alice', 'Twins'))).toBeGreaterThan(0);
  });

  it('Bring the Ending counters a spell of a player with three poison counters without asking for mana', () => {
    for (const poison of [3, 2]) {
      let g = game(['Bring the Ending', SMALL]);
      mana(g);
      mana(g, 'bob');
      g.players.alice!.poison = poison;
      const spell = give(g, 'alice', 'Small Spell', 'hand');
      g = act(cast(g, 'alice', spell), { type: 'pass', player: 'alice' } as Action);
      let asked = false;
      g = settle(cast(g, 'bob', give(g, 'bob', 'Bring the Ending', 'hand'), { targets: [[on(spell)]] }), { pay: (() => ((asked = true), { kind: 'pay', pay: false })) as never });
      expect([zone(g, spell), asked, g.players.alice!.life]).toEqual(['graveyard', poison < 3, g.config.startingLife]);
    }
  });

  it("M'Baku: +1/+1 and trample only for what attacks the monarch", () => {
    for (const monarch of ['bob', undefined]) {
      let g = game(["M'Baku, Jabari Chieftain"]);
      field(g, "M'Baku, Jabari Chieftain");
      const ogre = field(g, 'Ogre');
      if (monarch) g.monarch = monarch;
      g = settle(g, DISCARD, (x) => x.pending?.kind === 'declare_attackers');
      g = act(g, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: ogre, target: { kind: 'player', player: 'bob' } }] } } as Action);
      g = settle(g, calm, (x) => x.step === 'declare_blockers');
      expect(size(g, ogre)).toEqual(monarch ? [4, 4] : [3, 3]);
    }
  });

  it('Confounding Conundrum: only the second land of the turn sends one back', () => {
    let g = game(['Confounding Conundrum', vanilla('Two Lands', 'Sorcery', '{0}', 'Search your library for a Forest card, put it onto the battlefield, then shuffle.')]);
    field(g, 'Confounding Conundrum', 'bob');
    const look: Kinds = { search: ((p: { candidates: string[] }) => ({ kind: 'search', objects: [p.candidates[0]!] })) as never, choose_objects: ((p: { candidates: string[] }) => ({ kind: 'choose_objects', objects: [p.candidates[0]!] })) as never };
    const count = (x: GameState) => x.zones.battlefield.filter((id) => x.objects[id]!.controller === 'alice' && x.objects[id]!.card === 'Forest').length;
    for (let i = 0; i < 4; i++) give(g, 'alice', 'Forest', 'library');
    const n = count(g);
    g = play(g, 'alice', 'Two Lands', {}, look);
    expect(count(g)).toBe(n + 1);
    g = play(g, 'alice', 'Two Lands', {}, look);
    expect(count(g)).toBe(n + 1);
  });

  it("Skulking Killer: the opponent's only creature gets -2/-2, one of two doesn't", () => {
    for (const alone of [true, false]) {
      let g = game(['Skulking Killer']);
      mana(g);
      const ogre = field(g, 'Ogre', 'bob');
      if (!alone) field(g, 'Cat', 'bob');
      g = play(g, 'alice', 'Skulking Killer', {}, at(on(ogre)));
      expect(size(g, ogre)).toEqual(alone ? [1, 1] : [3, 3]);
    }
  });

  it('Peer Pressure takes them only from players who all have fewer', () => {
    const pick: Kinds = { choose_option: { kind: 'choose_option', choice: 'Ogre' } as never };
    for (const mine of [2, 1]) {
      let g = game(['Peer Pressure']);
      mana(g);
      for (let i = 0; i < mine; i++) field(g, 'Ogre');
      const theirs = field(g, 'Ogre', 'bob');
      g = play(g, 'alice', 'Peer Pressure', {}, pick);
      expect(g.objects[theirs]!.controller).toBe(mine === 2 ? 'alice' : 'bob');
    }
  });

  it('Might Makes Right: not while somebody else has a creature as strong', () => {
    for (const [name, taken] of [['Cat', true], ['Giant', false]] as const) {
      let g = game(['Might Makes Right', 'Peer Pressure']);
      field(g, 'Might Makes Right');
      field(g, 'Giant');
      const theirs = field(g, name, 'bob');
      g = settle(g, { ...calm, ...at(on(theirs)) }, (x) => x.step === 'beginning_of_combat' && !x.stack.length && !x.pending && x.active === 'alice');
      expect(g.objects[theirs]!.controller).toBe(taken ? 'alice' : 'bob');
    }
  });
});

describe('what a thing did, and what was done to it, this turn', () => {
  it('Air Nomad Student grows at the end of a turn it did not attack', () => {
    const start = game(['Air Nomad Student']);
    const student = field(start, 'Air Nomad Student');
    expect(plus(until(start, 'bob', 'upkeep'), student)).toBe(1);
    expect(plus(until(attack(start, student), 'bob', 'upkeep'), student)).toBe(0);
  });

  it('Daredevil Dragster counts the combats it attacked or blocked in, and is sacrificed at two', () => {
    let g = game(['Daredevil Dragster']);
    const [car, crew] = [field(g, 'Daredevil Dragster'), field(g, 'Giant')];
    const drive = (x: GameState) => settle(act(x, { ...offered(x, 'activate', car)[0]!, ...(offered(x, 'activate', car).length ? {} : {}) } as Action), { choose_objects: { kind: 'choose_objects', objects: [crew] } as never });
    g = attack(drive(g), car);
    g = settle(g, calm, (x) => x.step === 'main2');
    expect(g.objects[car]!.counters.velocity).toBe(1);
    g = until(g, 'alice', 'main1');
    const n = hand(g);
    g = settle(attack(drive(g), car), calm, (x) => x.step === 'main2');
    expect([zone(g, car), hand(g)]).toEqual(['graveyard', n + 2]);
  });

  it('Fyndhorn Druid: 4 life only if it was blocked the turn it died', () => {
    for (const blocked of [true, false]) {
      let g = game(['Fyndhorn Druid', SHOCK]);
      const [druid, wall] = [field(g, 'Fyndhorn Druid'), field(g, 'Giant', 'bob')];
      const life = g.players.alice!.life;
      g = attack(g, druid, 'bob', blocked ? wall : null);
      if (!blocked) g = play(g, 'alice', 'Shock2', { targets: [[on(druid)]] });
      expect([zone(g, druid), g.players.alice!.life]).toEqual(['graveyard', life + (blocked ? 4 : 0)]);
    }
  });

  it('Lurker can be aimed at by spells once it has attacked', () => {
    let g = game(['Lurker', SHOCK]);
    const lurker = field(g, 'Lurker');
    const aims = (x: GameState) => {
      try {
        cast(x, 'alice', give(x, 'alice', 'Shock2', 'hand'), { targets: [[on(lurker)]] });
        return true;
      } catch {
        return false;
      }
    };
    expect(aims(g)).toBe(false);
    g = attack(g, lurker);
    expect(aims(g)).toBe(true);
  });

  it('Rushing-Tide Zubera: three cards if 4 or more damage was dealt to it, not if it just died', () => {
    for (const [spell, cards] of [['Blast', 3], ['Edict', 0]] as const) {
      let g = game(['Rushing-Tide Zubera', BOLT5]);
      const zubera = field(g, 'Rushing-Tide Zubera');
      const n = hand(g);
      g = play(g, 'alice', spell, spell === 'Blast' ? { targets: [[on(zubera)]] } : {}, { choose_objects: { kind: 'choose_objects', objects: [zubera] } as never });
      expect([zone(g, zubera), hand(g) - n]).toEqual(['graveyard', cards]);
    }
  });

  it('Hawkeye draws only for what he damaged', () => {
    let g = game(['Hawkeye, Avenging Archer', SHOCK]);
    const hawkeye = field(g, 'Hawkeye, Avenging Archer');
    const cat = field(g, 'Cat', 'bob');
    const n = hand(g);
    g = play(g, 'alice', 'Shock2', { targets: [[on(cat)]] });
    expect([zone(g, cat), hand(g)]).toEqual(['graveyard', n]);
    const ogre = field(g, 'Cat', 'bob');
    g = attack(g, hawkeye, 'bob', ogre);
    expect([zone(g, ogre), hand(g)]).toEqual(['graveyard', n + 1]);
  });

  it('Rith, Liberated Primeval: a Dragon when an opposing creature was dealt more than it could take', () => {
    for (const [spell, made] of [['Blast', 1], ['Shock2', 0]] as const) {
      let g = game(['Rith, Liberated Primeval', BOLT5, SHOCK, vanilla('Bear2', 'Creature — Bear', '{1}', '', { power: '2', toughness: '2' })]);
      field(g, 'Rith, Liberated Primeval');
      const bear = field(g, 'Bear2', 'bob');
      g = play(g, 'alice', spell, { targets: [[on(bear)]] });
      expect(zone(g, bear)).toBe('graveyard');
      expect(tokens(until(g, 'bob', 'upkeep'), 'alice', 'Dragon')).toHaveLength(made);
    }
  });

  it('Thirsting Axe has the creature that wears it sacrificed, unless it hurt a creature in combat', () => {
    for (const fed of [false, true]) {
      let g = game(['Thirsting Axe']);
      const [axe, giant, cat] = [field(g, 'Thirsting Axe'), field(g, 'Giant'), field(g, 'Cat', 'bob')];
      g.objects[axe]!.attachedTo = { id: giant, zcc: g.objects[giant]!.zcc };
      if (fed) g = attack(g, giant, 'bob', cat);
      g = until(g, 'bob', 'upkeep');
      expect([zone(g, giant), zone(g, axe)]).toEqual([fed ? 'battlefield' : 'graveyard', 'battlefield']);
    }
  });

  it('Maarika: excess damage costs its controller another permanent', () => {
    for (const [name, lost] of [['Cat', 1], ['Rampart', 0]] as const) {
      let g = game(['Maarika, Brutal Gladiator', vanilla('Rampart', 'Creature — Wall', '{1}', '', { power: '0', toughness: '9' })]);
      const [maarika, victim, shrine] = [field(g, 'Maarika, Brutal Gladiator'), field(g, name, 'bob'), field(g, 'Shrine', 'bob')];
      g = attack(g, maarika, 'bob', victim);
      expect(zone(g, shrine)).toBe(lost ? 'graveyard' : 'battlefield');
    }
  });

  it('Stalwart Successor and Botanical Brawler answer the first counters of the turn, not the next', () => {
    let g = game(['Stalwart Successor', 'Botanical Brawler', vanilla('Grow', 'Instant', '{0}', 'Put a +1/+1 counter on target creature.')]);
    const [ogre] = [field(g, 'Ogre')];
    field(g, 'Stalwart Successor');
    g = play(g, 'alice', 'Grow', { targets: [[on(ogre)]] });
    expect(plus(g, ogre)).toBe(2);
    g = play(g, 'alice', 'Grow', { targets: [[on(ogre)]] });
    expect(plus(g, ogre)).toBe(3);
    const brawler = field(g, 'Botanical Brawler');
    const before = plus(g, brawler);
    g = play(g, 'alice', 'Grow', { targets: [[on(ogre)]] });
    expect(plus(g, brawler)).toBe(before);
  });

  it('Brackish Blunder: a Map if the creature was tapped before it went back', () => {
    for (const tapped of [true, false]) {
      let g = game(['Brackish Blunder']);
      mana(g);
      const ogre = field(g, 'Ogre', 'bob');
      g.objects[ogre]!.tapped = tapped;
      g = play(g, 'alice', 'Brackish Blunder', { targets: [[on(ogre)]] });
      expect([zone(g, ogre), tokens(g, 'alice', 'Map').length]).toEqual(['hand', tapped ? 1 : 0]);
    }
  });

  it('Driftgloom Coyote: by the power the creature had', () => {
    for (const [name, n] of [['Cat', 1], ['Giant', 0]] as const) {
      let g = game(['Driftgloom Coyote']);
      mana(g);
      const theirs = field(g, name, 'bob');
      g = play(g, 'alice', 'Driftgloom Coyote', {}, at(on(theirs)));
      const coyote = g.zones.battlefield.find((x) => g.objects[x]!.card === 'Driftgloom Coyote')!;
      expect([zone(g, theirs), plus(g, coyote)]).toEqual(['exile', n]);
    }
  });

  it('Vizier of Deferment takes only what attacked or blocked, and leaves anything else where it is', () => {
    let g = game(['Vizier of Deferment']);
    mana(g);
    const ogre = field(g, 'Ogre');
    const at0 = g.objects[ogre]!.zcc;
    let still = play(g, 'alice', 'Vizier of Deferment', {}, { ...yes, ...at(on(ogre)) });
    expect(zone(still, ogre)).toBe('battlefield');
    still = until(still, 'bob', 'upkeep');
    expect([zone(still, ogre), still.objects[ogre]!.zcc]).toEqual(['battlefield', at0]);
    g = attack(g, ogre);
    mana(g);
    g = play(g, 'alice', 'Vizier of Deferment', {}, { ...yes, ...at(on(ogre)) });
    expect(zone(g, ogre)).toBe('exile');
    expect(zone(until(g, 'bob', 'upkeep'), ogre)).toBe('battlefield');
  });
});

describe('where it came from, and what was spent on it', () => {
  it("Archfiend's Vessel: only from the graveyard is it a Demon", () => {
    let g = game(["Archfiend's Vessel", RAISE]);
    mana(g);
    g = play(g, 'alice', "Archfiend's Vessel");
    expect(tokens(g, 'alice', 'Demon')).toHaveLength(0);
    const dead = give(g, 'alice', "Archfiend's Vessel", 'graveyard');
    g = play(g, 'alice', 'Raise', { targets: [[on(dead)]] });
    expect([zone(g, dead), tokens(g, 'alice', 'Demon').length]).toEqual(['exile', 1]);
  });

  it('Prized Amalgam comes back with a creature that came from the graveyard', () => {
    let g = game(['Prized Amalgam', RAISE]);
    mana(g);
    const amalgam = give(g, 'alice', 'Prized Amalgam', 'graveyard');
    g = play(g, 'alice', 'Ogre');
    g = until(g, 'bob', 'main1');
    expect(zone(g, amalgam)).toBe('graveyard');
    g = until(g, 'alice', 'main1');
    const dead = give(g, 'alice', 'Cat', 'graveyard');
    g = play(g, 'alice', 'Raise', { targets: [[on(dead)]] });
    g = until(g, 'bob', 'upkeep');
    expect([zone(g, amalgam), g.objects[amalgam]!.tapped]).toEqual(['battlefield', true]);
  });

  it('Breathless Knight and Alex Wilder: cast from the hand is not it', () => {
    let g = game(['Breathless Knight', 'Alex Wilder, Runaway', RAISE]);
    mana(g);
    const [knight, alex] = [field(g, 'Breathless Knight'), field(g, 'Alex Wilder, Runaway')];
    void alex;
    g = play(g, 'alice', 'Ogre');
    const ogre = g.zones.battlefield.find((x) => g.objects[x]!.card === 'Ogre')!;
    expect([plus(g, knight), size(g, ogre)]).toEqual([0, [3, 3]]);
    const dead = give(g, 'alice', 'Cat', 'graveyard');
    g = play(g, 'alice', 'Raise', { targets: [[on(dead)]] });
    // (It wasn't cast at all, so Alex gives it nothing.)
    expect([plus(g, knight), size(g, dead)]).toEqual([1, [1, 1]]);
  });

  it('Molten-Core Maestro adds {R} for five mana spent, and just grows for less', () => {
    let g = game(['Molten-Core Maestro', BIG, SMALL]);
    const maestro = field(g, 'Molten-Core Maestro');
    const base = size(g, maestro)[0]!;
    g = play(g, 'alice', 'Small Spell');
    expect([plus(g, maestro), g.players.alice!.pool.R]).toEqual([1, 0]);
    lands(g, 'alice', 5, 'Mountain');
    g = play(g, 'alice', 'Big Spell');
    expect([plus(g, maestro), g.players.alice!.pool.R]).toEqual([2, base + 2]);
  });

  it('Unravel: a card if less was spent on the spell than its mana value', () => {
    for (const cheap of [true, false]) {
      let g = game(['Unravel', BIG, vanilla('Freebie', 'Sorcery', '{3}', 'You gain 1 life.\nIf you control a Cat, you may cast this spell without paying its mana cost.')]);
      mana(g, 'bob');
      field(g, 'Cat');
      if (!cheap) lands(g, 'alice', 5, 'Mountain');
      const spell = give(g, 'alice', cheap ? 'Freebie' : 'Big Spell', 'hand');
      const n = hand(g, 'bob');
      g = cheap ? act(g, { ...offered(g, 'cast', spell)[0]! } as Action) : cast(g, 'alice', spell);
      g = act(g, { type: 'pass', player: 'alice' } as Action);
      g = settle(cast(g, 'bob', give(g, 'bob', 'Unravel', 'hand'), { targets: [[on(spell)]] }));
      expect([zone(g, spell), hand(g, 'bob') - n]).toEqual(['graveyard', cheap ? 1 : 0]);
    }
  });

  it('Mythos of Illuna copies the target either way, and fights if {R}{G} was spent', () => {
    let g = game(['Mythos of Illuna']);
    const [giant, ogre] = [field(g, 'Giant'), field(g, 'Ogre', 'bob')];
    lands(g, 'alice', 2, 'Mountain');
    lands(g, 'alice', 2, 'Island');
    const spell = give(g, 'alice', 'Mythos of Illuna', 'hand');
    const plain = settle(cast(g, 'alice', spell, { targets: [[on(giant)]] }));
    expect([plain.zones.battlefield.filter((x) => plain.objects[x]!.token).map((x) => size(plain, x)), zone(plain, ogre)]).toEqual([[[5, 5]], 'battlefield']);
    lands(g, 'alice', 1, 'Forest');
    g = act(g, { type: 'activate_mana', player: 'alice', object: g.zones.battlefield.filter((x) => g.objects[x]!.card === 'Forest' && g.objects[x]!.controller === 'alice').at(-1)!, ability: 0 } as Action);
    g = settle(cast(g, 'alice', spell, { targets: [[on(giant)]] }), at(on(ogre)));
    expect(zone(g, ogre)).toBe('graveyard');
  });
});

describe('from the graveyard and from exile', () => {
  it('Ephara asks about the turn before', () => {
    let g = game(['Ephara, God of the Polis']);
    mana(g);
    field(g, 'Ephara, God of the Polis');
    g = play(g, 'alice', 'Cat');
    const n = hand(g);
    g = until(g, 'bob', 'draw');
    expect(hand(g)).toBe(n + 1);
    g = until(g, 'alice', 'upkeep');
    expect(hand(g)).toBe(n + 1);
  });

  it('Death Spark needs a creature card right above it, Nether Spirit to be the only one', () => {
    for (const above of ['Cat', 'Costly']) {
      let g = game(['Death Spark', 'Nether Spirit']);
      const spark = give(g, 'alice', 'Death Spark', 'graveyard');
      give(g, 'alice', above, 'graveyard');
      const [spirit] = [give(g, 'bob', 'Nether Spirit', 'graveyard')];
      lands(g, 'alice', 2);
      g = until(g, 'bob', 'draw', { ...yes });
      expect(zone(g, spirit)).toBe('battlefield');
      g = until(g, 'alice', 'draw', { ...yes, pay: { kind: 'pay', pay: true } as never });
      expect(zone(g, spark)).toBe(above === 'Cat' ? 'hand' : 'graveyard');
    }
  });

  it('Greater Gargadon and Deep-Sea Kraken lose time counters while they are suspended', () => {
    let g = game(['Greater Gargadon', 'Deep-Sea Kraken', SMALL]);
    const [gargadon, kraken] = [give(g, 'alice', 'Greater Gargadon', 'exile'), give(g, 'bob', 'Deep-Sea Kraken', 'exile')];
    g.objects[gargadon]!.counters = { time: 5 };
    g.objects[kraken]!.counters = { time: 5 };
    const cat = field(g, 'Cat');
    const [use] = offered(g, 'activate', gargadon);
    expect(use).toBeTruthy();
    g = settle(act(g, { ...use!, costs: { sacrifice: [cat] } } as Action), { choose_objects: { kind: 'choose_objects', objects: [cat] } as never });
    expect([zone(g, cat), g.objects[gargadon]!.counters.time]).toEqual(['graveyard', 4]);
    g = play(g, 'alice', 'Small Spell');
    expect(g.objects[kraken]!.counters.time).toBe(4);
    g.objects[gargadon]!.counters = {};
    expect(offered(g, 'activate', gargadon)).toEqual([]);
  });

  it('Darigaaz Reincarnated hatches when the last egg counter is gone', () => {
    let g = game(['Darigaaz Reincarnated']);
    const darigaaz = give(g, 'alice', 'Darigaaz Reincarnated', 'exile');
    g.objects[darigaaz]!.counters = { egg: 2 };
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1');
    expect([zone(g, darigaaz), g.objects[darigaaz]!.counters.egg]).toEqual(['exile', 1]);
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1');
    expect(zone(g, darigaaz)).toBe('battlefield');
  });

  it("Curator's Ward: two cards for a historic permanent", () => {
    for (const [name, n] of [['Sword', 2], ['Ogre', 0]] as const) {
      let g = game(["Curator's Ward", vanilla('Shatter All', 'Sorcery', '{0}', 'Destroy all artifacts and creatures.')]);
      const [ward, on1] = [field(g, "Curator's Ward"), field(g, name)];
      g.objects[ward]!.attachedTo = { id: on1, zcc: g.objects[on1]!.zcc };
      const before = hand(g);
      g = play(g, 'alice', 'Shatter All');
      expect([zone(g, on1), hand(g) - before]).toEqual(['graveyard', n]);
    }
  });

  it('Favorable Destiny: shroud while its controller has another creature', () => {
    const g = game(['Favorable Destiny']);
    const [aura, ogre] = [field(g, 'Favorable Destiny'), field(g, 'Ogre', 'bob')];
    g.objects[aura]!.attachedTo = { id: ogre, zcc: g.objects[ogre]!.zcc };
    const has = (x: GameState) => chars(x, x.objects[ogre]!).keywords.some((k) => k.id === 'shroud');
    field(g, 'Cat');
    expect(has(structuredClone(g))).toBe(false);
    field(g, 'Cat', 'bob');
    expect(has(structuredClone(g))).toBe(true);
  });
});
void [hit, pickNamed];
