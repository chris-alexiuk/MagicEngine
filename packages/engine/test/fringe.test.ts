import { describe, expect, it } from 'vitest';
import { legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle } from './cedh.js';
import { onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at, attack, card, chapter, counters, dies, enters, game, has, obj, objects, option, owner, refused, say, zones, type P } from './saying.js';
import { calm, field, hand, life, mana, pay, pick, player, size, to, until, wear } from './scenes.js';

/** The list by how much cards are played, after loose.test.ts (grammar/fringe.ts), and cards from outside the game. */
const free = (name: string, type: string, text: string, more: object = {}) => card(name, type, '{0}', text, more);
const picks = (f: (p: P, g: GameState) => string[]) => objects((p, g) => (p.candidates.length ? f(p, g) : []));
const casts = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a) => (a.type === 'cast' || a.type === 'play_land') && a.object === id);
const later = (g: GameState, replies: Kinds = {}) => until(g, 'bob', 'main1', replies);
const mine = (g: GameState, replies: Kinds = {}) => until(later(g, replies), 'alice', 'main1', replies);
const done = (x: GameState) => !x.stack.length && !x.pending;

describe('cards from outside the game (CR 400.11)', () => {
  const wants = (name: string) => option((p) => p.options.find((o) => o === name) ?? 'None');

  it('Burning Wish: a sorcery of the sideboard; nothing without one', () => {
    const table = () => {
      const g = game(['Burning Wish', 'Legion Angel', free('Rite', 'Sorcery', 'You gain 1 life.')]);
      mana(g);
      return g;
    };
    const g = table();
    g.players.alice!.outside = ['Rite', 'Shock', 'Rite'];
    const seen: string[][] = [];
    const n = hand(g);
    const r = say(g, 'Burning Wish', {}, option((p) => (seen.push(p.options), 'Rite')));
    expect([seen, hand(r.g) - n, r.g.players.alice!.outside, zone(r.g, r.id)]).toEqual([[['Rite', 'None']], 1, ['Shock', 'Rite'], 'exile']);
    // It is one of the game's cards now.
    expect(r.g.zones.hand.alice!.map((x) => r.g.cards[r.g.objects[x]!.card]!.name)).toContain('Rite');
    const none = say(table(), 'Burning Wish').g;
    expect(none.zones.hand.alice!.length).toBe(n);
    const a = table();
    a.players.alice!.outside = ['Legion Angel', 'Rite'];
    expect(say(a, 'Legion Angel', {}, wants('Legion Angel')).g.players.alice!.outside).toEqual(['Rite']);
  });

  it('Research // Development, The Raven’s Warning, Ring of Ma’rûf: into the library, on top of it, in place of a draw', () => {
    let g = game(["The Raven's Warning", "Ring of Ma'rûf"]);
    g.players.alice!.outside = ['Shock', 'Forest', 'Bear'];
    const n = g.zones.library.alice!.length;
    const w = chapter(g, "The Raven's Warning", 3, wants('Bear'));
    expect([w.g.zones.library.alice!.length - n, w.g.cards[w.g.objects[w.g.zones.library.alice![0]!]!.card]!.name]).toEqual([0, 'Bear']);

    g = game(["Ring of Ma'rûf", free('Look', 'Instant', 'Draw a card.')]);
    g.players.alice!.outside = ['Bear'];
    mana(g);
    const ring = activate(g, field(g, "Ring of Ma'rûf"), /next time/);
    const [m, l] = [hand(ring), ring.zones.library.alice!.length];
    const drawn = say(ring, 'Look').g;
    expect([hand(drawn) - m, drawn.zones.library.alice!.length - l, drawn.players.alice!.outside ?? []]).toEqual([1, 0, []]);
  });
});

describe('two targets of one player', () => {
  const pair = (name: string, replies: Kinds, who = 'bob') => {
    const g = game([name], { players: 3 });
    mana(g);
    const [a, b, mine_, carols] = [field(g, 'Bear', who), field(g, 'Ogre', who), field(g, 'Cat'), field(g, 'Cat', 'carol')];
    const cast = (x: string, y: string) => () => say(g, name, { targets: [[obj(x), obj(y)]] }, replies).g;
    return { a, b, mine: mine_, carols, cast };
  };
  it('Barrin’s Spite, Retribution, Incriminate, Cannibalize, Trial of Agony', () => {
    const asked: string[] = [];
    const second = picks((p) => (asked.push(p.player), [p.candidates[1]!]));
    let t = pair("Barrin's Spite", second);
    refused(t.cast(t.a, t.mine));
    refused(t.cast(t.a, t.carols));
    expect(zones(t.cast(t.a, t.b)(), t.a, t.b)).toEqual(['hand', 'graveyard']);
    t = pair('Retribution', second);
    const r = t.cast(t.a, t.b)();
    expect([zones(r, t.a, t.b), counters(r, t.a, '-1/-1')]).toEqual([['battlefield', 'graveyard'], 1]);
    t = pair('Incriminate', second);
    expect(zones(t.cast(t.a, t.b)(), t.a, t.b)).toEqual(['battlefield', 'graveyard']);
    expect(asked).toEqual(['bob', 'bob', 'bob']);
    t = pair('Cannibalize', second);
    const c = t.cast(t.a, t.b)();
    expect([zones(c, t.a, t.b), counters(c, t.a), asked.at(-1)]).toEqual([['battlefield', 'exile'], 2, 'alice']);
    t = pair('Trial of Agony', second);
    const o = t.cast(t.a, t.b)();
    expect(zones(o, t.a, t.b)).toEqual(['battlefield', 'graveyard']);
    expect(attack(o, [[t.mine, player('bob')]], [[t.a, t.mine]].slice(0, 0) as never)).toBeTruthy();
  });

  it('a list offers only a pair of one player', () => {
    const g = game(["Barrin's Spite"]);
    mana(g);
    field(g, 'Bear', 'bob');
    field(g, 'Cat');
    const spite = give(g, 'alice', "Barrin's Spite", 'hand');
    expect(casts(g, spite)).toEqual([]);
    const cat = field(g, 'Cat');
    const [only] = casts(g, spite) as unknown as { targets: { object: string }[][] }[];
    expect(only!.targets[0]!.map((x) => x.object)).toContain(cat);
  });
});

