import { describe, expect, it } from 'vitest';
import { activatedAbilities, apply, chars, decidesFor, eventsFor, legalActions, manaAbilities, viewFor, type GameState } from '../src/index.js';
import { act, give, toStep } from './helpers.js';
import { at, cast, CEDH, mana, on, onTop, settle, table, tokensOf, vanilla, zone } from './cedh.js';

const discard = (p: unknown, s: GameState) => ({ kind: 'discard_to_hand_size', objects: s.zones.hand[(p as { player: string }).player]!.slice(0, (p as { count: number }).count) }) as never;
const option = (choice: string) => ({ kind: 'choose_option', choice }) as never;

describe('controlling another player (CR 723)', () => {
  it('Emrakul, the Promised End: their next turn is decided by you, and then they take another', () => {
    let g = table(['Emrakul, the Promised End'], { players: 3 });
    mana(g, 'alice', { C: 13 });
    const [theirs] = onTop(g, 'bob', 'Forest', 'Bear');
    const hidden = g.zones.hand.bob![0]!;
    g = cast(g, 'alice', 'Emrakul, the Promised End');
    g = settle(g, { trigger_targets: { kind: 'trigger_targets', targets: [[at('bob')]] } as never });
    expect(g.controlled).toBeUndefined();
    expect(decidesFor(g, 'bob')).toBe('bob');
    expect(viewFor(g, 'alice').objects[hidden]).toBeUndefined();
    g = settle(g, { discard_to_hand_size: discard, declare_attackers: { kind: 'declare_attackers', attacks: [] } as never }, (s) => s.active === 'bob' && s.step === 'main1');
    expect([g.controlled, decidesFor(g, 'bob'), decidesFor(g, 'carol')]).toEqual([{ player: 'bob', by: 'alice' }, 'alice', 'carol']);
    // CR 723.4: Alice sees what Bob sees; Carol doesn't, and Bob still sees his own cards.
    expect(viewFor(g, 'alice').zones.hand.bob).toEqual(g.zones.hand.bob);
    expect(viewFor(g, 'alice').objects[hidden]!.card).toBe(g.objects[hidden]!.card);
    expect([viewFor(g, 'carol').zones.hand.bob, viewFor(g, 'bob').zones.hand.alice]).toEqual([g.zones.hand.bob!.length, g.zones.hand.alice!.length]);
    const drew = { type: 'drew', player: 'bob', object: theirs! } as never;
    expect(eventsFor(g, [drew], 'alice')).toEqual([drew]);
    expect(eventsFor(g, [drew], 'carol')).toEqual([{ type: 'drew', player: 'bob', object: '' }]);
    // It's still Bob's turn, with his cards.
    expect(legalActions(g, 'bob').some((a) => a.type === 'play_land')).toBe(true);
    expect(legalActions(g, 'alice').some((a) => a.type === 'play_land')).toBe(false);
    const turn = g.turn;
    g = settle(g, { discard_to_hand_size: discard, declare_attackers: { kind: 'declare_attackers', attacks: [] } as never }, (s) => s.turn > turn && s.step === 'main1');
    expect([g.active, g.controlled, decidesFor(g, 'bob')]).toEqual(['bob', undefined, 'bob']);
    g = settle(g, { discard_to_hand_size: discard, declare_attackers: { kind: 'declare_attackers', attacks: [] } as never }, (s) => s.turn > turn + 1 && s.step === 'main1');
    expect(g.active).toBe('carol');
  });

  it('the last to take control of a player has it, and it ends when they leave the game', () => {
    let g = table([], { players: 3 });
    g.controlNext = [{ player: 'bob', by: 'alice' }, { player: 'bob', by: 'carol' }];
    g = settle(g, { discard_to_hand_size: discard, declare_attackers: { kind: 'declare_attackers', attacks: [] } as never }, (s) => s.active === 'bob' && s.step === 'main1');
    expect([decidesFor(g, 'bob'), g.controlNext]).toEqual(['carol', undefined]);
    const r = apply(g, { type: 'concede', player: 'carol' });
    expect(r.ok && decidesFor(r.state, 'bob')).toBe('bob');
  });
});

