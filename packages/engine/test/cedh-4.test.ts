import { describe, expect, it } from 'vitest';
import { apply, chars, createGame, eventsFor, legalActions, viewFor, type Action, type GameState } from '../src/index.js';
import { act, actWithEvents, CARDS, give } from './helpers.js';
import { at, cast, CEDH, mana, on, settle, table, vanilla, zone } from './cedh.js';

const option = (choice: string) => ({ kind: 'choose_option', choice }) as never;
const casts = (g: GameState, player: string, id: string) => legalActions(g, player).filter((a): a is Extract<Action, { type: 'cast' }> => a.type === 'cast' && a.object === id);
const activations = (g: GameState, player: string, id: string) => legalActions(g, player).filter((a) => (a.type === 'activate' || a.type === 'activate_mana') && a.object === id);

describe('mana that depends on something', () => {
  it('Metalworker: two for each artifact card shown, as many as you like', () => {
    let g = table(['Metalworker']);
    const worker = give(g, 'alice', 'Metalworker', 'battlefield');
    const [rock, ring] = [give(g, 'alice', 'Rock', 'hand'), give(g, 'alice', 'Sol Ring', 'hand')];
    const [a] = activations(g, 'alice', worker) as { costs?: { reveal?: string[] } }[];
    expect(a!.costs!.reveal!.sort()).toEqual([rock, ring].sort());
    const some = act(g, { type: 'activate_mana', player: 'alice', object: worker, ability: 0, costs: { reveal: [ring] } } as never);
    expect(some.players.alice!.pool.C).toBe(2);
    expect(apply(g, { type: 'activate_mana', player: 'alice', object: worker, ability: 0, costs: { reveal: [give(g, 'alice', 'Bear', 'hand')] } } as never).ok).toBe(false);
    // Big Rock, for {5}: it taps for that by itself, for three artifact cards besides that one.
    give(g, 'alice', 'Rock', 'hand');
    const big = give(g, 'alice', 'Big Rock', 'hand');
    const { state, events } = actWithEvents(g, { type: 'cast', player: 'alice', object: big, autoTap: true } as never);
    expect(events.filter((e) => e.type === 'revealed').map((e) => (e as { objects: string[] }).objects.length)).toEqual([3]);
    g = settle(state);
    expect([zone(g, big), g.objects[worker]!.tapped]).toEqual(['battlefield', true]);
  });

  it('Jeweled Amulet: gives back the type of mana it was given', () => {
    let g = table(['Jeweled Amulet']);
    const amulet = give(g, 'alice', 'Jeweled Amulet', 'battlefield');
    mana(g, 'alice', { B: 1 });
    expect(activations(g, 'alice', amulet).map((a) => a.type)).toEqual(['activate']);
    g = settle(act(g, { type: 'activate', player: 'alice', object: amulet, ability: 0 } as never));
    expect([g.objects[amulet]!.counters.charge, g.players.alice!.pool.B]).toEqual([1, 0]);
    g.objects[amulet]!.tapped = false;
    mana(g, 'alice', { G: 1 });
    // Not while it has a counter.
    expect(activations(g, 'alice', amulet).map((a) => a.type)).toEqual(['activate_mana']);
    g = act(g, { type: 'activate_mana', player: 'alice', object: amulet, ability: 0 } as never);
    expect([g.players.alice!.pool.B, g.objects[amulet]!.counters.charge ?? 0]).toEqual([1, 0]);
    // Colorless is a type of mana too.
    g.objects[amulet]!.tapped = false;
    mana(g, 'alice', { B: 0, G: 0, C: 1 });
    g = settle(act(g, { type: 'activate', player: 'alice', object: amulet, ability: 0 } as never));
    g.objects[amulet]!.tapped = false;
    g = act(g, { type: 'activate_mana', player: 'alice', object: amulet, ability: 0 } as never);
    expect(g.players.alice!.pool.C).toBe(1);
  });

  it('Open the Omenpaths: two and two, for creature and enchantment spells', () => {
    let g = table(['Open the Omenpaths']);
    mana(g, 'alice', { R: 1, C: 2 });
    g = settle(cast(g, 'alice', 'Open the Omenpaths', { modes: [0] }), { choose_option: (p) => (expect((p as { options: string[] }).options).toHaveLength(10), option('{U}{U}{G}{G}')) });
    const [bear, spell] = [give(g, 'alice', 'Bear', 'hand'), give(g, 'alice', 'Counterspell', 'hand')];
    expect([casts(g, 'alice', bear).length, casts(g, 'alice', spell).length]).toEqual([1, 0]);
    g = settle(act(g, { type: 'cast', player: 'alice', object: bear, autoTap: true } as never));
    expect(zone(g, bear)).toBe('battlefield');
  });
});