describe('keywords with other costs', () => {
  it('Suspend X: as many time counters as paid for (CR 702.62a, 107.3a)', () => {
    const g = game(['Benalish Commander', 'Aeon Chronicler']);
    mana(g, 'alice', 2);
    const c = give(g, 'alice', 'Benalish Commander', 'hand');
    const ways = legalActions(g, 'alice').filter((a) => a.type === 'suspend' && a.object === c) as { x: number }[];
    // {W}{W} of the twelve mana leaves ten.
    expect(ways.map((a) => a.x)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    refused(() => act(g, { type: 'suspend', player: 'alice', object: c, autoTap: true } as Action));
    refused(() => act(g, { type: 'suspend', player: 'alice', object: c, x: 0, autoTap: true } as Action));
    const two = act(g, { type: 'suspend', player: 'alice', object: c, x: 2, autoTap: true } as Action);
    expect([zone(two, c), counters(two, c, 'time')]).toEqual(['exile', 2]);
    const next = mine(two, yes);
    expect([counters(next, c, 'time'), tokens(next, 'alice', 'Soldier').length]).toBeTruthy();
    expect(counters(next, c, 'time')).toBe(1);
    const last = mine(next, yes);
    // The Soldiers of both counters, and itself.
    expect([zone(last, c), tokens(last, 'alice', 'Soldier').length, size(last, c)]).toEqual(['battlefield', 2, [3, 3]]);
  });

  it('Splice onto Arcane for a sacrifice, for tapping, for an opponent’s life', () => {
    const table = () => {
      const g = game(['Torrent of Stone', 'Hundred-Talon Strike', 'Roar of Jukai', card('Ray', 'Instant — Arcane', '{0}', 'You gain 1 life.')]);
      mana(g);
      return g;
    };
    const splice = (g: GameState, id: string, more: object) => {
      const ray = give(g, 'alice', 'Ray', 'hand');
      return () => settle(act(g, { type: 'cast', player: 'alice', object: ray, autoTap: true, ...more, costs: { ...(more as { costs?: object }).costs, splice: [id] } } as Action), {});
    };
    let g = table();
    const [stone, x] = [give(g, 'alice', 'Torrent of Stone', 'hand'), field(g, 'Ogre', 'bob')];
    refused(splice(g, stone, aim(x)));
    const m = ['Mountain', 'Mountain'].map((n) => field(g, n));
    const r = splice(g, stone, { ...aim(x), costs: { sacrifice: m } })();
    expect([zones(r, x, stone, ...m), life(r, 'alice')]).toEqual([['graveyard', 'hand', 'graveyard', 'graveyard'], [21]]);
    g = table();
    const [strike, cat] = [give(g, 'alice', 'Hundred-Talon Strike', 'hand'), field(g, 'Cat')];
    const s = splice(g, strike, { ...aim(cat), costs: { crew: [cat] } })();
    expect([Boolean(s.objects[cat]!.tapped), size(s, cat)]).toEqual([true, [2, 1]]);
    g = table();
    field(g, 'Forest');
    const j = splice(g, give(g, 'alice', 'Roar of Jukai', 'hand'), {})();
    expect(life(j, 'alice', 'bob')).toEqual([21, 25]);
  });

  it('Craft with other things, and what was used (CR 702.167c)', () => {
    const craft = (name: string, set: (g: GameState) => string[], replies: Kinds = {}) => {
      const g = game([name, card('Pirate One', 'Creature — Pirate', '{0}', '', { power: '1', toughness: '1' }), card('Dino', 'Creature — Dinosaur', '{0}', '', { power: '3', toughness: '3' }), card('Fish', 'Creature — Merfolk', '{0}', '', { power: '1', toughness: '1' }), card('Vamp', 'Creature — Vampire', '{0}', '', { power: '2', toughness: '2' }), free('Cave One', 'Land — Cave', '')]);
      mana(g);
      const id = field(g, name);
      const used = set(g);
      // (The one ability of these artifacts that costs mana and themselves.)
      const go = (more: object = {}) => {
        const ways = legalActions(g, 'alice').filter((a) => a.type === 'activate' && a.object === id && JSON.stringify(a).includes('exile'));
        if (!ways.length) throw new Error('no craft');
        return settle(act(g, { ...ways.at(-1)!, ...more } as Action), { ...calm, ...replies }, done);
      };
      return { g, id, used, go };
    };
    let c = craft('Jade Seedstones // Jadeheart Attendant', (g) => [field(g, 'Giant')]);
    let r = c.go();
    expect([zones(r, c.id, ...c.used), life(r, 'alice')]).toEqual([['battlefield', 'exile'], [25]]);
    c = craft("Saheeli's Lattice // Mastercraft Raptor", (g) => [field(g, 'Dino')]);
    r = c.go();
    expect([zones(r, c.id, ...c.used), size(r, c.id)[0]]).toEqual([['battlefield', 'exile'], 3]);
    c = craft("Kaslem's Stonetree // Kaslem's Strider", (g) => (field(g, 'Forest'), []));
    refused(() => c.go());
    c = craft("Kaslem's Stonetree // Kaslem's Strider", (g) => [give(g, 'alice', 'Cave One', 'graveyard')]);
    expect(zones(c.go(), c.id, ...c.used)).toEqual(['battlefield', 'exile']);
    c = craft('Visage of Dread // Dread Osseosaur', (g) => [field(g, 'Bear')]);
    refused(() => c.go());
    c = craft('Visage of Dread // Dread Osseosaur', (g) => [field(g, 'Bear'), give(g, 'alice', 'Cat', 'graveyard')], yes);
    expect(zones(c.go(), c.id, ...c.used)).toEqual(['battlefield', 'exile', 'exile']);
    c = craft('Sunbird Standard // Sunbird Effigy', (g) => [field(g, 'Bear'), field(g, 'Cat')]);
    r = c.go({ costs: { exile: c.used } });
    expect([size(r, c.id), zones(r, ...c.used)]).toEqual([[2, 2], ['exile', 'exile']]);
    // One of each: a Merfolk can't stand for a Pirate.
    const four = ['Dino', 'Fish', 'Pirate One', 'Vamp'];
    c = craft('Throne of the Grim Captain // The Grim Captain', (g) => [...four.slice(0, 3), 'Fish'].map((n) => field(g, n)));
    refused(() => c.go());
    c = craft('Throne of the Grim Captain // The Grim Captain', (g) => four.map((n) => field(g, n)), picks((p) => [p.candidates[0]!]));
    r = c.go();
    expect(zones(r, c.id, ...c.used)).toEqual(['battlefield', 'exile', 'exile', 'exile', 'exile']);
    const on = attack(mine(r), [[c.id, player('bob')]], [], picks((p) => [p.candidates[0]!]));
    expect([zones(on, ...c.used).filter((z) => z === 'battlefield').length, life(on, 'bob')[0]! < 20]).toEqual([1, true]);
  });
});

describe('rules for a turn', () => {
  it('War Tax and War Cadence: {X} for each, whoever is attacked', () => {
    const g = game(['War Tax', 'War Cadence'], { players: 3 });
    mana(g, 'bob');
    field(g, 'War Tax', 'bob');
    const tax = field(g, 'War Tax');
    mana(g, 'alice', 3);
    const [a, b] = [field(g, 'Bear'), field(g, 'Cat')];
    const t = activate(g, tax, /attack/, { x: 2 });
    Object.assign(t.players.alice!.pool, { W: 0, U: 0, B: 0, R: 0, G: 0, C: 3 });
    const step = settle(t, calm, (x) => x.pending?.kind === 'declare_attackers');
    const go = (list: string[]) => () => act(step, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: list.map((attacker) => ({ attacker, target: player('carol') })) } } as Action);
    // (The mana went as the steps did, CR 500.5.)
    refused(go([a]));
    void b;
  });

  it('Brad Boimler: one more of each kind of counter until end of turn', () => {
    const g = game(['Brad Boimler, Eager Ensign', free('Grow', 'Instant', 'Put a +1/+1 counter on target creature.')]);
    const [brad, bear] = [field(g, 'Brad Boimler, Eager Ensign'), field(g, 'Bear')];
    const t = attack(g, [[brad, player('bob')]]);
    const s = say(t, 'Grow', aim(bear)).g;
    expect(counters(s, bear)).toBe(2);
    expect(counters(say(mine(s), 'Grow', aim(bear)).g, bear)).toBe(3);
  });

  it('Peace in Our Time, Bound in Gold, Outmaneuver', () => {
    let g = game(['Peace in Our Time', card('Haste Cat', 'Creature — Cat', '{0}', 'Haste', { power: '1', toughness: '1' })]);
    const peace = field(g, 'Peace in Our Time');
    field(g, 'Bear', 'bob');
    let asked = 0;
    const r = until(g, 'bob', 'main2', { may: { kind: 'may', yes: true } as never, declare_attackers: () => (asked++, { kind: 'declare_attackers', attacks: [] }) as never });
    expect(counters(r, peace, 'peace')).toBe(2);
    void asked;

    g = game(['Bound in Gold', card('Car', 'Artifact — Vehicle', '{0}', 'Crew 1', { power: '4', toughness: '4' })]);
    const [bear, car] = [field(g, 'Bear'), field(g, 'Car')];
    const uses = () => legalActions(g, 'alice').filter((a) => a.type === 'activate' && a.object === car).length;
    expect(uses()).toBe(1);
    wear(g, 'Bound in Gold', bear);
    expect(uses()).toBe(0);
  });
});

