import { describe, expect, it } from 'vitest';
import { activatedAbilities, hasKeyword, legalActions, power, toughness, type Action, type GameState, type PlayerId } from '../src/index.js';
import { act, give, illegal, toStep } from './helpers.js';
import { on, settle, vanilla } from './cedh.js';
import { cast, free, game, hit, lands, tokens, use, zone, type Kinds } from './printed.js';

/** Static abilities given to other permanents (CR 113.10), offers to every player, and abilities others may activate, as printed. */
const at = (player: string) => ({ kind: 'player', player }) as never;
const attach = (g: GameState, what: string, to: string) => { g.objects[what]!.attachedTo = { id: to, zcc: g.objects[to]!.zcc }; };
const pt = (g: GameState, id: string) => [power(g, g.objects[id]!), toughness(g, g.objects[id]!)];

describe('a static ability something else gives it', () => {
  it('Inspiring Leader: your commander gives it to the creature tokens of whoever controls the commander', () => {
    let g = game(['Inspiring Leader', vanilla('Cat Maker', 'Sorcery', '{0}', 'Create a 1/1 white Cat creature token.')]);
    const [legend, bear] = [give(g, 'alice', 'Legend', 'battlefield'), give(g, 'alice', 'Bear', 'battlefield')];
    give(g, 'alice', 'Inspiring Leader', 'battlefield');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Cat Maker', 'hand')));
    const [cat] = tokens(g, 'alice', 'Cat');
    expect(pt(g, cat!)).toEqual([1, 1]);
    g.objects[legend]!.commander = true;
    g = act(g, { type: 'pass', player: 'alice' });
    expect(pt(g, cat!)).toEqual([3, 3]);
    expect(pt(g, bear)).toEqual([2, 2]);
  });

  it('Rune of Might: on a creature, or on an Equipment for what that is attached to', () => {
    const g = game(['Rune of Might']);
    const [bear, cat, sword] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Cat', 'battlefield'), give(g, 'alice', 'Sword', 'battlefield')];
    const [one, two] = [give(g, 'alice', 'Rune of Might', 'battlefield'), give(g, 'alice', 'Rune of Might', 'battlefield')];
    attach(g, one, cat);
    attach(g, two, sword);
    attach(g, sword, bear);
    const s = act(g, { type: 'pass', player: 'alice' });
    expect([pt(s, cat), pt(s, bear)]).toEqual([[2, 2], [4, 3]]);
    expect([hasKeyword(s, s.objects[cat]!, 'trample'), hasKeyword(s, s.objects[bear]!, 'trample')]).toEqual([true, true]);
  });

  it('Dan Lewis: any other artifact as an Equipment', () => {
    let g = game(['Dan Lewis']);
    const [dan, rock, sword] = [give(g, 'alice', 'Dan Lewis', 'battlefield'), give(g, 'alice', 'Rock', 'battlefield'), give(g, 'alice', 'Sword', 'battlefield')];
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    lands(g, 'alice', 1);
    expect(activatedAbilities(g, g.objects[rock]!).map((a) => a.text)).toEqual(['Equip {1}']);
    expect(activatedAbilities(g, g.objects[sword]!)).toHaveLength(1);
    g = settle(act(g, { type: 'activate', player: 'alice', object: rock, ability: 0, targets: [[on(bear)]], autoTap: true } as Action));
    expect(g.objects[rock]!.attachedTo?.id).toBe(bear);
    expect(pt(g, bear)).toEqual([3, 2]);
    expect(zone(g, dan)).toBe('battlefield');
  });

  it('Callaphe, Beloved of the Sea: a spell of theirs costs more for each it targets of yours', () => {
    const g = toStep(game(['Callaphe, Beloved of the Sea']), 'main1', 'bob');
    give(g, 'alice', 'Callaphe, Beloved of the Sea', 'battlefield');
    const [bear, rock] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Rock', 'battlefield')];
    const pain = give(g, 'bob', 'Pain', 'hand');
    expect(illegal(g, { type: 'cast', player: 'bob', object: pain, targets: [[on(bear)]], autoTap: true } as Action)).toBeTruthy();
    expect(() => cast(g, 'bob', pain, { targets: [[at('alice')]] })).not.toThrow();
    expect(zone(g, rock)).toBe('battlefield');
    lands(g, 'bob', 1);
    const s = cast(g, 'bob', pain, { targets: [[on(bear)]] });
    expect(s.zones.battlefield.filter((x) => s.objects[x]!.controller === 'bob' && s.objects[x]!.tapped)).toHaveLength(1);
  });

  it('Cloudsteel Kirin: while it is attached', () => {
    let g = game(['Cloudsteel Kirin']);
    const [kirin, bear] = [give(g, 'alice', 'Cloudsteel Kirin', 'battlefield'), give(g, 'alice', 'Bear', 'battlefield')];
    attach(g, kirin, bear);
    g.players.alice!.life = 2;
    g = settle(cast(g, 'alice', give(g, 'alice', 'Pain', 'hand'), { targets: [[at('alice')]] }));
    expect(g.players.alice!.life).toBe(-1);
    expect(g.over).toBe(false);
    g.objects[kirin]!.attachedTo = undefined as never;
    g = settle(cast(g, 'alice', give(g, 'alice', 'Insight', 'hand')), {}, (s) => s.over);
    expect(g.players.alice!.lost).toBe(true);
  });

  it('Tomik, Orzhov Lawmage: one attacker for each planeswalker of yours', () => {
    let g = game(['Tomik, Orzhov Lawmage']);
    give(g, 'alice', 'Tomik, Orzhov Lawmage', 'battlefield');
    const walker = give(g, 'alice', 'Walker', 'battlefield');
    g.objects[walker]!.counters.loyalty = 5;
    const two = [give(g, 'bob', 'Bear', 'battlefield'), give(g, 'bob', 'Ogre', 'battlefield')];
    g = toStep(g, 'main1', 'bob');
    g = settle(g, {}, (s) => s.pending?.kind === 'declare_attackers');
    const attack = (l: [string, object][]) => ({ type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: l.map(([attacker, target]) => ({ attacker, target })) } }) as Action;
    const w = { kind: 'planeswalker', object: walker };
    expect(illegal(g, attack(two.map((x) => [x, w])))).toBeTruthy();
    expect(() => act(g, attack([[two[0]!, w], [two[1]!, { kind: 'player', player: 'alice' }]]))).not.toThrow();
  });
});