describe('what a spell is cast for', () => {
  it('Blazing Shoal: a red card given up, and X is its mana value', () => {
    let g = table(['Blazing Shoal', vanilla('Dragon', 'Creature — Dragon', '{7}{R}{R}')]);
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const shoal = give(g, 'alice', 'Blazing Shoal', 'hand');
    const [dragon, shock] = [give(g, 'alice', 'Dragon', 'hand'), give(g, 'alice', 'Shock', 'hand')];
    give(g, 'alice', 'Elf', 'hand');
    const ways = casts(g, 'alice', shoal);
    expect(ways.map((a) => [a.alt, a.x, a.costs?.exile])).toEqual([['alt', 1, [shock]], ['alt', 9, [dragon]]]);
    expect(apply(g, { ...ways[1]!, x: 3 }).ok).toBe(false);
    g = settle(act(g, { ...ways[1]!, targets: [[on(bear)]] }));
    expect([chars(g, g.objects[bear]!).power, zone(g, dragon), zone(g, shoal)]).toEqual([11, 'exile', 'graveyard']);
    // For its mana cost X is what's paid.
    const again = give(g, 'alice', 'Blazing Shoal', 'hand');
    mana(g, 'alice', { R: 4 });
    expect(casts(g, 'alice', again).find((a) => !a.alt)).toMatchObject({ x: 0, xMax: 2 });
  });

  it('Disrupting Shoal: counters a spell of exactly that mana value', () => {
    const run = (given: string) => {
      let g = table(['Disrupting Shoal', vanilla('Two', 'Instant', '{1}{U}'), vanilla('One', 'Instant', '{U}')], { player: 'bob' });
      const shoal = give(g, 'alice', 'Disrupting Shoal', 'hand');
      give(g, 'alice', given, 'hand');
      mana(g, 'bob', { G: 2 });
      const bear = give(g, 'bob', 'Bear', 'hand');
      g = act(g, { type: 'cast', player: 'bob', object: bear } as never);
      g = act(g, { type: 'pass', player: 'bob' });
      const [way] = casts(g, 'alice', shoal);
      g = settle(act(g, { ...way!, targets: [[on(bear)]] }));
      return zone(g, bear);
    };
    expect([run('Two'), run('One')]).toEqual(['graveyard', 'battlefield']);
  });

  it('Dawnhand Dissident: creature cards of yours it exiled, for three counters more, on your turn', () => {
    let g = table(['Dawnhand Dissident', vanilla('Ox', 'Creature — Ox', '{W}', '', { power: '0', toughness: '8' })]);
    const elf = give(g, 'alice', 'Dawnhand Dissident', 'battlefield');
    const big = give(g, 'alice', 'Ox', 'battlefield');
    const [mine, shock, theirs] = [give(g, 'alice', 'Bear', 'graveyard'), give(g, 'alice', 'Shock', 'graveyard'), give(g, 'bob', 'Bear', 'graveyard')];
    for (const id of [mine, shock, theirs]) {
      g.objects[elf]!.tapped = false;
      g = settle(act(g, { type: 'activate', player: 'alice', object: elf, ability: 1, targets: [[on(id)]], costs: { blighted: [big] } } as never));
      g.objects[big]!.counters = {};
    }
    expect([mine, shock, theirs].map((id) => zone(g, id))).toEqual(['exile', 'exile', 'exile']);
    mana(g, 'alice', { G: 4, R: 1 });
    expect([mine, shock, theirs].map((id) => casts(g, 'alice', id).length)).toEqual([0, 0, 0]);
    const other = give(g, 'alice', 'Bear', 'battlefield');
    g.objects[other]!.counters = { '+1/+1': 2, charge: 2 };
    expect([mine, shock, theirs].map((id) => casts(g, 'alice', id).length)).toEqual([1, 0, 0]);
    g = settle(act(g, casts(g, 'alice', mine)[0]!));
    expect([zone(g, mine), Object.values(g.objects[other]!.counters).reduce((a, b) => a + b, 0), g.players.alice!.pool.G]).toEqual(['battlefield', 1, 2]);
  });
});