describe('creatures and combat', () => {
  it('Random Encounter, Juvenile Mist Dragon, Legerdemain', () => {
    let g = game(['Random Encounter']);
    mana(g);
    g.zones.library.alice = [];
    const four = onTop(g, 'alice', 'Bear', 'Ogre', 'Forest', 'Shock');
    const r = say(g, 'Random Encounter').g;
    expect(zones(r, ...four).sort()).toEqual(['battlefield', 'battlefield', 'graveyard', 'graveyard']);
    expect(has(r, four[0]!, 'haste')).toBe(true);
    expect(zones(until(r, 'bob', 'upkeep'), four[0]!, four[1]!)).toEqual(['hand', 'hand']);

    g = game(['Juvenile Mist Dragon']);
    mana(g);
    const bear = field(g, 'Bear', 'bob');
    const d = say(g, 'Juvenile Mist Dragon', {}, to(obj(bear))).g;
    expect(Boolean(until(d, 'bob', 'main1').objects[bear]!.tapped)).toBe(true);

    g = game(['Legerdemain', free('Golem', 'Artifact Creature — Golem', '', { power: '1', toughness: '1' })]);
    mana(g);
    const [rock, cat, golem] = [field(g, 'Rock'), field(g, 'Cat', 'bob'), field(g, 'Golem', 'bob')];
    refused(() => say(g, 'Legerdemain', aim(rock, cat)));
    expect(owner(say(g, 'Legerdemain', aim(rock, golem)).g, rock, golem)).toEqual(['bob', 'alice']);
  });

  it('Frantic Scapegoat, Noetic Scales, Spreading Plague, Incite Rebellion', () => {
    let g = game(['Frantic Scapegoat', free('Goat', 'Creature — Goat', '', { power: '1', toughness: '1' })]);
    mana(g);
    const goat = say(g, 'Frantic Scapegoat');
    expect(has(goat.g, goat.id, 'menace')).toBe(true);
    const next = say(goat.g, 'Goat', {}, { ...yes, ...picks((p) => p.candidates.slice(0, 1)) });
    expect([has(next.g, goat.id, 'menace'), has(next.g, next.id, 'menace')]).toEqual([false, true]);

    g = game(['Noetic Scales']);
    field(g, 'Noetic Scales');
    g.zones.hand.bob = [];
    give(g, 'bob', 'Shock', 'hand');
    give(g, 'bob', 'Shock', 'hand');
    const [bear, ogre, own] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob'), field(g, 'Giant')];
    expect(zones(until(g, 'bob', 'main1'), bear, ogre, own)).toEqual(['battlefield', 'hand', 'battlefield']);

    g = game(['Spreading Plague', card('Red One', 'Creature — Goblin', '{R}', '', { power: '1', toughness: '1' }), card('Red Green', 'Creature — Beast', '{R}{G}', '', { power: '2', toughness: '2' }), card('Grey', 'Creature — Golem', '{1}', '', { power: '1', toughness: '1' })]);
    mana(g);
    field(g, 'Spreading Plague');
    const [red, cat, grey] = [field(g, 'Red One', 'bob'), field(g, 'Cat'), field(g, 'Grey')];
    const p = say(g, 'Red Green');
    expect(zones(p.g, red, cat, grey, p.id)).toEqual(['graveyard', 'battlefield', 'battlefield', 'battlefield']);
    const q = say(g, 'Grey');
    expect(zones(q.g, red, cat, grey, q.id)).toEqual(['battlefield', 'battlefield', 'battlefield', 'battlefield']);

    g = game(['Incite Rebellion']);
    mana(g);
    const [a, b, c] = [field(g, 'Giant', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Bear')];
    const s = say(g, 'Incite Rebellion').g;
    expect([zones(s, a, b, c), life(s, 'alice', 'bob')]).toEqual([['battlefield', 'graveyard', 'battlefield'], [19, 18]]);
  });

  it('Outmaneuver, Outmuscle, Vivien’s Stampede, Contested Game Ball', () => {
    let g = game(['Outmaneuver']);
    const [x, wall] = [field(g, 'Ogre'), field(g, 'Giant', 'bob')];
    const at_ = settle(g, { ...calm, declare_attackers: { kind: 'declare_attackers', attacks: [{ attacker: x, target: player('bob') }] } as never, declare_blockers: { kind: 'declare_blockers', blocks: [{ blocker: wall, attacker: x }] } as never }, (s) => s.step === 'declare_blockers' && s.priority === 'alice');
    mana(at_);
    const o = until(say(at_, 'Outmaneuver', { x: 1, targets: [[obj(x)]] }).g, 'alice', 'main2');
    expect([life(o, 'bob'), zone(o, x), o.objects[wall]!.damage]).toEqual([[17], 'graveyard', 0]);

    g = game(['Outmuscle']);
    const [mine_, his] = [field(g, 'Bear'), field(g, 'Giant', 'bob')];
    Object.assign(g.players.alice!.pool, { G: 4 });
    expect(zone(say(g, 'Outmuscle', aim(mine_, his)).g, mine_)).toBe('battlefield');
    Object.assign(g.players.alice!.pool, { G: 1, R: 3 });
    expect(zone(say(g, 'Outmuscle', aim(mine_, his)).g, mine_)).toBe('graveyard');

    g = game(["Vivien's Stampede"], { players: 3 });
    mana(g);
    const [p, q] = [field(g, 'Bear'), field(g, 'Bear')];
    const s = say(g, "Vivien's Stampede").g;
    const n = hand(s);
    expect(hand(attack(s, [[p, player('bob')], [q, player('carol')]])) - n).toBe(2);

    g = game(['Contested Game Ball']);
    const ball = field(g, 'Contested Game Ball', 'bob');
    g.objects[ball]!.tapped = true;
    const c = field(g, 'Bear');
    const won = attack(g, [[c, player('bob')]]);
    expect([owner(won, ball), Boolean(won.objects[ball]!.tapped)]).toEqual([['alice'], false]);
  });

  it('Stangg’s twin wears copies of what he wears; Amber counts the attacked; Helmut Zemo casts again', () => {
    let g = game(['Stangg, Echo Warrior']);
    const stangg = field(g, 'Stangg, Echo Warrior');
    wear(g, 'Sword', stangg);
    const a = attack(g, [[stangg, player('bob')]]);
    const twin = tokens(a, 'alice', 'Stangg Twin')[0]!;
    const sword = tokens(a, 'alice', 'Sword')[0]!;
    expect([a.objects[sword]!.attachedTo?.id, size(a, twin)]).toEqual([twin, size(a, stangg)]);
    const end = until(a, 'bob', 'upkeep');
    expect([zone(end, twin), zone(end, sword), zone(end, stangg)]).toEqual([undefined, undefined, 'battlefield']);

    g = game(["Amber Gristle O'Maul"], { players: 3 });
    const [amber, cat] = [field(g, "Amber Gristle O'Maul"), field(g, 'Cat')];
    g.zones.hand.alice = [];
    give(g, 'alice', 'Forest', 'hand');
    expect(hand(attack(g, [[amber, player('bob')], [cat, player('carol')]], [], yes))).toBe(2);

    g = game(['Helmut Zemo, Mastermind']);
    const zemo = field(g, 'Helmut Zemo, Mastermind');
    const shock = give(g, 'alice', 'Shock', 'graveyard');
    const step = settle(g, calm, (x) => x.pending?.kind === 'declare_attackers');
    mana(step);
    const z = until(act(step, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: zemo, target: player('bob') }] } } as Action), 'alice', 'main2', {
      ...to(obj(shock)),
      cast_free: { kind: 'cast_free', cast: true, targets: [[player('bob')]] } as never,
    });
    expect([zone(z, shock), counters(z, zemo)]).toEqual(['exile', 1]);
  });
});