describe('having the activated abilities of others', () => {
  const pinger = vanilla('Pinger', 'Creature — Human Wizard', '{R}', '{1}{R}, {T}: Pinger deals 1 damage to any target.', { power: '1', toughness: '1' });
  const pumper = vanilla('Pumper', 'Creature — Shade', '{B}', '{B}: Pumper gets +1/+1 until end of turn. Activate only once each turn.');
  const texts = (g: GameState, id: string) => activatedAbilities(g, g.objects[id]!).map((a) => a.text);
  const offered = (g: GameState, id: string) => legalActions(g, 'alice').filter((a) => (a.type === 'activate' || a.type === 'activate_mana') && a.object === id).length;

  it('Agatha’s Soul Cauldron: creatures with +1/+1 counters use the exiled creatures’ abilities, with mana of any color', () => {
    let g = table(["Agatha's Soul Cauldron", pinger]);
    const cauldron = give(g, 'alice', "Agatha's Soul Cauldron", 'battlefield');
    const [bear, elf] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Elf', 'battlefield')];
    const theirs = give(g, 'bob', 'Bear', 'battlefield');
    g.objects[theirs]!.counters['+1/+1'] = 1;
    const [dead, rock] = [give(g, 'bob', 'Pinger', 'graveyard'), give(g, 'bob', 'Rock', 'graveyard')];
    // An artifact card: exiled, and nothing more.
    g = settle(act(g, { type: 'activate', player: 'alice', object: cauldron, ability: 0, targets: [[on(rock)]] } as never));
    expect([zone(g, rock), g.objects[bear]!.counters['+1/+1'] ?? 0, texts(g, bear)]).toEqual(['exile', 0, []]);
    g.objects[cauldron]!.tapped = false;
    g = settle(act(g, { type: 'activate', player: 'alice', object: cauldron, ability: 0, targets: [[on(dead)]] } as never), { trigger_targets: { kind: 'trigger_targets', targets: [[on(bear)]] } as never });
    expect([zone(g, dead), g.objects[bear]!.counters['+1/+1']]).toEqual(['exile', 1]);
    expect([texts(g, bear).length, texts(g, elf).length, texts(g, theirs).length]).toEqual([1, 0, 0]);
    // {1}{R} with nothing but green mana, for a creature's ability — and not for a spell.
    mana(g, 'alice', { G: 2 });
    give(g, 'alice', 'Shock', 'hand');
    expect(legalActions(g, 'alice').some((a) => a.type === 'cast' && g.objects[a.object]!.card === 'Shock')).toBe(false);
    g = settle(act(g, { type: 'activate', player: 'alice', object: bear, ability: 0, targets: [[at('bob')]] } as never));
    expect([g.players.bob!.life, g.objects[bear]!.tapped, g.players.alice!.pool.G]).toEqual([19, true, 0]);
    // The Cauldron gone, the cards it exiled lend nothing.
    g.objects[cauldron]!.zcc++;
    g.clock++;
    expect(texts(g, bear)).toEqual([]);
  });

  it('Marvin, Murderous Mimic: those of your creatures that aren’t called Marvin, granted ones and mana too', () => {
    const teacher = vanilla('Teacher', 'Enchantment', '{G}', 'Elves you control have "{2}: Draw a card."');
    let g = table(['Marvin, Murderous Mimic', pinger, pumper, teacher]);
    const marvin = give(g, 'alice', 'Marvin, Murderous Mimic', 'battlefield');
    give(g, 'alice', 'Elf', 'battlefield');
    give(g, 'bob', 'Pinger', 'battlefield');
    expect([texts(g, marvin), manaAbilities(g, g.objects[marvin]!).map((a) => a.text)]).toEqual([[], ['{T}: Add {G}.']]);
    give(g, 'alice', 'Elf', 'battlefield');
    // (Two Elves: one such ability is as good as two.)
    expect(manaAbilities(g, g.objects[marvin]!)).toHaveLength(1);
    give(g, 'alice', 'Teacher', 'battlefield');
    expect(texts(g, marvin)).toEqual(['{2}: Draw a card.']);
    // "Activate only once each turn": once for each creature it has it from, however the others come and go.
    const one = give(g, 'alice', 'Pumper', 'battlefield');
    mana(g, 'alice', { B: 5 });
    const pump = () => texts(g, marvin).findIndex((t) => t!.startsWith('{B}'));
    g = settle(act(g, { type: 'activate', player: 'alice', object: marvin, ability: pump() } as never));
    expect(chars(g, g.objects[marvin]!).power).toBe(3);
    give(g, 'alice', 'Pinger', 'battlefield');
    expect(apply(g, { type: 'activate', player: 'alice', object: marvin, ability: pump() } as never).ok).toBe(false);
    give(g, 'alice', 'Pumper', 'battlefield');
    g = settle(act(g, { type: 'activate', player: 'alice', object: marvin, ability: pump() } as never));
    expect([chars(g, g.objects[marvin]!).power, chars(g, g.objects[one]!).power]).toEqual([4, 2]);
    expect(apply(g, { type: 'activate', player: 'alice', object: marvin, ability: pump() } as never).ok).toBe(false);
  });

  it('two that have each other’s don’t go round for ever', () => {
    const ooze = vanilla('Ooze', 'Creature — Ooze', '{B}', 'Ooze has all activated abilities of each other creature with a +1/+1 counter on it.');
    const g = table(['Marvin, Murderous Mimic', ooze, pinger]);
    const [marvin, o, p] = [give(g, 'alice', 'Marvin, Murderous Mimic', 'battlefield'), give(g, 'alice', 'Ooze', 'battlefield'), give(g, 'alice', 'Pinger', 'battlefield')];
    for (const id of [marvin, p]) g.objects[id]!.counters['+1/+1'] = 1;
    expect([texts(g, marvin).length, texts(g, o).length, offered(g, p)]).toEqual([1, 1, 0]);
  });

  it('Hazel’s Brewmaster: your Foods have what it exiled', () => {
    let g = table(["Hazel's Brewmaster", pinger]);
    const dead = give(g, 'bob', 'Pinger', 'graveyard');
    mana(g, 'alice', { B: 5, G: 5, C: 5 });
    g = settle(cast(g, 'alice', "Hazel's Brewmaster"), { trigger_targets: { kind: 'trigger_targets', targets: [[on(dead)]] } as never });
    const [food] = tokensOf(g, 'alice');
    expect([zone(g, dead), texts(g, food!)]).toEqual(['exile', ['{2}, {T}, Sacrifice this token: You gain 3 life.', '{1}{R}, {T}: Pinger deals 1 damage to any target.']]);
    mana(g, 'alice', { R: 1, C: 1 });
    // (Not a creature: no summoning sickness.)
    g = settle(act(g, { type: 'activate', player: 'alice', object: food, ability: 1, targets: [[at('bob')]] } as never));
    expect([g.players.bob!.life, zone(g, food!)]).toEqual([19, 'battlefield']);
  });

  it('Quicksilver Elemental: a creature’s abilities until end of turn, for blue mana', () => {
    let g = table(['Quicksilver Elemental', pinger]);
    const q = give(g, 'alice', 'Quicksilver Elemental', 'battlefield');
    const p = give(g, 'bob', 'Pinger', 'battlefield');
    mana(g, 'alice', { U: 1 });
    g = settle(act(g, { type: 'activate', player: 'alice', object: q, ability: 0, targets: [[on(p)]] } as never));
    expect(texts(g, q)).toHaveLength(2);
    // {1}{R}: blue mana will do for the {R}, black won't.
    mana(g, 'alice', { B: 2 });
    expect(apply(g, { type: 'activate', player: 'alice', object: q, ability: 1, targets: [[at('bob')]] } as never).ok).toBe(false);
    mana(g, 'alice', { B: 1, U: 1 });
    g = settle(act(g, { type: 'activate', player: 'alice', object: q, ability: 1, targets: [[at('bob')]] } as never));
    expect([g.players.bob!.life, g.players.alice!.pool.U, g.players.alice!.pool.B]).toEqual([19, 0, 0]);
    g = settle(g, { discard_to_hand_size: discard, declare_attackers: { kind: 'declare_attackers', attacks: [] } as never }, (s) => s.active === 'bob');
    expect(texts(g, q)).toHaveLength(1);
  });
});