describe('any player may', () => {
  /** Those who are asked say yes or no, by name. */
  const offers = (says: Record<string, boolean>, asked: string[] = []): Kinds => ({
    may: (p) => {
      const who = (p as { player: string }).player;
      asked.push(who);
      return { kind: 'may', yes: says[who] ?? false };
    },
    sacrifice: (p) => ({ kind: 'sacrifice', objects: [(p as { candidates: string[] }).candidates[0]!] }),
  });

  it('Vexing Devil: each opponent in turn order, and it goes if one of them did', () => {
    let g = game([free('Vexing Devil')], { players: 3 });
    const start = g;
    const devil = give(g, 'alice', 'Vexing Devil', 'hand');
    const asked: string[] = [];
    g = settle(cast(g, 'alice', devil), offers({ carol: true }, asked));
    expect(asked).toEqual(['bob', 'carol']);
    expect([g.players.alice!, g.players.bob!, g.players.carol!].map((p) => p.life)).toEqual([20, 20, 16]);
    expect(zone(g, devil)).toBe('graveyard');
    g = settle(cast(start, 'alice', devil), offers({}));
    expect(zone(g, devil)).toBe('battlefield');
  });

  it('Browbeat: three cards if no one does, the one who cast it among those asked', () => {
    let g = game([free('Browbeat')]);
    const card = give(g, 'alice', 'Browbeat', 'hand');
    const [start, before] = [g, g.zones.hand.alice!.length];
    const asked: string[] = [];
    g = settle(cast(g, 'alice', card, { targets: [[at('alice')]] }), offers({}, asked));
    expect(asked).toEqual(['alice', 'bob']);
    expect(g.zones.hand.alice).toHaveLength(before + 2);
    g = settle(cast(start, 'alice', card, { targets: [[at('alice')]] }), offers({ bob: true }));
    expect(g.zones.hand.alice).toHaveLength(before - 1);
    expect(g.players.bob!.life).toBe(15);
  });

  it('Desecration Demon: one counter however many are sacrificed; nobody without a creature is asked', () => {
    let g = game(['Desecration Demon'], { players: 4 });
    const demon = give(g, 'alice', 'Desecration Demon', 'battlefield');
    for (const p of ['bob', 'carol'] as const) give(g, p, 'Bear', 'battlefield');
    const asked: string[] = [];
    g = settle(toStep(g, 'beginning_of_combat'), offers({ bob: true, carol: true }, asked), (s) => !s.stack.length && !s.pending);
    expect(asked).toEqual(['bob', 'carol']);
    expect(g.objects[demon]!.counters['+1/+1']).toBe(1);
    expect(g.objects[demon]!.tapped).toBe(true);
    expect(g.zones.battlefield.filter((x) => g.objects[x]!.card === 'Bear')).toHaveLength(0);
  });

  it('Dash Hopes: 5 life counters it, and what it targets resolves', () => {
    let g = game([free('Dash Hopes')]);
    const insight = give(g, 'alice', 'Insight', 'hand');
    g = act(cast(g, 'alice', insight), { type: 'pass', player: 'alice' });
    const dash = give(g, 'bob', 'Dash Hopes', 'hand');
    const drawn = g.zones.hand.alice!.length;
    g = settle(cast(g, 'bob', dash, { targets: [[on(insight)]] }), offers({ alice: true }));
    expect(g.players.alice!.life).toBe(15);
    expect(g.zones.hand.alice).toHaveLength(drawn + 1);
    expect(zone(g, dash)).toBe('graveyard');
  });
});