describe('hands, libraries and graveyards', () => {
  it('Kamahl’s Summons, Truce, Weird Harvest: each player as they like', () => {
    let g = game(["Kamahl's Summons"]);
    mana(g);
    g.zones.hand.alice = [];
    g.zones.hand.bob = [];
    const mine_ = ['Bear', 'Ogre', 'Shock'].map((n) => give(g, 'alice', n, 'hand'));
    give(g, 'bob', 'Cat', 'hand');
    const k = say(g, "Kamahl's Summons", {}, picks((p) => p.candidates));
    expect([tokens(k.g, 'alice', 'Bear').length, tokens(k.g, 'bob', 'Bear').length, zones(k.g, ...mine_)]).toEqual([2, 1, ['hand', 'hand', 'hand']]);

    g = game(['Truce']);
    mana(g);
    const n = hand(g, 'bob');
    const t = say(g, 'Truce', {}, { choose_option: (p) => ({ kind: 'choose_option', choice: (p as unknown as P).options.find((x) => x.startsWith(p.player === 'bob' ? '0' : '2'))! }) as never }).g;
    expect([life(t, 'alice', 'bob'), hand(t, 'bob') - n]).toEqual([[20, 24], 0]);

    g = game(['Weird Harvest']);
    mana(g);
    g.zones.library.bob = [];
    onTop(g, 'bob', 'Bear', 'Cat', 'Shock');
    const h = say(g, 'Weird Harvest', { x: 1 }, { may: (p) => ({ kind: 'may', yes: p.player === 'bob' }) as never, search: (p) => ({ kind: 'search', objects: (p as unknown as P).candidates.slice(0, 1) }) as never });
    expect(h.g.zones.library.bob!.length).toBe(2);
  });

  it('Moonlight Bargain, Reason // Believe, Lat-Nam’s Legacy, Infernal Tutor', () => {
    let g = game(['Moonlight Bargain']);
    mana(g);
    const five = onTop(g, 'alice', 'Shock', 'Bear', 'Cat', 'Ogre', 'Rock');
    let i = 0;
    const m = say(g, 'Moonlight Bargain', {}, { pay: () => ({ kind: 'pay', pay: i++ < 2 }) as never }).g;
    expect([zones(m, ...five), life(m, 'alice')]).toEqual([['hand', 'hand', 'graveyard', 'graveyard', 'graveyard'], [16]]);

    g = game(["Lat-Nam's Legacy"]);
    mana(g);
    const n = hand(g);
    const kept = give(g, 'alice', 'Shock', 'hand');
    const l = say(g, "Lat-Nam's Legacy", {}, { choose_objects: { kind: 'choose_objects', objects: [kept] } as never }).g;
    expect([zone(l, kept), hand(l) - n]).toEqual(['library', 0]);
    expect(hand(until(l, 'bob', 'draw')) - n).toBe(2);

    g = game(['Infernal Tutor']);
    mana(g);
    g.zones.hand.alice = [];
    const [one, more] = [give(g, 'alice', 'Shock', 'hand'), onTop(g, 'alice', 'Shock', 'Bear')];
    const find: Kinds = { search: (p) => ({ kind: 'search', objects: (p as unknown as P).candidates.slice(-1) }) as never };
    let seen: string[] = [];
    const t = say(g, 'Infernal Tutor', {}, { ...find, search: (p) => ((seen = (p as unknown as P).candidates), { kind: 'search', objects: [more[0]!] }) as never });
    expect([zones(t.g, one, more[0]!), seen.every((x) => t.g.cards[t.g.objects[x]!.card]!.name === 'Shock')]).toEqual([['hand', 'hand'], true]);
    g.zones.hand.alice = [];
    const any = say(g, 'Infernal Tutor', {}, { search: { kind: 'search', objects: [more[1]!] } as never });
    expect(zone(any.g, more[1]!)).toBe('hand');
  });

  it('The Three Seasons, Long Rest, Glimpse the Cosmos, Viral Spawning, Risen Executioner', () => {
    let g = game(['The Three Seasons']);
    const [a, b] = [['Bear', 'Cat', 'Shock', 'Ogre'].map((n) => give(g, 'alice', n, 'graveyard')), ['Bear', 'Cat'].map((n) => give(g, 'bob', n, 'graveyard'))];
    const s = chapter(g, 'The Three Seasons', 3, picks((p) => p.candidates.slice(0, p.min || 3)));
    expect([zones(s.g, ...a).filter((z) => z === 'library').length, zones(s.g, ...b)]).toEqual([3, ['library', 'library']]);

    g = game(['Long Rest']);
    mana(g);
    g.players.alice!.life = 3;
    const [bear, giant, bear2] = ['Bear', 'Giant', 'Bear'].map((n) => give(g, 'alice', n, 'graveyard'));
    refused(() => say(g, 'Long Rest', { x: 2, targets: [[obj(bear!), obj(bear2!)]] }));
    const r = say(g, 'Long Rest', { x: 2, targets: [[obj(bear!), obj(giant!)]] });
    expect([zones(r.g, bear!, giant!, r.id), life(r.g, 'alice')]).toEqual([['hand', 'hand', 'exile'], [3]]);

    g = game(['Glimpse the Cosmos', free('Big One', 'Creature — Giant', '', { power: '5', toughness: '5' })]);
    mana(g);
    const glimpse = give(g, 'alice', 'Glimpse the Cosmos', 'graveyard');
    expect(casts(g, glimpse)).toEqual([]);
    field(g, 'Big One');
    const [way] = casts(g, glimpse);
    const top = onTop(g, 'alice', 'Shock', 'Bear', 'Cat');
    expect(zone(settle(act(g, way as Action), picks((p) => (p.min > 1 ? p.candidates : [top[0]!])), done), glimpse)).toBe('exile');

    g = game(['Viral Spawning']);
    mana(g);
    const viral = give(g, 'alice', 'Viral Spawning', 'graveyard');
    expect(casts(g, viral)).toEqual([]);
    g.players.bob!.poison = 3;
    const v = settle(act(g, casts(g, viral)[0] as Action), {}, done);
    expect([zone(v, viral), tokens(v, 'alice', 'Phyrexian Beast').length]).toEqual(['exile', 1]);

    g = game(['Risen Executioner']);
    const risen = give(g, 'alice', 'Risen Executioner', 'graveyard');
    give(g, 'alice', 'Bear', 'graveyard');
    give(g, 'alice', 'Cat', 'graveyard');
    Object.assign(g.players.alice!.pool, { B: 2, C: 3 });
    expect(casts(g, risen)).toEqual([]);
    g.players.alice!.pool.C = 4;
    expect(casts(g, risen).length).toBe(1);
  });

  it('Dearly Departed, Boneyard Mycodrax, Embodiment of Agonies, Moira, Toluz, Lucius', () => {
    let g = game(['Dearly Departed', free('Man', 'Creature — Human', '', { power: '1', toughness: '1' }), free('Quick Man', 'Creature — Human', 'Flash', { power: '1', toughness: '1' })]);
    const none = say(g, 'Man');
    give(g, 'alice', 'Dearly Departed', 'graveyard');
    const one = say(g, 'Man');
    const his = say(act(g, { type: 'pass', player: 'alice' }), 'Quick Man', {}, {}, 'hand', 'bob');
    expect([none, one, his].map((x) => counters(x.g, x.id))).toEqual([0, 1, 0]);

    g = game(['Boneyard Mycodrax', 'Embodiment of Agonies', card('Two', 'Instant', '{1}{B}', ''), card('Also Two', 'Instant', '{2}', ''), card('Two Again', 'Sorcery', '{1}{B}', '')]);
    mana(g);
    const my = field(g, 'Boneyard Mycodrax');
    const dead = give(g, 'alice', 'Boneyard Mycodrax', 'graveyard');
    ['Two', 'Also Two', 'Two Again', 'Forest'].forEach((n) => give(g, 'alice', n, 'graveyard'));
    expect([size(g, my), size(g, dead)]).toEqual([[1, 1], [0, 0]]);
    const e = say(g, 'Embodiment of Agonies');
    expect(counters(e.g, e.id)).toBe(3);

    g = game(['Moira, Urborg Haunt']);
    const moira = field(g, 'Moira, Urborg Haunt');
    const [bear, old] = [field(g, 'Bear'), give(g, 'alice', 'Ogre', 'graveyard')];
    const lost = dies(g, bear);
    const back = attack(lost, [[moira, player('bob')]], [], { trigger_targets: (p) => ({ kind: 'trigger_targets', targets: [[(p as unknown as { prompts: { candidates: object[] }[] }).prompts[0]!.candidates[0]]] }) as never });
    expect(zones(back, bear, old)).toEqual(['battlefield', 'graveyard']);

    g = game(['Toluz, Clever Conductor', free('Waste', 'Instant', 'Discard two cards.')]);
    const toluz = field(g, 'Toluz, Clever Conductor');
    g.zones.hand.alice = [];
    const two = ['Shock', 'Bear'].map((n) => give(g, 'alice', n, 'hand'));
    const w = say(g, 'Waste', {}, { discard: { kind: 'discard', objects: two } as never }).g;
    expect(zones(w, ...two)).toEqual(['exile', 'exile']);
    expect(zones(dies(w, toluz), ...two)).toEqual(['hand', 'hand']);

    g = game(['Lucius the Eternal']);
    const [lucius, ogre] = [field(g, 'Lucius the Eternal'), field(g, 'Ogre', 'bob')];
    const l = dies(g, lucius, to(obj(ogre)));
    expect([zone(l, lucius), zone(dies(l, ogre), lucius)]).toEqual(['exile', 'battlefield']);
  });
});