describe('for a while', () => {
  const passTurn = { discard_to_hand_size: discard, declare_attackers: { kind: 'declare_attackers', attacks: [] } as never };

  it('Karn, the Great Creator: an artifact is a creature as big as its mana value, until your next turn', () => {
    let g = table(['Karn, the Great Creator']);
    const karn = give(g, 'alice', 'Karn, the Great Creator', 'battlefield');
    g.objects[karn]!.counters.loyalty = 5;
    const rock = give(g, 'alice', 'Big Rock', 'battlefield');
    const ring = give(g, 'bob', 'Sol Ring', 'battlefield');
    g = settle(act(g, { type: 'activate', player: 'alice', object: karn, ability: 0, targets: [[on(rock)]] } as never));
    const now = (id: string) => { const c = chars(g, g.objects[id]!); return [c.types.join(' '), c.power, c.toughness]; };
    expect([now(rock), g.objects[karn]!.counters.loyalty]).toEqual([['Artifact Creature', 5, 5], 6]);
    expect(manaAbilities(g, g.objects[ring]!)).toHaveLength(0);
    g = settle(g, passTurn, (s) => s.active === 'bob' && s.step === 'main1');
    expect(now(rock)[0]).toBe('Artifact Creature');
    g = settle(g, passTurn, (s) => s.active === 'alice' && s.step === 'upkeep');
    expect(chars(g, g.objects[rock]!).types).toEqual(['Artifact']);
  });

  it('Gideon of the Trials: a permanent deals no damage until your next turn', () => {
    const gun = vanilla('Gun', 'Artifact', '{1}', '{T}: Gun deals 3 damage to any target.');
    let g = table(['Gideon of the Trials', gun]);
    const gideon = give(g, 'alice', 'Gideon of the Trials', 'battlefield');
    g.objects[gideon]!.counters.loyalty = 3;
    const [one, two] = [give(g, 'bob', 'Gun', 'battlefield'), give(g, 'bob', 'Gun', 'battlefield')];
    g = settle(act(g, { type: 'activate', player: 'alice', object: gideon, ability: 0, targets: [[on(one)]] } as never));
    g = settle(g, passTurn, (s) => s.active === 'bob' && s.step === 'main1');
    for (const id of [one, two]) g = settle(act(g, { type: 'activate', player: 'bob', object: id, ability: 0, targets: [[at('alice')]] } as never), {}, (s) => !s.stack.length && s.priority === 'bob');
    expect(g.players.alice!.life).toBe(17);
    g = settle(g, passTurn, (s) => s.active === 'alice' && s.step === 'main1');
    expect(g.prevention).toHaveLength(0);
  });
});

