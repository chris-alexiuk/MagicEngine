import { describe, expect, it } from 'vitest';
import { legalActions, viewFor, type Action, type GameState } from '../src/index.js';
import { act, give, makeCard } from './helpers.js';
import { on, settle, vanilla } from './cedh.js';
import { cast, DISCARD, game, yes, no, zone, type Kinds } from './printed.js';

/** Battles (CR 310): who protects one, who can attack it and who can block for it, and what beating a Siege gets. */
const ZENDIKAR = 'Invasion of Zendikar // Awakened Skyclave';
const calm: Kinds = { ...DISCARD, declare_attackers: { kind: 'declare_attackers', attacks: [] }, declare_blockers: { kind: 'declare_blockers', blocks: [] } };
const ZAP = vanilla('Zap', 'Instant', '{0}', 'Zap deals 3 damage to any target.');
const STIFLE = vanilla('Hush', 'Instant', '{0}', 'Counter target triggered ability.');
const BOUNCE = vanilla('Away', 'Instant', '{0}', "Return target nonland permanent to its owner's hand.");
const BLINK = vanilla('Blink', 'Instant', '{0}', "Exile target nonland permanent, then return it to the battlefield under its owner's control.");
const STEAL = vanilla('Mine Now', 'Sorcery', '{0}', 'Gain control of target permanent.');
const WALKER = vanilla('Walker', 'Legendary Planeswalker — Test', '{3}', '+1: You gain 1 life.', { loyalty: '4' });
const HARM = makeCard({
  name: 'Invasion of Harm // Harm Done',
  layout: 'transform',
  cmc: 2,
  type_line: 'Battle — Siege // Sorcery',
  card_faces: [
    { name: 'Invasion of Harm', type_line: 'Battle — Siege', mana_cost: '{2}', oracle_text: 'When this Siege enters, you gain 1 life.', defense: '3' },
    { name: 'Harm Done', type_line: 'Sorcery', mana_cost: '', oracle_text: 'Harm Done deals 5 damage to target player.', colors: ['R'] },
  ],
} as never);

const field = (g: GameState, name: string, player = 'alice') => {
  const id = give(g, player, name, 'battlefield');
  Object.assign(g.objects[id]!, { sick: false });
  return id;
};
const siege = (g: GameState, name = ZENDIKAR, protector = 'bob', player = 'alice') => {
  const id = field(g, name, player);
  Object.assign(g.objects[id]!, { counters: { defense: 3 }, protector });
  return id;
};
const battle = (id: string) => ({ kind: 'battle', object: id });
const attackers = (g: GameState) => settle(g, calm, (x) => x.pending?.kind === 'declare_attackers');
const attack = (g: GameState, attacks: [string, object][]) =>
  act(attackers(g), { type: 'choose', player: g.active, answer: { kind: 'declare_attackers', attacks: attacks.map(([attacker, target]) => ({ attacker, target })) } } as Action);
const done = (x: GameState) => x.step === 'main2' && !x.pending && !x.stack.length;
const main = (x: GameState) => x.step === 'main1' && x.active === 'alice' && !x.pending && !x.stack.length;