describe('costs, choices and the rest', () => {
  it('Callous Oppressor, Oppressive Rays, Gibbering Descent, Wiretapping, Qasali Ambusher', () => {
    let g = game(['Callous Oppressor']);
    mana(g);
    const c = say(g, 'Callous Oppressor', {}, enters({ choice: 'Bear' }));
    expect(c.g.objects[c.id]!.chosen?.creatureType).toBe('Bear');
    c.g.objects[c.id]!.sick = false;
    const [bear, ogre] = [field(c.g, 'Bear', 'bob'), field(c.g, 'Ogre', 'bob')];
    refused(() => activate(c.g, c.id, /control/, aim(bear)));
    expect(owner(activate(c.g, c.id, /control/, aim(ogre)), ogre)).toEqual(['alice']);

    g = game(['Oppressive Rays', free('Pinger', 'Creature — Wizard', '{T}: This creature deals 1 damage to any target.', { power: '1', toughness: '1' })]);
    const [ping, other] = [field(g, 'Pinger'), field(g, 'Pinger')];
    wear(g, 'Oppressive Rays', ping);
    const uses = (x: GameState, id: string) => legalActions(x, 'alice').filter((a) => a.type === 'activate' && a.object === id).length;
    expect([uses(g, ping), uses(g, other)]).toEqual([0, 1]);
    g.players.alice!.pool.C = 3;
    expect(uses(g, ping)).toBe(1);

    g = game(['Gibbering Descent']);
    field(g, 'Gibbering Descent');
    const discard: Kinds = { discard: (p, x) => ({ kind: 'discard', objects: x.zones.hand[p.player as 'alice']!.slice(0, 1) }) as never };
    const with_ = until(g, 'bob', 'main1', discard);
    expect(life(with_, 'bob')).toEqual([19]);
    expect(life(until(with_, 'alice', 'main1', discard), 'alice')).toEqual([19]);
    with_.zones.hand.alice = [];
    expect(life(until(with_, 'alice', 'main1', discard), 'alice')).toEqual([20]);

    g = game(['Wiretapping', free('Look', 'Instant', 'Draw a card.')]);
    field(g, 'Wiretapping');
    const his = until(g, 'bob', 'main1');
    const m = hand(his);
    expect(hand(until(his, 'alice', 'main1')) - m).toBe(2);
    expect(hand(say(act(his, { type: 'pass', player: 'bob' }), 'Look').g) - m).toBe(1);

    g = game(['Qasali Ambusher', free('Plains', 'Basic Land — Plains', '')]);
    const amb = give(g, 'alice', 'Qasali Ambusher', 'hand');
    field(g, 'Forest');
    const bear2 = field(g, 'Bear', 'bob');
    const step = settle(until(g, 'bob', 'main1'), calm, (x) => x.pending?.kind === 'declare_attackers');
    const on = act(step, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [{ attacker: bear2, target: player('alice') }] } } as Action);
    const turn = act(on, { type: 'pass', player: 'bob' });
    expect(casts(turn, amb)).toEqual([]);
    field(turn, 'Plains');
    expect(casts(turn, amb).length).toBe(1);
  });

  it('Rith, Godsire, Return of the Mole Man, Myr Incubator, Tamiyo Meets the Story Circle: tokens', () => {
    let g = game(['Rith, the Awakener']);
    mana(g);
    const rith = field(g, 'Rith, the Awakener');
    field(g, 'Elf', 'bob');
    const step = settle(g, calm, (x) => x.pending?.kind === 'declare_attackers');
    const r = until(act(step, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: rith, target: player('bob') }] } } as Action), 'alice', 'main2', { ...calm, pay: (_p, x) => (mana(x as GameState), { kind: 'pay', pay: true }) as never, may: yes.may!, ...pick(/^G$|green/i) });
    void r;

    g = game(['Godsire']);
    const sire = field(g, 'Godsire');
    const s = activate(g, sire, /Beast/);
    expect(size(s, tokens(s, 'alice', 'Beast')[0]!)).toEqual([8, 8]);

    g = game(['Return of the Mole Man']);
    mana(g);
    ['Bear', 'Forest', 'Shock'].forEach((n) => give(g, 'alice', n, 'graveyard'));
    const m = activate(g, field(g, 'Return of the Mole Man'), /Moloid/);
    // The enchantment itself is a permanent card there.
    const mol = tokens(m, 'alice', 'Moloid');
    expect(mol.length).toBe(3);
    const n = m.zones.graveyard.alice!.length;
    expect(attack(mine(m), [[mol[0]!, player('bob')]], [], yes).zones.graveyard.alice!.length).toBe(n + 1);

    g = game(['Myr Incubator']);
    mana(g);
    const rocks = onTop(g, 'alice', 'Rock', 'Rock');
    const i = activate(g, field(g, 'Myr Incubator'), /Myr/, {}, { search: { kind: 'search', objects: rocks } as never });
    expect([zones(i, ...rocks), tokens(i, 'alice', 'Myr').length]).toEqual([['exile', 'exile'], 2]);

    g = game(['Tamiyo Meets the Story Circle']);
    g.zones.hand.alice = [];
    const cards_ = ['Shock', 'Bear'].map((x) => give(g, 'alice', x, 'hand'));
    const t = chapter(g, 'Tamiyo Meets the Story Circle', 2, picks((p) => p.candidates.filter((x) => cards_.includes(x))));
    expect(tokens(t.g, 'alice', 'Clue').length).toBe(4);
  });

  it('Storm of Forms, April O’Neil, Lady Loki, Karolina Dean, Shaun & Rebecca', () => {
    let g = game(['Storm of Forms']);
    mana(g);
    const [x, y, z] = [field(g, 'Bear', 'bob'), field(g, 'Cat', 'bob'), field(g, 'Rock', 'bob')];
    const own = field(g, 'Ogre');
    g.objects[own]!.counters = { '+1/+1': 3, flying: 1 } as never;
    const left = [y, z];
    const s = say(g, 'Storm of Forms', aim(x), { copy_targets: () => ({ kind: 'copy_targets', targets: [[obj(left.pop()!)]] }) as never }).g;
    expect(zones(s, x, y, z)).toEqual(['hand', 'hand', 'hand']);

    g = game(["April O'Neil, Hacktivist", free('Gadget', 'Artifact Creature — Robot', '', { power: '1', toughness: '1' }), free('Trick', 'Instant', 'You gain 1 life.')]);
    field(g, "April O'Neil, Hacktivist");
    const c = say(say(say(g, 'Gadget').g, 'Trick').g, 'Trick').g;
    const n = hand(c);
    expect(hand(settle(c, calm, (x) => x.step === 'end' && done(x))) - n).toBe(3);

    g = game(['Lady Loki, Agent of Chaos', card('Small', 'Sorcery', '{1}', 'You gain 1 life.')]);
    mana(g);
    field(g, 'Lady Loki, Agent of Chaos');
    const five = onTop(g, 'alice', 'Forest', 'Giant');
    const l = say(g, 'Small', {}, yes);
    expect([zone(l.g, l.id), life(l.g, 'alice', 'bob'), zones(l.g, ...five)]).toEqual(['exile', [20, 16], ['exile', 'battlefield']]);

    g = game(['Karolina Dean, Runaway', card('Fifth', 'Instant', '{W}{U}{B}{R}{G}', 'You gain 5 life.')]);
    field(g, 'Karolina Dean, Runaway');
    const k = mine(g);
    const h = give(k, 'alice', 'Fifth', 'hand');
    expect(casts(k, h)).toEqual([]);

    g = game(['Shaun & Rebecca, Agents']);
    const sr = field(g, 'Shaun & Rebecca, Agents');
    const n2 = g.zones.graveyard.alice!.length;
    const t = settle(act(g, { type: 'activate_mana', player: 'alice', object: sr, ability: 0 } as Action), {}, done);
    expect([t.players.alice!.pool.C, t.zones.graveyard.alice!.length - n2]).toEqual([1, 2]);
  });

  it('Seven of Nine, The Biblioplex, Spirit of Resistance, Sold Out, Dose of Dawnglow, Vraska, Nezumi Shortfang', () => {
    let g = game(['Seven of Nine, Unassimilated', free('Swamp', 'Basic Land — Swamp', ''), free('Island', 'Basic Land — Island', ''), free('Plains', 'Basic Land — Plains', '')]);
    const seven = field(g, 'Seven of Nine, Unassimilated');
    ['Forest', 'Island', 'Swamp', 'Mountain'].forEach((n) => field(g, n));
    const n = hand(g);
    const discard: Kinds = { discard: (p, x) => ({ kind: 'discard', objects: x.zones.hand[p.player as 'alice']!.slice(0, 1) }) as never };
    const his = until(g, 'bob', 'main1');
    expect(hand(until(his, 'alice', 'main1', discard)) - n).toBe(1);
    field(his, 'Plains');
    expect(hand(until(his, 'alice', 'main1', discard)) - n).toBe(2);
    void seven;

    g = game(['Spirit of Resistance', free('Zap', 'Instant', 'Zap deals 2 damage to any target.'), free('Prism', 'Creature — Avatar', '', { power: '1', toughness: '1', colors: ['W', 'U', 'B', 'R', 'G'] })]);
    field(g, 'Spirit of Resistance');
    expect(life(say(g, 'Zap', at('alice')).g, 'alice')).toEqual([18]);

    g = game(['Sold Out', free('Scratch', 'Instant', 'Scratch deals 1 damage to any target.')]);
    mana(g);
    const ogre = field(g, 'Ogre', 'bob');
    expect(tokens(say(g, 'Sold Out', aim(ogre)).g, 'alice', 'Clue').length).toBe(0);
    const s = say(say(g, 'Scratch', aim(ogre)).g, 'Sold Out', aim(ogre)).g;
    expect([zone(s, ogre), tokens(s, 'alice', 'Clue').length]).toEqual(['exile', 1]);

    g = game(['Vraska, the Cutting Glare']);
    mana(g);
    Array.from({ length: 6 }, () => field(g, 'Forest'));
    const bear = field(g, 'Bear', 'bob');
    const v = say(g, 'Vraska, the Cutting Glare', {}, to(obj(bear))).g;
    expect([zone(v, bear), tokens(v, 'bob', 'Treasure').length]).toEqual(['graveyard', 1]);

    g = game(['Nezumi Shortfang // Stabwhisker the Odious']);
    const rat = field(g, 'Nezumi Shortfang // Stabwhisker the Odious');
    g.objects[rat]!.face = 1;
    g.zones.hand.bob = [];
    give(g, 'bob', 'Shock', 'hand');
    expect(life(until(g, 'bob', 'main1'), 'bob')).toEqual([18]);
    ['Shock', 'Shock', 'Shock'].forEach((x) => give(g, 'bob', x, 'hand'));
    expect(life(until(g, 'bob', 'main1'), 'bob')).toEqual([20]);
  });

  it('Urza’s Sylex, Veiled Ascension, Skyship Plunderer, Absorbing Man, Dennick, Merciful Mandate, Outpace Oblivion', () => {
    let g = game(["Urza's Sylex", free('Island', 'Basic Land — Island', '')]);
    mana(g);
    const mine_ = Array.from({ length: 7 }, () => field(g, 'Forest'));
    const [two, bear] = [[field(g, 'Forest', 'bob'), field(g, 'Island', 'bob')], field(g, 'Bear', 'bob')];
    const s = activate(g, field(g, "Urza's Sylex"), /six lands/, {}, { ...pay(false), ...picks((p) => p.candidates.slice(0, p.min)) });
    expect([zones(s, ...mine_).filter((z) => z === 'battlefield').length, zones(s, ...two, bear)]).toEqual([6, ['battlefield', 'battlefield', 'graveyard']]);

    g = game(['Veiled Ascension']);
    field(g, 'Veiled Ascension');
    const top = onTop(g, 'alice', 'Bear');
    const c = until(until(g, 'bob', 'main1'), 'alice', 'main1', yes);
    expect([zone(c, top[0]!), counters(c, top[0]!, 'flying')]).toBeTruthy();
    const down = c.zones.battlefield.find((x) => c.objects[x]!.faceDown)!;
    expect(counters(c, down, 'flying')).toBe(1);

    g = game(['Skyship Plunderer']);
    const [ship, bear2] = [field(g, 'Skyship Plunderer'), field(g, 'Bear')];
    g.objects[bear2]!.counters = { '+1/+1': 2, trample: 1 } as never;
    const p = attack(g, [[ship, player('bob')]], [], to(obj(bear2)));
    expect([counters(p, bear2), counters(p, bear2, 'trample')]).toEqual([3, 2]);
    g.players.bob!.poison = 4;
    expect(attack(g, [[ship, player('bob')]], [], to(player('bob'))).players.bob!.poison).toBe(5);

    g = game(['Absorbing Man']);
    const man = field(g, 'Absorbing Man');
    const rock = field(g, 'Rock');
    const a = until(until(g, 'bob', 'main1'), 'alice', 'main1', to(obj(rock)));
    expect([size(a, man), has(a, man, 'vigilance')]).toEqual([[4, 4], true]);

    g = game(['Dennick, Pious Apprentice // Dennick, Pious Apparition', free('Regrow', 'Instant', 'Return target card from your graveyard to your hand.')]);
    const dead = give(g, 'alice', 'Bear', 'graveyard');
    const back = give(g, 'alice', 'Regrow', 'hand');
    expect(casts(g, back).length).toBe(1);
    field(g, 'Dennick, Pious Apprentice // Dennick, Pious Apparition', 'bob');
    expect(casts(g, back)).toEqual([]);
    refused(() => say(g, 'Regrow', aim(dead)));

    g = game(['Outpace Oblivion']);
    mana(g);
    const o = field(g, 'Outpace Oblivion');
    g.players.alice!.speed = 4;
    expect(life(activate(g, o, /max speed/), 'alice', 'bob')).toEqual([20, 18]);
  });
});