describe('abilities other players may activate (CR 602.2)', () => {
  it('Detention Vortex: only opponents, and only as a sorcery', () => {
    let g = game(['Detention Vortex']);
    const bear = give(g, 'bob', 'Bear', 'battlefield');
    const vortex = give(g, 'alice', 'Detention Vortex', 'battlefield');
    attach(g, vortex, bear);
    for (const p of ['alice', 'bob'] as const) lands(g, p, 3);
    const offered = (s: GameState, p: PlayerId) => legalActions(s, p).some((a) => a.type === 'activate' && a.object === vortex);
    expect(offered(g, 'alice')).toBe(false);
    g = toStep(g, 'main1', 'bob');
    expect(offered(g, 'bob')).toBe(true);
    g = settle(use(g, 'bob', vortex, /Destroy this Aura/));
    expect(zone(g, vortex)).toBe('graveyard');
  });

  it('Well of Knowledge: each player in their own draw step', () => {
    let g = game(['Well of Knowledge']);
    const well = give(g, 'alice', 'Well of Knowledge', 'battlefield');
    lands(g, 'bob', 2);
    lands(g, 'alice', 2);
    g = toStep(g, 'draw', 'bob');
    const before = g.zones.hand.bob!.length;
    expect(() => use(g, 'alice', well, /Draw a card/)).toThrow();
    g = settle(use(g, 'bob', well, /Draw a card/), {}, (s) => !s.stack.length);
    expect(g.zones.hand.bob).toHaveLength(before + 1);
  });

  it('Soul Ransom: two cards of theirs for two of yours, and the creature back', () => {
    let g = game(['Soul Ransom']);
    const giant = give(g, 'bob', 'Giant', 'battlefield');
    const ransom = give(g, 'alice', 'Soul Ransom', 'battlefield');
    attach(g, ransom, giant);
    g = act(g, { type: 'pass', player: 'alice' });
    expect(g.objects[giant]!.controller).toBe('alice');
    const [mine, theirs] = [g.zones.hand.alice!.length, g.zones.hand.bob!.length];
    const cards = g.zones.hand.bob!.slice(0, 2);
    g = settle(use(g, 'bob', ransom, /sacrifices it/, { costs: { discard: cards } }));
    expect([g.zones.hand.alice!.length, g.zones.hand.bob!.length]).toEqual([mine + 2, theirs - 2]);
    expect([zone(g, ransom), g.objects[giant]!.controller]).toEqual(['graveyard', 'bob']);
  });
});