describe('battles', () => {
  it('an opponent of its controller protects a Siege; with one opponent, nobody has to say who', () => {
    let g = game([ZENDIKAR], { players: 3 });
    Object.assign(g.players.alice!.pool, { G: 1, C: 3 });
    const id = give(g, 'alice', ZENDIKAR, 'hand');
    g = settle(cast(g, 'alice', id), {}, (x) => x.pending?.kind === 'as_enters');
    expect(g.pending).toMatchObject({ choice: 'protector', player: 'alice', options: ['bob', 'carol'] });
    g = settle(act(g, { type: 'choose', player: 'alice', answer: { kind: 'as_enters', choice: 'carol' } } as Action), { search: { kind: 'search', objects: [] } as never }, main);
    expect([zone(g, id), g.objects[id]!.protector, g.objects[id]!.counters.defense]).toEqual(['battlefield', 'carol', 3]);
    let two = game([ZENDIKAR]);
    Object.assign(two.players.alice!.pool, { G: 1, C: 3 });
    const other = give(two, 'alice', ZENDIKAR, 'hand');
    two = settle(cast(two, 'alice', other), { search: { kind: 'search', objects: [] } as never }, main);
    expect(two.objects[other]!.protector).toBe('bob');
  });

  it('its controller attacks it, its protector blocks for it, and beaten it is cast transformed for nothing', () => {
    let g = game([ZENDIKAR], { players: 3 });
    const id = siege(g);
    const [bear, ogre] = [field(g, 'Bear'), field(g, 'Ogre')];
    const [wall, not] = [field(g, 'Cat', 'bob'), field(g, 'Cat', 'carol')];
    g = attack(g, [[bear, battle(id)], [ogre, battle(id)]]);
    g = settle(g, {}, (x) => x.pending?.kind === 'declare_blockers');
    expect(g.pending).toMatchObject({ player: 'bob', attackers: [bear, ogre], blockers: [wall] });
    expect(not).toBeTruthy();
    const before = [g.players.bob!.life, g.players.carol!.life];
    g = settle(g, { ...yes, declare_blockers: { kind: 'declare_blockers', blocks: [{ blocker: wall, attacker: bear }] } }, done);
    const o = g.objects[id]!;
    expect([o.zone, o.controller, g.cards[o.card]!.faces[o.face ?? 0]!.name]).toEqual(['battlefield', 'alice', 'Awakened Skyclave']);
    expect([g.players.bob!.life, g.players.carol!.life]).toEqual(before);
    expect(zone(g, wall)).toBe('graveyard');
  });

  it('damage from a spell beats it as well, and it stays exiled if it is not cast', () => {
    let g = game([ZENDIKAR, ZAP]);
    const id = siege(g);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Zap', 'hand'), { targets: [[on(id)]] }), no);
    expect([zone(g, id), g.objects[id]!.face ?? 0]).toEqual(['exile', 0]);
  });

  it('with its ability countered, it is put into the graveyard', () => {
    let g = game([ZENDIKAR, ZAP, STIFLE]);
    const id = siege(g);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Zap', 'hand'), { targets: [[on(id)]] }), {}, (x) => x.stack.some((e) => e.kind === 'ability'));
    expect(zone(g, id)).toBe('battlefield');
    const hush = give(g, 'alice', 'Hush', 'hand');
    const offered = legalActions(g, 'alice').find((a) => a.type === 'cast' && a.object === hush);
    expect(offered).toBeTruthy();
    const entry = g.stack.find((e) => e.kind === 'ability')!;
    g = settle(cast(g, 'alice', hush, { targets: [[{ kind: 'ability', entry: entry.id }]] }), yes);
    expect(zone(g, id)).toBe('graveyard');
  });

  it('a back face with a target is aimed as it is cast', () => {
    let g = game([HARM, ZAP]);
    const id = siege(g, 'Invasion of Harm // Harm Done');
    const before = g.players.bob!.life;
    g = settle(cast(g, 'alice', give(g, 'alice', 'Zap', 'hand'), { targets: [[on(id)]] }), {}, (x) => x.pending?.kind === 'cast_free');
    expect(g.pending).toMatchObject({ kind: 'cast_free', object: id, face: 1 });
    g = settle(act(g, { type: 'choose', player: 'alice', answer: { kind: 'cast_free', cast: true, targets: [[{ kind: 'player', player: 'bob' }]] } } as Action), {});
    expect([before - g.players.bob!.life, zone(g, id)]).toEqual([5, 'graveyard']);
  });

  it('its protector never attacks it; any other player can', () => {
    const g = game([ZENDIKAR], { players: 3 });
    const id = siege(g);
    for (const p of ['alice', 'bob', 'carol']) field(g, 'Bear', p);
    const can = (p: string) => {
      const x = settle(structuredClone(g), calm, (s) => s.pending?.kind === 'declare_attackers' && s.active === p);
      return (x.pending as { targets: { kind: string; object?: string }[] }).targets.some((t) => t.kind === 'battle' && t.object === id);
    };
    expect([can('alice'), can('bob'), can('carol')]).toEqual([true, false, true]);
  });

  it('gone while it is attacked: its attacker still attacks, can be blocked by who protected it, and deals no damage', () => {
    let g = game([ZENDIKAR, BOUNCE], { players: 3 });
    const id = siege(g);
    const bear = field(g, 'Bear');
    const wall = field(g, 'Giant', 'bob');
    field(g, 'Giant', 'carol');
    g = attack(g, [[bear, battle(id)]]);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Away', 'hand'), { targets: [[on(id)]] }), {}, (x) => x.pending?.kind === 'declare_blockers');
    expect([zone(g, id), g.pending]).toMatchObject(['hand', { player: 'bob', attackers: [bear], blockers: [wall] }]);
    const before = Object.values(g.players).map((p) => p.life);
    g = settle(g, calm, done);
    expect(Object.values(g.players).map((p) => p.life)).toEqual(before);
    expect(zone(g, bear)).toBe('battlefield');
  });

  it('a planeswalker that left and came back is not the one that was attacked (CR 506.4)', () => {
    for (const blinked of [false, true]) {
      let g = game([WALKER, BLINK]);
      const walker = field(g, 'Walker', 'bob');
      g.objects[walker]!.counters.loyalty = 4;
      const bear = field(g, 'Bear');
      g = attack(g, [[bear, { kind: 'planeswalker', object: walker }]]);
      if (blinked) g = settle(cast(g, 'alice', give(g, 'alice', 'Blink', 'hand'), { targets: [[on(walker)]] }), {}, (x) => !x.stack.length);
      g = settle(g, calm, done);
      expect(g.objects[walker]!.counters.loyalty).toBe(blinked ? 4 : 2);
    }
  });

  it('when its protector leaves the game, or takes it over, its controller picks another', () => {
    let g = game([ZENDIKAR], { players: 4 });
    const id = siege(g);
    g = act(g, { type: 'concede', player: 'bob' } as Action);
    g = settle(g, {}, (x) => Boolean(x.pending));
    expect(g.pending).toMatchObject({ kind: 'as_enters', choice: 'protector', player: 'alice', options: ['carol', 'dave'] });
    g = act(g, { type: 'choose', player: 'alice', answer: { kind: 'as_enters', choice: 'dave' } } as Action);
    expect(g.objects[id]!.protector).toBe('dave');

    let two = game([ZENDIKAR, STEAL]);
    const other = siege(two, ZENDIKAR, 'alice', 'bob');
    two = settle(cast(two, 'alice', give(two, 'alice', 'Mine Now', 'hand'), { targets: [[on(other)]] }), {}, main);
    expect([two.objects[other]!.controller, two.objects[other]!.protector]).toEqual(['alice', 'bob']);
  });

  it('Thrashing Frontliner: whenever it attacks a battle', () => {
    let g = game([ZENDIKAR, 'Thrashing Frontliner']);
    const id = siege(g);
    g.objects[id]!.counters.defense = 9;
    const raider = field(g, 'Thrashing Frontliner');
    const power = (viewFor(g, 'alice').objects[raider] as { power?: number }).power;
    expect(power === undefined || typeof power === 'number').toBe(true);
    g = settle(attack(g, [[raider, battle(id)]]), calm, done);
    const plain = Number(g.cards[g.objects[raider]!.card]!.faces[0]!.power);
    expect(9 - g.objects[id]!.counters.defense!).toBe(plain + 1);
  });
});
