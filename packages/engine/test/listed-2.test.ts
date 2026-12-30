import { describe, expect, it } from 'vitest';
import { chars, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle, vanilla } from './cedh.js';
import { game, no, onTop, pickNamed, tokens, use, yes, zone, type Kinds } from './printed.js';
import { calm, field, fight, hand, life, mana, pay, pick, play, player, size, to, until } from './scenes.js';

/** Cards from further down the list: spells, and what may be cast. */
const named = (...names: string[]): Kinds => ({ choose_objects: pickNamed(...names) });
const obj = (object: string) => ({ kind: 'object', object });
const aim = (...ids: string[]) => ({ targets: ids.map((object) => [obj(object)]) });
const at = (...ps: string[]) => ({ targets: ps.map((p) => [player(p)]) });
const zones = (g: GameState, ...ids: string[]) => ids.map((id) => zone(g, id));
const has = (g: GameState, id: string, k: string) => chars(g, g.objects[id]!).keywords.some((x) => x.id === k);
const casts = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a): a is Extract<Action, { type: 'cast' }> => a.type === 'cast' && a.object === id);
const none = (g: GameState, who = 'alice') => void (g.players[who]!.pool = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
const pool = (g: GameState, who = 'alice') => Object.entries(g.players[who]!.pool).filter(([, n]) => n).map(([c, n]) => `${n}${c}`).join('');
const loyal = (g: GameState, name: string, n: number, who = 'alice') => {
  const id = field(g, name, who);
  g.objects[id]!.counters = { loyalty: n };
  return id;
};
const card = vanilla;
const free: Kinds = { cast_free: (p) => ({ kind: 'cast_free', cast: true, targets: [[player('bob')]] }) as never };

describe('for nothing', () => {
  it('World War Hulk: the next red or green creature spell, and only that', () => {
    let g = game(['World War Hulk', card('Weird', 'Creature — Weird', '{5}{G}{G}')]);
    mana(g);
    g = play(g, 'World War Hulk');
    none(g);
    const [cat, giant, weird, dead] = [give(g, 'alice', 'Cat', 'hand'), give(g, 'alice', 'Giant', 'hand'), give(g, 'alice', 'Weird', 'hand'), give(g, 'alice', 'Weird', 'graveyard')];
    expect([cat, giant, weird, dead].map((x) => casts(g, x).length > 0)).toEqual([false, true, true, false]);
    g = settle(act(g, casts(g, weird)[0]!));
    expect(zone(g, weird)).toBe('battlefield');
    expect(casts(g, giant)).toHaveLength(0);
    // The second chapter in your next turn.
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1', to(obj(weird)));
    expect(g.objects[weird]!.counters['+1/+1']).toBe(3);
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1', to(obj(weird)));
    expect([...size(g, weird), has(g, weird, 'trample')]).toEqual([10, 10, true]);
  });

  it('Nahiri: an Equipment for nothing, anything else for its cost', () => {
    for (const top of ['Sword', 'Rock']) {
      let g = game(['Nahiri, Forged in Fury']);
      field(g, 'Nahiri, Forged in Fury');
      const ogre = field(g, 'Ogre');
      const sword = field(g, 'Sword');
      g.objects[sword]!.attachedTo = { id: ogre, zcc: g.objects[ogre]!.zcc };
      const [first] = onTop(g, 'alice', top);
      g = fight(g, [[ogre, player('bob')]]);
      expect([zone(g, first!), casts(g, first!).length > 0]).toEqual(['exile', top === 'Sword']);
      mana(g);
      expect(casts(g, first!).length).toBeGreaterThan(0);
    }
  });

  it('Yusri: X coins, a card for each won, two damage for each lost', () => {
    let g = game(["Yusri, Fortune's Flame"]);
    const yusri = field(g, "Yusri, Fortune's Flame");
    const n = hand(g);
    g = fight(g, [[yusri, player('bob')]], [], { choose_option: { kind: 'choose_option', choice: '5' } as never });
    const won = hand(g) - n;
    expect(life(g, 'alice')).toEqual([20 - 2 * (5 - won)]);
  });

  it('Knowledge Pool: one card for another, never the same', () => {
    let g = game(['Knowledge Pool']);
    onTop(g, 'alice', 'Forest', 'Forest', 'Pain');
    onTop(g, 'bob', 'Forest', 'Forest', 'Forest');
    mana(g);
    g = play(g, 'Knowledge Pool');
    expect(g.zones.exile).toHaveLength(6);
    const shock = give(g, 'alice', 'Shock', 'hand');
    const pain = g.zones.exile.find((x) => g.cards[g.objects[x]!.card]!.name === 'Pain')!;
    let offered: string[] = [];
    g = settle(act(g, { type: 'cast', player: 'alice', object: shock, ...at('bob') } as Action), {
      ...free,
      choose_objects: (p) => {
        offered = (p as { candidates: string[] }).candidates;
        return { kind: 'choose_objects', objects: [pain] };
      },
    });
    expect(offered).not.toContain(shock);
    // Pain was cast from exile: it triggers nothing. Shock stays there.
    expect([zone(g, shock), zone(g, pain), ...life(g, 'bob')]).toEqual(['exile', 'graveyard', 17]);
  });

  it('Jhoira: four counters on the card of this activation, and suspend (CR 702.62)', () => {
    let g = game(['Jhoira of the Ghitu']);
    const jhoira = field(g, 'Jhoira of the Ghitu');
    const [giant, ogre, land] = [give(g, 'alice', 'Giant', 'hand'), give(g, 'alice', 'Ogre', 'hand'), give(g, 'alice', 'Forest', 'hand')];
    mana(g);
    expect(() => use(g, 'alice', jhoira, /Exile a nonland/, { costs: { exile: [land] } })).toThrow();
    g = settle(use(g, 'alice', jhoira, /Exile a nonland/, { costs: { exile: [giant] } }));
    expect([zone(g, giant), g.objects[giant]!.counters.time, g.objects[giant]!.suspended]).toEqual(['exile', 4, true]);
    g = settle(use(g, 'alice', jhoira, /Exile a nonland/, { costs: { exile: [ogre] } }));
    expect([g.objects[giant]!.counters.time, g.objects[ogre]!.counters.time]).toEqual([4, 4]);
    for (let i = 0; i < 3; i++) g = until(until(g, 'bob', 'main1', { ...yes }), 'alice', 'main1', { ...yes });
    expect([g.objects[giant]!.counters.time, g.objects[ogre]!.counters.time]).toEqual([1, 1]);
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1', { ...yes });
    expect([...zones(g, giant, ogre), has(g, giant, 'haste')]).toEqual(['battlefield', 'battlefield', true]);
  });

  it('Rogue Class: their cards, at the third level, with any mana', () => {
    let g = game(['Rogue Class']);
    const cls = field(g, 'Rogue Class');
    const cat = field(g, 'Cat');
    const [shock] = onTop(g, 'bob', 'Shock');
    g = fight(g, [[cat, player('bob')]]);
    expect([zone(g, shock!), g.objects[shock!]!.hiddenFor]).toEqual(['exile', 'alice']);
    mana(g);
    expect(casts(g, shock!)).toHaveLength(0);
    g = settle(use(g, 'alice', cls, /Level 2|\{1\}\{U\}\{B\}/));
    expect(has(g, cat, 'menace')).toBe(true);
    g = settle(use(g, 'alice', cls, /Level 3|\{2\}\{U\}\{B\}/));
    none(g);
    g.players.alice!.pool.G = 1;
    expect(casts(g, shock!).length).toBeGreaterThan(0);
  });

  it('Summons of Saruman: flashback with the X its cards say', () => {
    let g = game(['Summons of Saruman']);
    const summons = give(g, 'alice', 'Summons of Saruman', 'graveyard');
    const fuel = [give(g, 'alice', 'Cat', 'graveyard'), give(g, 'alice', 'Ogre', 'graveyard')];
    onTop(g, 'alice', 'Forest', 'Shock');
    mana(g);
    g = act(g, { type: 'cast', player: 'alice', object: summons, x: 2, alt: 'flashback', costs: { exile: fuel } } as Action);
    g = settle(g, { ...free, ...named('Shock') });
    expect([...zones(g, summons, ...fuel), g.objects[tokens(g, 'alice', 'Orc')[0]!]!.counters['+1/+1'], ...life(g, 'bob')]).toEqual(['exile', 'exile', 'exile', 2, 18]);
  });
});

describe('what a card gives to another', () => {
  it('Havengul Lich: that card’s activated abilities, once it is cast', () => {
    let g = game(['Havengul Lich', card('Pinger', 'Creature — Wizard', '{U}', '{T}: Pinger deals 1 damage to any target.', { power: '1', toughness: '1' })]);
    const lich = field(g, 'Havengul Lich');
    const [pinger, cat] = [give(g, 'bob', 'Pinger', 'graveyard'), give(g, 'alice', 'Cat', 'hand')];
    mana(g);
    g = settle(use(g, 'alice', lich, /You may cast target/, aim(pinger)));
    const pings = (x: GameState) => legalActions(x, 'alice').some((a) => a.type === 'activate' && a.object === lich && (a.ability ?? 0) > 0);
    // Another spell isn't it.
    g = settle(act(g, { type: 'cast', player: 'alice', object: cat } as Action));
    expect(pings(g)).toBe(false);
    g = settle(act(g, casts(g, pinger)[0]!));
    expect([zone(g, pinger), g.objects[pinger]!.controller, pings(g)]).toEqual(['battlefield', 'alice', true]);
    expect(pings(until(g, 'bob', 'main1'))).toBe(false);
  });

  it('Amazing Spider-Man: web-slinging for colored legendary spells', () => {
    let g = game(['Peter Parker // Amazing Spider-Man', card('Statue', 'Legendary Artifact', '{9}')]);
    const peter = field(g, 'Peter Parker // Amazing Spider-Man');
    const cat = field(g, 'Cat');
    mana(g);
    g = settle(use(g, 'alice', peter, /Transform/));
    expect(g.objects[peter]!.face).toBe(1);
    none(g);
    Object.assign(g.players.alice!.pool, { W: 1, U: 1, G: 1 });
    const [legend, statue] = [give(g, 'alice', 'Legend', 'hand'), give(g, 'alice', 'Statue', 'hand')];
    expect(casts(g, legend)).toHaveLength(0);
    g.objects[cat]!.tapped = true;
    expect([casts(g, legend).length > 0, casts(g, statue).length > 0]).toEqual([true, false]);
    g = settle(act(g, casts(g, legend)[0]!));
    expect(zones(g, legend, cat)).toEqual(['battlefield', 'hand']);
  });

  it('Sliver Gravemother: encore for its mana value', () => {
    let g = game(['Sliver Gravemother', card('Big Sliver', 'Creature — Sliver', '{2}{G}', '', { power: '3', toughness: '3' })], { players: 3 });
    field(g, 'Sliver Gravemother');
    const [sliver, cat] = [give(g, 'alice', 'Big Sliver', 'graveyard'), give(g, 'alice', 'Cat', 'graveyard')];
    const encore = (x: GameState, id: string) => legalActions(x, 'alice').filter((a) => a.type === 'activate' && a.object === id);
    none(g);
    g.players.alice!.pool.C = 2;
    expect(encore(g, sliver)).toHaveLength(0);
    g.players.alice!.pool.C = 3;
    expect([encore(g, sliver).length, encore(g, cat).length]).toEqual([1, 0]);
    g = settle(act(g, encore(g, sliver)[0]!));
    expect([tokens(g, 'alice', 'Big Sliver').length, zone(g, sliver), pool(g)]).toEqual([2, 'exile', '']);
  });

  it('Djinn Illuminatus: replicate for instants and sorceries', () => {
    let g = game(['Djinn Illuminatus']);
    field(g, 'Djinn Illuminatus');
    none(g);
    g.players.alice!.pool.R = 3;
    g = settle(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Shock', 'hand'), ...at('bob'), extras: ['replicate', 'replicate'] } as Action), { copy_targets: { kind: 'copy_targets', targets: [[player('bob')]] } as never });
    expect([...life(g, 'bob'), pool(g)]).toEqual([14, '']);
  });

  it('Shadow the Hedgehog: split second for mana from an artifact (CR 702.61)', () => {
    for (const fromRing of [true, false]) {
      let g = game(['Shadow the Hedgehog', card('Slow', 'Sorcery', '{2}', 'You gain 1 life.')]);
      field(g, 'Shadow the Hedgehog');
      const ring = field(g, 'Sol Ring');
      none(g);
      if (fromRing) g = act(g, { type: 'activate_mana', player: 'alice', object: ring, ability: 0 } as Action);
      else g.players.alice!.pool.C = 2;
      const shock = give(g, 'bob', 'Shock', 'hand');
      mana(g, 'bob');
      g = act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Slow', 'hand') } as Action);
      g = act(g, { type: 'pass', player: 'alice' } as Action);
      expect(casts(g, shock, 'bob').length > 0).toBe(!fromRing);
    }
  });
});

describe('the stack', () => {
  it('Glen Elendra’s Answer: every spell and ability of theirs', () => {
    let g = game(["Glen Elendra's Answer", card('Bell', 'Artifact', '{0}', '{0}: You gain 1 life.')]);
    const bell = field(g, 'Bell', 'bob');
    g = until(g, 'bob', 'main1');
    mana(g);
    g = act(g, { type: 'cast', player: 'bob', object: give(g, 'bob', 'Costly', 'hand'), autoTap: true, ...(mana(g, 'bob'), {}) } as Action);
    g = act(g, legalActions(g, 'bob').find((a) => a.type === 'activate' && a.object === bell)!);
    g = act(g, legalActions(g, 'bob').find((a) => a.type === 'activate' && a.object === bell)!);
    g = act(g, { type: 'pass', player: 'bob' } as Action);
    g = settle(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', "Glen Elendra's Answer", 'hand') } as Action));
    expect([tokens(g, 'alice', 'Faerie').length, ...life(g, 'bob')]).toEqual([3, 20]);
  });

  it('Summary Dismissal: exiled, countered', () => {
    let g = game(['Summary Dismissal', card('Bell', 'Artifact', '{0}', '{0}: You gain 1 life.')]);
    const bell = field(g, 'Bell', 'bob');
    g = until(g, 'bob', 'main1');
    mana(g), mana(g, 'bob');
    const costly = give(g, 'bob', 'Costly', 'hand');
    g = act(g, { type: 'cast', player: 'bob', object: costly } as Action);
    g = act(g, legalActions(g, 'bob').find((a) => a.type === 'activate' && a.object === bell)!);
    g = act(g, { type: 'pass', player: 'bob' } as Action);
    g = settle(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Summary Dismissal', 'hand') } as Action));
    expect([zone(g, costly), ...life(g, 'bob')]).toEqual(['exile', 20]);
  });

  it('The Peregrine Dynamo: another legend’s ability, not a commander’s', () => {
    let g = game(['The Peregrine Dynamo', card('Fountain', 'Legendary Artifact', '{0}', '{0}: You gain 1 life.')]);
    const dynamo = field(g, 'The Peregrine Dynamo');
    const [one, two] = [field(g, 'Fountain'), field(g, 'Bear')];
    mana(g);
    g = act(g, legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === one)!);
    const copy = (x: GameState) => legalActions(x, 'alice').filter((a) => a.type === 'activate' && a.object === dynamo);
    expect(copy(g).length).toBeGreaterThan(0);
    Object.assign(g.objects[one]!, { commander: true });
    expect(copy({ ...g })).toHaveLength(0);
    void two;
  });
});

describe('turns, steps and cards drawn', () => {
  it('Fatespinner: the draw step, the main phases or the combat phase', () => {
    for (const what of ['Draw step', 'Main phase', 'Combat phase']) {
      let g = game(['Fatespinner']);
      field(g, 'Fatespinner');
      const ogre = field(g, 'Ogre', 'bob');
      const seen = new Set<string>();
      const n = hand(g, 'bob');
      let drawn = 0;
      g = settle(g, { ...calm, ...pick(new RegExp(what)) }, (x) => {
        if (x.active === 'bob') seen.add(x.step);
        if (x.active === 'bob' && x.step === 'end') drawn = hand(x, 'bob') - n;
        return x.active === 'bob' && x.step === 'end' && !x.pending && !x.stack.length;
      });
      expect([what, seen.has('main1'), seen.has('main2'), seen.has('declare_attackers') || seen.has('beginning_of_combat'), drawn]).toEqual([what, what !== 'Main phase', what !== 'Main phase', what !== 'Combat phase', what === 'Draw step' ? 0 : 1]);
      void ogre;
    }
  });

  it('Obeka: that many more upkeeps', () => {
    let g = game(['Obeka, Splitter of Seconds', card('Clock', 'Artifact', '{0}', 'At the beginning of your upkeep, you gain 1 life.')]);
    const obeka = field(g, 'Obeka, Splitter of Seconds');
    field(g, 'Clock');
    const [p] = size(g, obeka);
    g = fight(g, [[obeka, player('bob')]]);
    expect(life(g, 'alice')).toEqual([20 + p!]);
  });

  it('Asmodeus: seven cards kept for later, and paid for', () => {
    let g = game(['Asmodeus the Archfiend']);
    const he = field(g, 'Asmodeus the Archfiend');
    const n = hand(g);
    mana(g);
    g = settle(use(g, 'alice', he, /Draw seven/));
    expect([hand(g) - n, g.zones.exile.length]).toEqual([0, 7]);
    g = settle(use(g, 'alice', he, /Return all/));
    expect([hand(g) - n, g.zones.exile.length, ...life(g, 'alice')]).toEqual([7, 0, 13]);
  });

  it('Omnath: three colored symbols, three mana of its colors', () => {
    for (const [top, gets] of [['Triple', true], ['Giant', false]] as const) {
      let g = game(['Omnath, Locus of All', card('Triple', 'Creature — Elemental', '{1}{R}{G}{G}')]);
      g = until(g, 'bob', 'main1');
      field(g, 'Omnath, Locus of All');
      onTop(g, 'alice', 'Forest', top);
      const n = hand(g);
      g = until(g, 'alice', 'main1', { ...yes, ...named(), choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options[0]! }) });
      expect([hand(g) - n, pool(g).length > 0]).toEqual([2, gets]);
    }
  });

  it('Rocco: each player their own card, and a Food for a card from exile', () => {
    let g = game(['Rocco, Street Chef']);
    const rocco = field(g, 'Rocco, Street Chef');
    const [mine] = onTop(g, 'alice', 'Forest');
    const [theirs] = onTop(g, 'bob', 'Rock');
    g = until(g, 'bob', 'main1');
    expect(zones(g, mine!, theirs!)).toEqual(['exile', 'exile']);
    mana(g, 'bob'), mana(g);
    expect(casts(g, theirs!, 'bob').length).toBeGreaterThan(0);
    g = settle(act(g, casts(g, theirs!, 'bob')[0]!), to(obj(rocco)));
    expect([g.objects[rocco]!.counters['+1/+1'], tokens(g, 'alice', 'Food').length]).toEqual([1, 1]);
    g = until(g, 'alice', 'main1');
    expect(legalActions(g, 'alice').some((a) => a.type === 'play_land' && a.object === mine)).toBe(true);
  });
});

void [no, tokens, calm, pay, loyal];