describe('what a card asks of what happened', () => {
  it('Preston, the Vanisher: a creature that comes in without being cast, and only that', () => {
    const blink = vanilla('Blink', 'Instant', '{W}', 'Exile target creature you control, then return that card to the battlefield under your control.');
    let g = table(['Preston, the Vanisher', blink]);
    give(g, 'alice', 'Preston, the Vanisher', 'battlefield');
    mana(g, 'alice', { G: 1, C: 1 });
    const bear = give(g, 'alice', 'Bear', 'hand');
    g = settle(act(g, { type: 'cast', player: 'alice', object: bear } as never));
    expect([zone(g, bear), tokensOf(g, 'alice')]).toEqual(['battlefield', []]);
    mana(g, 'alice', { W: 1 });
    g = settle(cast(g, 'alice', 'Blink', { targets: [[on(bear)]] }));
    const [token] = tokensOf(g, 'alice');
    const c = chars(g, g.objects[token!]!);
    expect([c.name, c.power, c.toughness, c.colors, c.subtypes]).toEqual(['Bear', 0, 1, ['W'], ['Illusion']]);
  });

  it('Moonshadow: permanent cards into your graveyard from anywhere, once for as many as go together', () => {
    const mill = vanilla('Grinder', 'Sorcery', '{0}', 'Mill four cards.');
    let g = table(['Moonshadow', mill]);
    mana(g, 'alice', { B: 1 });
    g = settle(cast(g, 'alice', 'Moonshadow'));
    const [moon] = g.zones.battlefield.filter((id) => g.objects[id]!.card === 'Moonshadow');
    const size = () => [chars(g, g.objects[moon!]!).power, g.objects[moon!]!.counters['-1/-1'] ?? 0];
    expect(size()).toEqual([1, 6]);
    onTop(g, 'alice', 'Bear', 'Forest', 'Shock', 'Rock');
    g = settle(cast(g, 'alice', 'Grinder'));
    expect(size()).toEqual([2, 5]);
    // Only instants and sorceries: nothing.
    onTop(g, 'alice', 'Shock', 'Shock', 'Shock', 'Shock');
    g = settle(cast(g, 'alice', 'Grinder'));
    expect(size()).toEqual([2, 5]);
    // Without a -1/-1 counter on it, it doesn't trigger.
    g.objects[moon!]!.counters['-1/-1'] = 0;
    onTop(g, 'alice', 'Bear', 'Bear', 'Bear', 'Bear');
    g = cast(g, 'alice', 'Grinder');
    g = settle(g, {}, (s) => !s.stack.some((e) => e.kind === 'spell'));
    expect(g.stack).toHaveLength(0);
  });

  it('Nature’s Chosen: tap the enchanted creature, if it’s white and untapped, once a turn', () => {
    const knight = vanilla('Knight', 'Creature — Human Knight', '{W}');
    let g = table(["Nature's Chosen", knight]);
    const enchanting = (name: string) => { const c = give(g, 'alice', name, 'battlefield'); const a = give(g, 'alice', "Nature's Chosen", 'battlefield'); g.objects[a]!.attachedTo = { id: c, zcc: g.objects[c]!.zcc }; g.clock++; return [c, a] as const; };
    const [kn, aura] = enchanting('Knight');
    const [, green] = enchanting('Bear');
    const rock = give(g, 'alice', 'Rock', 'battlefield');
    g.objects[rock]!.tapped = true;
    const can = (id: string) => legalActions(g, 'alice').filter((a) => a.type === 'activate' && a.object === id).map((a) => (a as { ability: number }).ability);
    expect([can(aura), can(green)]).toEqual([[0, 1], [0]]);
    g = settle(act(g, { type: 'activate', player: 'alice', object: aura, ability: 1, targets: [[on(rock)]], costs: { crew: [kn] } } as never));
    expect([g.objects[kn]!.tapped, g.objects[rock]!.tapped]).toEqual([true, false]);
    g = settle(act(g, { type: 'activate', player: 'alice', object: aura, ability: 0 } as never));
    expect([g.objects[kn]!.tapped, can(aura)]).toEqual([false, []]);
  });

  it('Volatile Stormdrake: spells can target it, opponents’ abilities can’t; four energy, and what it costs to keep the creature', () => {
    const pinger = vanilla('Pinger', 'Creature — Human Wizard', '{R}', '{T}: Pinger deals 1 damage to any target.');
    let g = table(['Volatile Stormdrake', pinger]);
    const drake = give(g, 'alice', 'Volatile Stormdrake', 'battlefield');
    const theirs = give(g, 'bob', 'Pinger', 'battlefield');
    const mine = give(g, 'alice', 'Pinger', 'battlefield');
    const bolt = give(g, 'bob', 'Shock', 'hand');
    mana(g, 'bob', { R: 1 });
    g = act(g, { type: 'pass', player: 'alice' });
    expect(apply(g, { type: 'activate', player: 'bob', object: theirs, ability: 0, targets: [[on(drake)]] } as never).ok).toBe(false);
    expect(apply(g, { type: 'activate', player: 'bob', object: theirs, ability: 0, targets: [[on(mine)]] } as never).ok).toBe(true);
    expect(apply(g, { type: 'cast', player: 'bob', object: bolt, targets: [[on(drake)]] } as never).ok).toBe(true);
  });

  it('Volatile Stormdrake as it enters: the creature is yours for energy equal to its mana value', () => {
    const run = (pay: boolean) => {
      let g = table(['Volatile Stormdrake']);
      const bear = give(g, 'bob', 'Bear', 'battlefield');
      mana(g, 'alice', { U: 1, C: 1 });
      g = settle(cast(g, 'alice', 'Volatile Stormdrake'), { trigger_targets: { kind: 'trigger_targets', targets: [[on(bear)]] } as never, pay: { kind: 'pay', pay } as never });
      const drake = g.zones.battlefield.find((id) => g.objects[id]!.card === 'Volatile Stormdrake')!;
      return [g.objects[drake]!.controller, zone(g, bear), g.objects[bear]!.controller, g.players.alice!.counters?.energy ?? (g.players.alice as unknown as { energy?: number }).energy];
    };
    expect(run(true)).toEqual(['bob', 'battlefield', 'alice', 2]);
    expect(run(false).slice(0, 2)).toEqual(['bob', 'graveyard']);
  });

  it('Zilortha, Apex of Ikoria: your non-Human creatures deal their damage past blockers if you like', () => {
    const human = vanilla('Squire', 'Creature — Human', '{W}');
    const wall = vanilla('Wall', 'Creature — Wall', '{W}', '', { power: '0', toughness: '9' });
    let g = table(['Invasion of Ikoria // Zilortha, Apex of Ikoria', human, wall]);
    const zil = give(g, 'alice', 'Invasion of Ikoria // Zilortha, Apex of Ikoria', 'battlefield');
    g.objects[zil]!.face = 1;
    const [bear, squire] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Squire', 'battlefield')];
    const [w1, w2] = [give(g, 'bob', 'Wall', 'battlefield'), give(g, 'bob', 'Wall', 'battlefield')];
    g.clock++;
    g = settle(g, {
      declare_attackers: { kind: 'declare_attackers', attacks: [{ attacker: bear, target: at('bob') }, { attacker: squire, target: at('bob') }] } as never,
      declare_blockers: { kind: 'declare_blockers', blocks: [{ blocker: w1, attacker: bear }, { blocker: w2, attacker: squire }] } as never,
      assign_combat_damage: (p) => {
        const { choices } = p as unknown as { choices: { attacker: string; unblockedTarget?: unknown }[] };
        expect(choices.map((c) => c.attacker)).toEqual([bear]);
        expect(choices[0]!.unblockedTarget).toBeTruthy();
        return { kind: 'assign_combat_damage', assignments: { [bear]: [{ to: at('bob'), amount: 2 }] } } as never;
      },
    }, (s) => s.step === 'main2');
    expect(g.players.bob!.life).toBe(18);
  });
});