describe('Hidden Strings and cipher (CR 702.99)', () => {
  const yes = { kind: 'may', yes: true } as never;
  const encode = (id: string | null) => ({ kind: 'choose_objects', objects: id ? [id] : [] }) as never;
  const setup = () => {
    let g = table(['Hidden Strings']);
    const [bear, rock, ring] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Rock', 'battlefield'), give(g, 'bob', 'Sol Ring', 'battlefield')];
    g.objects[rock]!.tapped = true;
    mana(g, 'alice', { U: 1, C: 1 });
    const strings = give(g, 'alice', 'Hidden Strings', 'hand');
    g = act(g, { type: 'cast', player: 'alice', object: strings, targets: [[on(rock)], [on(ring)]] } as never);
    return { g, bear, rock, ring, strings };
  };

  it('either, both or neither of the two; and the card may be left to go to the graveyard', () => {
    const s = setup();
    const g = settle(s.g, { may: [{ kind: 'may', yes: false } as never, yes, yes], choose_objects: encode(null) });
    expect([g.objects[s.rock]!.tapped, g.objects[s.ring]!.tapped, zone(g, s.strings)]).toEqual([true, true, 'graveyard']);
  });

  it('encoded on a creature, it’s cast again as that one connects, for as long as it stays in exile and the creature in play', () => {
    const s = setup();
    let g = settle(s.g, { may: yes, choose_objects: (p) => (expect((p as { candidates: string[] }).candidates).toEqual([s.bear]), encode(s.bear)) });
    expect([zone(g, s.strings), g.effects.length]).toEqual(['exile', 1]);
    const combat = {
      declare_attackers: { kind: 'declare_attackers', attacks: [{ attacker: s.bear, target: at('bob') }] } as never,
      declare_blockers: { kind: 'declare_blockers', blocks: [] } as never,
    };
    g.objects[s.ring]!.tapped = false;
    let copies = 0;
    g = settle(g, { ...combat, may: yes, choose_objects: encode(null), cast_free: () => (copies++, { kind: 'cast_free', cast: true, targets: [[on(s.rock)], [on(s.ring)]] } as never) }, (x) => x.step === 'main2' && !x.stack.length && !x.pending);
    expect([copies, g.players.bob!.life, zone(g, s.strings)]).toEqual([1, 18, 'exile']);
    // The copy is gone; the card is still encoded, until the creature leaves.
    expect(Object.values(g.objects).filter((o) => o.spellCopy)).toEqual([]);
    expect(chars(g, g.objects[s.bear]!).keywords).toHaveLength(1);
    const away = act(g, { type: 'manual', player: 'alice', op: { kind: 'move', object: s.strings, to: 'graveyard' } } as never);
    expect(chars(away, away.objects[s.bear]!).keywords).toHaveLength(0);
  });
});

