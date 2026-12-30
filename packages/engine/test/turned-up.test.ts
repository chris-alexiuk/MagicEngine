import { describe, expect, it } from 'vitest';
import { legalActions, viewFor, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { on, settle, vanilla } from './cedh.js';
import { free, game, no, onTop, use, yes, zone } from './printed.js';
import { calm, field, life, mana, play, player, size, to, until } from './scenes.js';

/** Face-down permanents turned up or looked at by effects (CR 708), and attacks sent elsewhere (CR 508.7). */
const down = (g: GameState, name: string, who = 'alice', how = 'manifest') => {
  const id = field(g, name, who);
  g.objects[id]!.faceDown = how as never;
  return id;
};
const sees = (g: GameState, who: string, id: string) => viewFor(g, who as never).objects[id]?.card === g.objects[id]!.card;
const DRAWER = vanilla('Surprise', 'Creature — Elf', '{3}', 'When this creature is turned face up, you gain 2 life.', { power: '4', toughness: '4' });

describe('turned face up', () => {
  it("Break Open: an opponent's, with what triggers on that; an instant or sorcery card is shown and stays face down", () => {
    let g = game([free('Break Open'), DRAWER]);
    const [creature, sorcery] = [down(g, 'Surprise', 'bob'), down(g, 'Pain', 'bob')];
    const before = life(g, 'bob')[0]!;
    g = play(g, 'Break Open', { targets: [[on(creature)]] });
    expect([g.objects[creature]!.faceDown, size(g, creature), life(g, 'bob')[0]! - before]).toEqual([undefined, [4, 4], 2]);
    expect(sees(g, 'alice', sorcery)).toBe(false);
    g = play(g, 'Break Open', { targets: [[on(sorcery)]] });
    expect([g.objects[sorcery]!.faceDown, sees(g, 'alice', sorcery)]).toEqual(['manifest', true]);
  });

  it('Skirk Alarmist: turned up, and sacrificed at the next end step', () => {
    let g = game(['Skirk Alarmist']);
    const id = down(g, 'Giant');
    const alarmist = field(g, 'Skirk Alarmist');
    g = settle(use(g, 'alice', alarmist, /face up/, { targets: [[on(id)]] }), {});
    expect([g.objects[id]!.faceDown, size(g, id)]).toEqual([undefined, [5, 5]]);
    g = until(g, 'bob', 'main1');
    expect(zone(g, id)).toBe('graveyard');
  });

  it('Showstopping Surprise: its damage is for its power face up', () => {
    let g = game([free('Showstopping Surprise')]);
    const [giant, ogre] = [down(g, 'Giant'), field(g, 'Ogre', 'bob')];
    g = play(g, 'Showstopping Surprise', { targets: [[on(giant)]] });
    expect([zone(g, giant), zone(g, ogre), g.objects[giant]!.faceDown]).toEqual(['battlefield', 'graveyard', undefined]);
  });

  it('Hauntwoods Shrieker: everyone sees it; turned up only if it is a creature card', () => {
    let g = game(['Hauntwoods Shrieker'], { players: 3 });
    const [land, bear] = [down(g, 'Forest'), down(g, 'Bear')];
    const shrieker = field(g, 'Hauntwoods Shrieker');
    mana(g);
    g = settle(use(g, 'alice', shrieker, /Reveal target/, { targets: [[on(land)]] }), yes);
    expect([g.objects[land]!.faceDown, sees(g, 'carol', land)]).toEqual(['manifest', true]);
    g = settle(use(g, 'alice', shrieker, /Reveal target/, { targets: [[on(bear)]] }), no);
    expect([g.objects[bear]!.faceDown, sees(g, 'bob', bear)]).toEqual(['manifest', true]);
    g = settle(use(g, 'alice', shrieker, /Reveal target/, { targets: [[on(bear)]] }), yes);
    expect(g.objects[bear]!.faceDown).toBeUndefined();
  });

  it('Zimone: the first time a manifest, after that one turned up', () => {
    let g = game(['Zimone, Mystery Unraveler', free('Break Open')]);
    field(g, 'Zimone, Mystery Unraveler');
    onTop(g, 'alice', 'Giant', 'Forest');
    const replies = { ...yes, choose_objects: (p: unknown) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) } as never;
    const landfall = (x: GameState) => {
      const l = give(x, 'alice', 'Forest', 'hand');
      x.players.alice!.landsPlayedThisTurn = 0;
      return settle(act(x, { type: 'play_land', player: 'alice', object: l } as Action), replies);
    };
    g = landfall(g);
    const face = g.zones.battlefield.filter((id) => g.objects[id]!.faceDown);
    expect(face.length).toBe(1);
    g = landfall(g);
    expect(g.objects[face[0]!]!.faceDown).toBeUndefined();
  });

  it("Karlov Watchdog: not during its controller's turn; Unable to Scream: not at all while it is on it", () => {
    const g = game(['Karlov Watchdog', 'Unable to Scream', free('Break Open')]);
    const id = down(g, 'Giant');
    mana(g);
    const can = (x: GameState) => legalActions(x, 'alice').some((a) => a.type === 'turn_face_up' && a.object === id);
    expect(can(g)).toBe(true);
    const wail = structuredClone(g);
    const aura = field(wail, 'Unable to Scream', 'bob');
    wail.objects[aura]!.attachedTo = { id, zcc: wail.objects[id]!.zcc };
    expect(can(wail)).toBe(false);
    field(g, 'Karlov Watchdog', 'bob');
    expect(can(g)).toBe(true);
    const theirs = until(g, 'bob', 'main1');
    mana(theirs);
    expect(can(settle(theirs, {}, (x) => x.priority === 'alice'))).toBe(false);
  });
});