describe('extra turns (CR 500.7)', () => {
  const quiet = { declare_attackers: { kind: 'declare_attackers', attacks: [] } as never, declare_blockers: { kind: 'declare_blockers', blocks: [] } as never, discard_to_hand_size: (p: unknown, s: GameState) => ({ kind: 'discard_to_hand_size', objects: s.zones.hand[(p as { player: string }).player]!.slice(0, (p as { count: number }).count) }) as never };
  const walk = vanilla('Walk', 'Sorcery', '{0}', 'Take an extra turn after this one.');
  const nextTurn = (g: GameState) => { const t = g.turn; return settle(g, quiet, (s) => s.over || (s.turn > t && s.step === 'main1')); };

  it('Alchemist’s Gambit: damage can’t be prevented in that turn, and at its end you lose — another extra turn isn’t that one', () => {
    const shield = vanilla('Shield', 'Instant', '{0}', 'Prevent all damage that would be dealt to target player this turn.');
    /** What a Shock does to Bob past a shield, this turn. */
    const shock = (g: GameState): [GameState, number] => {
      g = settle(cast(g, 'alice', 'Shield', { targets: [[at('bob')]] }));
      mana(g, 'alice', { R: 1 });
      const life = g.players.bob!.life;
      g = settle(cast(g, 'alice', 'Shock', { targets: [[at('bob')]] }));
      return [g, life - g.players.bob!.life];
    };
    const run = (cleave: boolean) => {
      let g = table(["Alchemist's Gambit", walk, shield]);
      mana(g, 'alice', cleave ? { U: 2, R: 1, C: 4 } : { R: 2, C: 1 });
      const gambit = give(g, 'alice', "Alchemist's Gambit", 'hand');
      g = settle(act(g, { type: 'cast', player: 'alice', object: gambit, ...(cleave ? { alt: 'cleave' } : {}) } as never));
      expect(zone(g, gambit)).toBe('exile');
      // The turn Walk gives, created last, comes first: nothing is said of that one.
      let [walked, gambled] = [0, 0];
      [g, walked] = shock(nextTurn(settle(cast(g, 'alice', 'Walk'))));
      g = nextTurn(g);
      expect([g.active, g.over]).toEqual(['alice', false]);
      [g, gambled] = shock(g);
      g = nextTurn(g);
      return [walked, gambled, g.over ? `${g.winner} won` : `${g.active}’s turn`];
    };
    expect(run(false)).toEqual([0, 2, 'bob won']);
    expect(run(true)).toEqual([0, 2, 'bob’s turn']);
  });

  it('one taken after somebody else’s turn doesn’t cost the player their own (CR 500.7)', () => {
    const fortune = vanilla('Fortune', 'Instant', '{0}', 'Take an extra turn after this one.');
    let g = table([fortune], { players: 3 });
    const id = give(g, 'bob', 'Fortune', 'hand');
    g = act(g, { type: 'pass', player: 'alice' });
    g = settle(act(g, { type: 'cast', player: 'bob', object: id } as never));
    const order: string[] = [];
    for (let i = 0; i < 5; i++) order.push((g = nextTurn(g)).active);
    expect(order).toEqual(['bob', 'bob', 'carol', 'alice', 'bob']);
  });
});

describe('Deadpool, Trading Card: exchanged text boxes', () => {
  const drawer = vanilla('Drawer', 'Creature — Human', '{U}', 'Flying\nWhen Drawer enters, draw a card.\n{T}: Drawer deals 1 damage to any target.\nWhen Drawer dies, you gain 3 life.', { power: '1', toughness: '1' });
  const swap = (id: string | null) => ({ kind: 'as_enters', copy: id }) as never;
  const setup = (choose: boolean) => {
    let g = table(['Deadpool, Trading Card', drawer]);
    const them = give(g, 'bob', 'Drawer', 'battlefield');
    mana(g, 'alice', { B: 1, R: 1, C: 2 });
    const hand = g.zones.hand.alice!.length;
    g = settle(cast(g, 'alice', 'Deadpool, Trading Card'), { as_enters: (p) => (expect((p as { candidates: string[] }).candidates).toEqual([them]), swap(choose ? them : null)) });
    const pool = g.zones.battlefield.find((id) => g.objects[id]!.card === 'Deadpool, Trading Card')!;
    return { g, them, pool, drew: g.zones.hand.alice!.length - hand };
  };
  const can = (g: GameState, player: string, id: string) => legalActions(g, player).filter((a) => a.type === 'activate' && a.object === id).length;

  it('each has the other’s abilities, and its own name, types and size; what it says as it enters counts', () => {
    const { g, them, pool, drew } = setup(true);
    const now = (id: string) => { const c = chars(g, g.objects[id]!); return [c.name, c.power, c.toughness, c.keywords.map((k) => k.id)]; };
    expect([now(pool), now(them)]).toEqual([['Deadpool, Trading Card', 5, 3, ['flying']], ['Drawer', 1, 1, []]]);
    // "When this creature enters, draw a card."
    expect(drew).toBe(1);
    // Bob pays Deadpool's upkeep now; and what dies as the other does, does what it says now.
    let h = settle(g, { discard_to_hand_size: (p, s) => ({ kind: 'discard_to_hand_size', objects: s.zones.hand[(p as { player: string }).player]!.slice(0, (p as { count: number }).count) }) as never, declare_attackers: { kind: 'declare_attackers', attacks: [] } as never }, (s) => s.active === 'bob' && s.step === 'main1');
    expect([h.players.bob!.life, h.players.alice!.life]).toEqual([17, 20]);
    mana(h, 'bob', { R: 2 });
    const over = (x: GameState) => !x.stack.length && !x.pending && x.priority === 'bob';
    for (let i = 0; i < 2; i++) h = settle(cast(h, 'bob', 'Shock', { targets: [[on(pool)]] }), {}, over);
    expect([zone(h, pool), h.players.alice!.life, h.objects[pool]!.textBox]).toEqual(['graveyard', 23, undefined]);
    // The one left keeps the text it was given.
    mana(h, 'bob', { C: 3 });
    expect(can(h, 'bob', them)).toBe(1);
  });

  it('or it keeps its own', () => {
    const { g, pool, them, drew } = setup(false);
    expect([drew, g.objects[pool]!.textBox, g.objects[them]!.textBox]).toEqual([0, undefined, undefined]);
    mana(g, 'alice', { C: 3 });
    expect(can(g, 'alice', pool)).toBe(1);
  });
});

describe('Hunting Velociraptor: Dinosaur spells have prowl', () => {
  const dino = vanilla('Rex', 'Creature — Dinosaur', '{5}{G}{G}');
  it('for {2}{R}, once a creature of yours of the spell’s types has dealt combat damage to a player', () => {
    let g = table(['Hunting Velociraptor', dino]);
    const raptor = give(g, 'alice', 'Hunting Velociraptor', 'battlefield');
    const [rex, bear] = [give(g, 'alice', 'Rex', 'hand'), give(g, 'alice', 'Bear', 'hand')];
    mana(g, 'alice', { R: 1, C: 2 });
    expect(casts(g, 'alice', rex)).toEqual([]);
    g = settle(g, { declare_attackers: { kind: 'declare_attackers', attacks: [{ attacker: raptor, target: at('bob') }] } as never, declare_blockers: { kind: 'declare_blockers', blocks: [] } as never }, (s) => s.step === 'main2');
    mana(g, 'alice', { R: 1, C: 2 });
    expect([casts(g, 'alice', rex).map((a) => a.alt), casts(g, 'alice', bear).length]).toEqual([['prowl'], 0]);
    g = settle(act(g, casts(g, 'alice', rex)[0]!));
    expect(zone(g, rex)).toBe('battlefield');
  });
});

describe('what others’ effects do to a permanent that enters as a copy (CR 616.1)', () => {
  it('is done once, to what it is a copy of — or to itself when it copies nothing', () => {
    const clone = vanilla('Double', 'Creature — Shapeshifter', '{0}', 'You may have Double enter as a copy of any creature on the battlefield.', { power: '0', toughness: '1' });
    const mimic = vanilla('Bearer', 'Creature — Construct', '{0}', 'Each other Bear you control enters with an additional +1/+1 counter on it.');
    const shifty = vanilla('Shifter', 'Creature — Construct', '{0}', 'Each other Shapeshifter you control enters with an additional +1/+1 counter on it.');
    const run = (copy: boolean, others: boolean) => {
      let g = table([clone, mimic, shifty]);
      if (others) for (const n of ['Bearer', 'Shifter']) give(g, 'alice', n, 'battlefield');
      const bear = give(g, 'bob', 'Bear', 'battlefield');
      g = settle(cast(g, 'alice', 'Double'), { as_enters: { kind: 'as_enters', copy: copy ? bear : null } as never });
      const it = Object.values(g.objects).find((o) => o.card === 'Double' && o.controller === 'alice' && o.cast)!;
      return [it.copyOf?.card ?? 'itself', it.counters['+1/+1'] ?? 0];
    };
    expect([run(true, true), run(false, true), run(true, false)]).toEqual([['Bear', 1], ['itself', 1], ['Bear', 0]]);
  });
});