describe('looked at', () => {
  it('Keeper of the Lens: its controller sees those of others, as long as it is there; nobody else does', () => {
    const g = game(['Keeper of the Lens'], { players: 3 });
    const id = down(g, 'Giant', 'bob');
    expect(['alice', 'bob', 'carol'].map((p) => sees(g, p, id))).toEqual([false, true, false]);
    const keeper = field(g, 'Keeper of the Lens');
    expect(['alice', 'bob', 'carol'].map((p) => sees(g, p, id))).toEqual([true, true, false]);
    g.objects[keeper]!.zone = 'exile';
    g.zones.battlefield = g.zones.battlefield.filter((x) => x !== keeper);
    expect(sees(g, 'alice', id)).toBe(false);
  });

  it('Smoke Teller: that one, from then on; Lumbering Laundry: all of them, this turn', () => {
    let g = game(['Smoke Teller', 'Lumbering Laundry']);
    const [one, two] = [down(g, 'Giant', 'bob'), down(g, 'Ogre', 'bob')];
    mana(g);
    g = settle(use(g, 'alice', field(g, 'Smoke Teller'), /Look at/, { targets: [[on(one)]] }), {});
    expect([sees(g, 'alice', one), sees(g, 'alice', two)]).toEqual([true, false]);
    g = settle(use(g, 'alice', field(g, 'Lumbering Laundry'), /look at/i), {});
    expect(sees(g, 'alice', two)).toBe(true);
    g = until(g, 'bob', 'main1');
    expect([sees(g, 'alice', one), sees(g, 'alice', two)]).toEqual([true, false]);
  });
});

describe('attacks sent elsewhere', () => {
  const toCarol = (p: unknown) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options.find((o) => /carol/i.test(o))! });
  const ambush = (g: GameState, name: string, replies: object) => {
    const id = give(g, 'bob', name, 'hand');
    mana(g, 'bob');
    g = settle(g, {}, (x) => x.priority === 'bob' && x.step === 'declare_attackers');
    return settle(act(g, { type: 'cast', player: 'bob', object: id, autoTap: true } as Action), replies as never, (x) => !x.stack.length);
  };
  const attack = (g: GameState, attacks: [string, object][]) => {
    const s = settle(g, calm, (x) => x.pending?.kind === 'declare_attackers');
    return act(s, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: attacks.map(([attacker, target]) => ({ attacker, target })) } } as Action);
  };

  it('Portal Mage: another player is attacked, and blocks; what was tapped to attack stays so', () => {
    let g = game(['Portal Mage'], { players: 3 });
    const giant = field(g, 'Giant');
    const before = life(g, 'bob', 'carol');
    g = attack(g, [[giant, player('bob')]]);
    g = ambush(g, 'Portal Mage', { ...yes, ...to(on(giant)), choose_option: toCarol });
    expect(g.combat!.attackers[giant]!.target).toEqual({ kind: 'player', player: 'carol' });
    g = settle(g, calm, (x) => x.step === 'main2');
    expect(life(g, 'bob', 'carol').map((n, i) => before[i]! - n)).toEqual([0, 5]);
  });

  it('Windshaper Planetar: each of them, or not', () => {
    let g = game(['Windshaper Planetar'], { players: 3 });
    const [a, b] = [field(g, 'Giant'), field(g, 'Ogre')];
    g = attack(g, [[a, player('bob')], [b, player('bob')]]);
    let asked = 0;
    g = ambush(g, 'Windshaper Planetar', { may: () => ({ kind: 'may', yes: asked++ === 0 }), choose_option: toCarol });
    const at = [a, b].map((x) => (g.combat!.attackers[x]!.target as { player: string }).player).sort();
    expect([asked, at]).toEqual([2, ['bob', 'carol']]);
  });
});