describe('_____ Goblin and name stickers (CR 123)', () => {
  const goblin = '_____ Goblin';
  const game = (stickers?: string[]) => createGame({ players: ['alice', 'bob'].map((id) => ({ id, name: id, deck: [...Array.from({ length: 30 }, () => 'Forest'), goblin], ...(stickers ? { stickers } : {}) })), cards: { ...CARDS, [goblin]: CEDH[goblin]! }, format: 'constructed', seed: 4, firstPlayer: 'alice' }).state;

  it('three sheets at random of those a player brings; nobody has any without a card that wants them', () => {
    const named = (x: GameState) => x.players.alice!.stickers!.filter((s) => !s.includes(':'));
    expect(named(game())).toHaveLength(9);
    expect(named(game(['Playable Delusionary Hydra', 'Ancestral Hot Dog Minotaur', 'Night Brushwagg Ringmaster'])).sort()).toEqual(['Ancestral', 'Brushwagg', 'Delusionary', 'Hot Dog', 'Hydra', 'Minotaur', 'Night', 'Playable', 'Ringmaster']);
    expect(table([]).players.alice!.stickers).toBeUndefined();
  });

  it('{R} for each different vowel; a sticker is used once, and stays on the card wherever others can see it', () => {
    let g = table([goblin]);
    g.players.alice!.stickers = ['Playable', 'Delusionary', 'Hydra'];
    const enter = (id: string, reply: (options: string[]) => string | null) => {
      mana(g, 'alice', { R: 1, C: 2 });
      g = settle(act(g, { type: 'cast', player: 'alice', object: id } as never), { may: { kind: 'may', yes: true } as never, choose_option: (p) => option(reply((p as { options: string[] }).options)!) });
    };
    const [one, two] = [give(g, 'alice', goblin, 'hand'), give(g, 'alice', goblin, 'hand')];
    enter(one, (options) => (expect(options).toEqual(['Delusionary', 'Playable', 'Hydra', 'No sticker']), 'Delusionary'));
    expect([g.players.alice!.pool.R, chars(g, g.objects[one]!).name]).toEqual([6, 'Delusionary Goblin']);
    mana(g, 'alice', { R: 0 });
    enter(two, (options) => (expect(options).toEqual(['Playable', 'Hydra', 'No sticker']), 'Playable'));
    expect(g.players.alice!.pool.R).toBe(3);
    const moved = (to: string) => act(g, { type: 'manual', player: 'alice', op: { kind: 'move', object: one, to } } as never).objects[one]!.stickers;
    expect([moved('graveyard'), moved('exile'), moved('hand')]).toEqual([['Delusionary'], ['Delusionary'], undefined]);
  });

  it('and none without one', () => {
    let g = table([goblin]);
    g.players.alice!.stickers = ['Playable'];
    mana(g, 'alice', { R: 1, C: 2 });
    g = settle(cast(g, 'alice', goblin), { choose_option: option('No sticker') });
    expect(g.players.alice!.pool.R).toBe(0);
  });
});

describe('the tournament cards as a whole', () => {
  it('each of them is read to the last word', () => {
    const unread = Object.values(CEDH).flatMap((c) => c.faces.flatMap((f) => [...f.unparsed, ...(f.manualKeywords ?? [])].map((l) => `${c.name}: ${l}`)));
    expect(unread).toEqual([]);
    expect(Object.values(CEDH).filter((c) => c.automation !== 'full').map((c) => c.name)).toEqual([]);
    expect(Object.keys(CEDH)).toHaveLength(75);
  });
});

describe('cards of the rest of the pool that the same readers took in', () => {
  it("The Clone Saga III: the name chosen lasts for the turn, past the Saga", () => {
    const saga = vanilla('The Clone Saga', 'Enchantment — Saga', '{3}{U}', "(As this Saga enters and after your draw step, add a lore counter. Sacrifice after III.)\nI — Surveil 3.\nII — When you next cast a creature spell this turn, copy it, except the copy isn't legendary.\nIII — Choose a card name. Whenever a creature with the chosen name deals combat damage to a player this turn, draw a card.");
    expect(saga.automation).toBe('full');
    let g = table([saga]);
    const s = give(g, 'alice', 'The Clone Saga', 'battlefield');
    const [bear, elf] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Elf', 'battlefield')];
    g.objects[s]!.counters.lore = 2;
    const replies = {
      choose_option: option('Bear'),
      declare_attackers: (_: unknown, x: GameState) => ({ kind: 'declare_attackers', attacks: zone(x, s) === 'graveyard' ? [bear, elf].map((attacker) => ({ attacker, target: at('bob') })) : [] }),
      declare_blockers: { kind: 'declare_blockers', blocks: [] },
      discard_to_hand_size: (p: { player: string; count: number }, x: GameState) => ({ kind: 'discard_to_hand_size', objects: x.zones.hand[p.player]!.slice(0, p.count) }),
    };
    g = settle(g, replies as never, (x) => x.step === 'main1' && !x.stack.length && !x.pending && zone(x, s) !== 'battlefield');
    expect(zone(g, s)).toBe('graveyard');
    const hand = g.zones.hand.alice!.length;
    g = settle(g, replies as never, (x) => x.step === 'main2');
    expect(g.zones.hand.alice!.length).toBe(hand + 1);
  });
});

describe('CR 115.7d: new targets for a copy take the place of the old ones', () => {
  const flame = vanilla('Twinflame', 'Sorcery', '{1}{R}', "Strive — This spell costs {2}{R} more to cast for each target beyond the first.\nChoose any number of target creatures you control. For each of them, create a token that's a copy of that creature, except it has haste. Exile those tokens at the beginning of the next end step.");
  const mage = vanilla('Dualcaster Mage', 'Creature — Human Wizard', '{1}{R}{R}', 'Flash\nWhen this creature enters, copy target instant or sorcery spell. You may choose new targets for the copy.', { keywords: ['Flash'] });
  const tokens = (g: GameState) => Object.values(g.objects).filter((o) => o.token && o.zone === 'battlefield').length;

  it('Twinflame with one target copied: one target again, whichever it is — and with none, none', () => {
    let g = table([flame, mage]);
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const [spell, wizard] = [give(g, 'alice', 'Twinflame', 'hand'), give(g, 'alice', 'Dualcaster Mage', 'hand')];
    mana(g, 'alice', { R: 9 });
    const none = act(act(g, { type: 'cast', player: 'alice', object: spell, targets: [[]] } as never), { type: 'cast', player: 'alice', object: wizard } as never);
    // Nothing to choose: the copy has no targets either.
    expect(tokens(settle(none, {}))).toBe(0);

    g = act(act(g, { type: 'cast', player: 'alice', object: spell, targets: [[on(bear)]] } as never), { type: 'cast', player: 'alice', object: wizard } as never);
    g = settle(g, {}, (s) => s.pending?.kind === 'copy_targets');
    expect(g.pending).toMatchObject({ kind: 'copy_targets', prompts: [{ count: 1, upTo: false }] });
    const choose = (targets: string[]) => apply(g, { type: 'choose', player: 'alice', answer: { kind: 'copy_targets', targets: [targets.map(on)] } } as never);
    expect([choose([]).ok, choose([bear, wizard]).ok, choose([wizard]).ok]).toEqual([false, false, true]);
  });
});

describe('CR 406.3: exiled face down, and gone on before anyone could look', () => {
  it('Beseech the Mirror: the others know a card was found, not which', () => {
    const beseech = vanilla('Beseech the Mirror', 'Sorcery', '{1}{B}{B}{B}', "Bargain (You may sacrifice an artifact, enchantment, or token as you cast this spell.)\nSearch your library for a card, exile it face down, then shuffle. If this spell was bargained, you may cast the exiled card without paying its mana cost if that spell's mana value is 4 or less. Put the exiled card into your hand if it wasn't cast this way.", { keywords: ['Bargain'] });
    expect(beseech.automation).toBe('full');
    let g = table([beseech, vanilla('Secret Plan', 'Sorcery', '{9}', 'Draw a card.')]);
    const plan = give(g, 'alice', 'Secret Plan', 'library');
    mana(g, 'alice', { B: 4 });
    const spell = give(g, 'alice', 'Beseech the Mirror', 'hand');
    g = act(g, { type: 'cast', player: 'alice', object: spell } as never);
    g = act(act(g, { type: 'pass', player: 'alice' }), { type: 'pass', player: 'bob' });
    const found = actWithEvents(g, { type: 'choose', player: 'alice', answer: { kind: 'search', objects: [plan] } } as never);
    expect(zone(found.state, plan)).toBe('hand');
    for (const seen of [viewFor(found.state, 'bob'), eventsFor(found.state, found.events, 'bob')]) expect(JSON.stringify(seen)).not.toMatch(new RegExp(`Secret Plan|"${plan}"`));
    expect(JSON.stringify(viewFor(found.state, 'alice'))).toContain('Secret Plan');
  });
});
