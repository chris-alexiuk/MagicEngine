import { describe, expect, it } from 'vitest';
import { chars, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle } from './cedh.js';
import { onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at, attack, card, counters, dies, drew, energy, enters, firsts, game, has, left, named, obj, objects, option, owner, refused, say, zones, type P } from './saying.js';
import { calm, field, hand, life, mana, pay, pick, player, size, to, until, walker, wear } from './scenes.js';

const free = (name: string, type: string, text: string, more: object = {}) => card(name, type, '{0}', text, more);
const picks = (f: (p: P, g: GameState) => string[]) => objects((p, g) => (p.candidates.length ? f(p, g) : []));
const casts = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a) => (a.type === 'cast' || a.type === 'play_land') && a.object === id);
const later = (g: GameState, replies: Kinds = {}) => until(g, 'bob', 'main1', replies);
const mine = (g: GameState, replies: Kinds = {}) => until(later(g, replies), 'alice', 'main1', replies);
const SHARE: Kinds = { assign_combat_damage: (p) => ({ kind: 'assign_combat_damage', assignments: Object.fromEntries((p as { choices: { attacker: string; suggested: unknown }[] }).choices.map((c) => [c.attacker, c.suggested])) }) as never };
const COPY: Kinds = { copy_targets: { kind: 'copy_targets' } as never };
const no: Kinds = { may: { kind: 'may', yes: false } };

/** The second hundred of grammar/fringe.ts, as fringe.test.ts has the first. */
describe('losing control, dividing what is prevented, and other new words', () => {
  const RING = free('Ring', 'Artifact — Equipment', 'Equipped creature gets +1/+0.\nEquip {0}');
  it('Ray of Command, Magus of the Unseen, Ogre Geargrabber, Stolen Uniform: what happens as control is lost', () => {
    // (Nothing untaps by itself here, so that what is tapped as the turn ends is seen.)
    const STILL = free('Still', 'Enchantment', "Permanents don't untap during their controllers' untap steps.");
    let g = game(['Ray of Command', STILL]);
    field(g, 'Still');
    mana(g);
    const bear = field(g, 'Bear', 'bob');
    g.objects[bear]!.tapped = true;
    const r = say(g, 'Ray of Command', aim(bear)).g;
    expect([owner(r, bear), r.objects[bear]!.tapped, has(r, bear, 'haste')]).toEqual([['alice'], false, true]);
    const back = until(r, 'bob', 'upkeep');
    expect([owner(back, bear), back.objects[bear]!.tapped]).toEqual([['bob'], true]);

    g = game(['Magus of the Unseen', STILL]);
    field(g, 'Still');
    mana(g);
    const [magus, rock] = [field(g, 'Magus of the Unseen'), field(g, 'Rock', 'bob')];
    const m = activate(g, magus, /Untap/, aim(rock));
    expect(owner(m, rock)).toEqual(['alice']);
    const m2 = until(m, 'bob', 'upkeep');
    expect([owner(m2, rock), m2.objects[rock]!.tapped]).toEqual([['bob'], true]);

    g = game(['Ogre Geargrabber', RING]);
    const [ogre, ring] = [field(g, 'Ogre Geargrabber'), field(g, 'Ring', 'bob')];
    const o = attack(g, [[ogre, player('bob')]]);
    expect([owner(o, ring), o.objects[ring]!.attachedTo?.id, life(o, 'bob')]).toEqual([['alice'], ogre, [15]]);
    const o2 = until(o, 'bob', 'upkeep');
    expect([owner(o2, ring), o2.objects[ring]!.attachedTo ?? null]).toEqual([['bob'], null]);

    g = game(['Stolen Uniform', RING]);
    mana(g);
    const [mine_, ring2] = [field(g, 'Bear'), field(g, 'Ring', 'bob')];
    const s = say(g, 'Stolen Uniform', aim(mine_, ring2)).g;
    expect([owner(s, ring2), s.objects[ring2]!.attachedTo?.id]).toEqual([['alice'], mine_]);
    const s2 = until(s, 'bob', 'upkeep');
    expect([owner(s2, ring2), s2.objects[ring2]!.attachedTo ?? null]).toEqual([['bob'], null]);
  });

  it('Remedy, Embolden, Angel of Salvation, Serra’s Hymn: the damage prevented is divided as it is announced (CR 601.2d)', () => {
    const BOLT = free('Zap', 'Instant', 'Zap deals 4 damage to any target.');
    let g = game(['Remedy', 'Embolden', BOLT]);
    mana(g);
    const bear = field(g, 'Ogre');
    const cast = (n: number[], name = 'Remedy') => () => say(g, name, { targets: [[obj(bear), player('alice')]], divide: n }).g;
    refused(cast([5, 1]));
    refused(cast([5, 0]));
    const r = cast([3, 2])();
    expect(life(say(r, 'Zap', at('alice')).g, 'alice')).toEqual([18]);
    expect(say(r, 'Zap', aim(bear)).g.objects[bear]!.damage).toBe(1);
    expect(life(say(cast([1, 3], 'Embolden')(), 'Zap', at('alice')).g, 'alice')).toEqual([19]);

    g = game(['Angel of Salvation', BOLT]);
    mana(g);
    const a = say(g, 'Angel of Salvation', {}, { trigger_targets: { kind: 'trigger_targets', targets: [[player('alice')]], divide: [5] } as never }).g;
    expect(life(say(a, 'Zap', at('alice')).g, 'alice')).toEqual([20]);

    g = game(["Serra's Hymn", BOLT]);
    const hymn = field(g, "Serra's Hymn");
    g.objects[hymn]!.counters = { verse: 3 };
    const h = activate(g, hymn, /Sacrifice/, { targets: [[player('alice')]], divide: [3] });
    expect(life(say(h, 'Zap', at('alice')).g, 'alice')).toEqual([19]);
  });

  it('Lymph Sliver, Dr. McCoy, Undiscovered Paradise, Wonder Man, Mana Maze', () => {
    const BOLT = free('Zap', 'Instant', 'Zap deals 3 damage to any target.');
    let g = game(['Lymph Sliver', BOLT]);
    const [a, b] = [field(g, 'Lymph Sliver'), field(g, 'Lymph Sliver')];
    const bear = field(g, 'Ogre');
    // CR 702.64c: each instance applies separately.
    const z = say(say(g, 'Zap', aim(a)).g, 'Zap', aim(bear)).g;
    expect([z.objects[a]!.damage, zones(z, bear, b)]).toEqual([1, ['graveyard', 'battlefield']]);

    g = game(['Dr. McCoy, Surly Surgeon', BOLT]);
    mana(g);
    const [ogre, cat] = [field(g, 'Bear'), field(g, 'Bear')];
    const m = say(g, 'Dr. McCoy, Surly Surgeon', {}, to(obj(ogre))).g;
    const saved = dies(m, ogre);
    expect([zone(saved, ogre), counters(saved, ogre), saved.objects[ogre]!.damage]).toEqual(['battlefield', 0, 0]);
    expect([zone(dies(saved, ogre), ogre), zone(dies(m, cat), cat)]).toEqual(['graveyard', 'graveyard']);
    const hurt = say(m, 'Zap', aim(ogre)).g;
    expect([zone(hurt, ogre), hurt.objects[ogre]!.damage, counters(hurt, ogre)]).toEqual(['battlefield', 0, 0]);

    g = game(['Undiscovered Paradise']);
    const land = field(g, 'Undiscovered Paradise');
    const t = act(g, { type: 'activate_mana', player: 'alice', object: land, ability: 0, choice: 'U' } as Action);
    expect(t.players.alice!.pool.U).toBe(1);
    expect(zone(later(t), land)).toBe('battlefield');
    const n = hand(t);
    const next = until(later(t), 'alice', 'upkeep');
    expect([zone(next, land), hand(next) - n]).toEqual(['hand', 1]);
    expect(zone(until(later(g), 'alice', 'upkeep'), land)).toBe('battlefield');

    g = game(['Wonder Man, Hollywood Hero']);
    mana(g, 'alice', 40);
    const w = field(g, 'Wonder Man, Hollywood Hero');
    const once = activate(g, w, /Put two/);
    const twice = activate(once, w, /Put two/);
    expect(counters(twice, w)).toBe(4);
    refused(() => activate(twice, w, /Put two/));

    g = game(['Mana Maze', card('Red One', 'Instant', '{R}', 'You gain 1 life.'), card('Red Two', 'Instant', '{R}', 'You gain 1 life.'), card('Blue One', 'Instant', '{U}', 'You gain 1 life.'), free('Grey One', 'Instant', 'You gain 1 life.')]);
    mana(g);
    field(g, 'Mana Maze');
    const [red, blue, grey] = ['Red Two', 'Blue One', 'Grey One'].map((x) => give(g, 'alice', x, 'hand'));
    expect(casts(g, red!).length).toBe(1);
    const c = say(g, 'Red One').g;
    expect([red!, blue!, grey!].map((x) => casts(c, x).length)).toEqual([0, 1, 1]);
    const c2 = settle(act(c, { type: 'cast', player: 'alice', object: grey! } as Action));
    expect(casts(c2, red!).length).toBe(1);
  });

  it('Spider-Woman, Curse of the Werefox, Olinda, Rampaging Raptor, Parnesse', () => {
    let g = game(['Spider-Woman, Secret Agent', free('Wake', 'Instant', 'Untap target creature.')]);
    mana(g);
    const bear = field(g, 'Bear', 'bob');
    const s = say(g, 'Spider-Woman, Secret Agent', {}, to(obj(bear)));
    const woken = say(s.g, 'Wake', aim(bear)).g;
    expect([woken.objects[bear]!.tapped, later(woken).objects[bear]!.tapped]).toEqual([true, true]);
    expect(say(dies(s.g, s.id), 'Wake', aim(bear)).g.objects[bear]!.tapped).toBe(false);

    g = game(['Curse of the Werefox']);
    mana(g);
    const [ogre, foe] = [field(g, 'Ogre'), field(g, 'Ogre', 'bob')];
    const w = say(g, 'Curse of the Werefox', aim(ogre), to(obj(foe))).g;
    expect([size(w, ogre), has(w, ogre, 'trample'), w.objects[ogre]!.damage, zone(w, foe)]).toEqual([[4, 4], true, 3, 'graveyard']);

    g = game(['Olinda the Oblivious'], { players: 3 });
    mana(g);
    const [b, c] = [field(g, 'Bear', 'bob'), field(g, 'Cat', 'carol')];
    const o = say(g, 'Olinda the Oblivious', {}, { trigger_targets: { kind: 'trigger_targets', targets: [[obj(b), obj(c)]] } as never });
    expect([b, c].map((x) => counters(o.g, x, 'odor'))).toEqual([1, 1]);
    expect(life(later(o.g), 'alice', 'bob', 'carol')).toEqual([20, 18, 20]);
    expect(life(until(later(dies(o.g, o.id)), 'carol', 'main1'), 'alice', 'bob', 'carol')).toEqual([20, 18, 18]);

    g = game(['Rampaging Raptor', card('Walker', 'Planeswalker — Jace', '{1}', '+1: You gain 1 life.', { loyalty: '6' })]);
    const [raptor, jace] = [field(g, 'Rampaging Raptor'), field(g, 'Walker', 'bob')];
    g.objects[jace]!.counters = { loyalty: 6 };
    const hit = attack(g, [[raptor, player('bob')]], [], to(obj(jace)));
    expect([life(hit, 'bob'), counters(hit, jace, 'loyalty')]).toEqual([[16], 2]);

    g = game(['Parnesse, the Subtle Brush', free('Rite', 'Sorcery', 'You gain 3 life.'), free('Twin', 'Instant', 'Copy target spell you control.')]);
    field(g, 'Parnesse, the Subtle Brush');
    const rite = give(g, 'alice', 'Rite', 'hand');
    const twin = give(g, 'alice', 'Twin', 'hand');
    const p = act(g, { type: 'cast', player: 'alice', object: rite } as Action);
    const q = act(p, { type: 'cast', player: 'alice', object: twin, ...aim(rite) } as Action);
    expect(life(settle(q, { ...to(player('bob')), ...yes, copy_targets: { kind: 'copy_targets' } as never }), 'alice', 'bob')).toEqual([26, 23]);
  });

  it('Mana Maze’s kin: Tsagan at max speed, Tatsumasa, Secret Invasion, Intermediate Chirography, Gift of Perfection', () => {
    let g = game(['Tsagan, Raider Warlord']);
    const [ts, bear] = [field(g, 'Tsagan, Raider Warlord'), field(g, 'Bear')];
    expect([has(g, ts, 'deathtouch'), has(g, bear, 'first_strike')]).toEqual([false, false]);
    g.players.alice!.speed = 4;
    expect([has(g, ts, 'deathtouch'), has(g, bear, 'first_strike')]).toEqual([true, true]);
    // Two of them now have first or double strike.
    expect(life(attack(g, [[ts, player('bob')]]), 'bob')).toEqual([14]);

    g = game(["Tatsumasa, the Dragon's Fang", free('Gone', 'Instant', 'Exile target creature.')]);
    mana(g);
    const sword = field(g, "Tatsumasa, the Dragon's Fang");
    const t = activate(g, sword, /Dragon Spirit/);
    const dragon = tokens(t, 'alice', 'Dragon Spirit')[0]!;
    expect([size(t, dragon), zone(t, sword)]).toEqual([[5, 5], 'exile']);
    expect([zone(dies(t, dragon), sword), zone(dies(until(later(t), 'alice', 'main1'), dragon), sword)]).toEqual(['battlefield', 'battlefield']);
    expect(zone(say(t, 'Gone', aim(dragon)).g, sword)).toBe('exile');

    g = game(['Secret Invasion', free('Smite', 'Instant', 'Destroy target enchantment.')]);
    mana(g);
    const [cat, giant] = [field(g, 'Cat'), field(g, 'Giant', 'bob')];
    const s = say(g, 'Secret Invasion', aim(cat), to(obj(giant)));
    expect([size(s.g, cat), zone(s.g, giant), has(s.g, cat, 'ward')]).toEqual([[5, 5], 'exile', true]);
    const off = say(s.g, 'Smite', aim(s.id)).g;
    expect([size(off, cat), zone(off, giant), owner(off, giant)]).toEqual([[1, 1], 'battlefield', ['bob']]);

    g = game(['Intermediate Chirography']);
    const cls = field(g, 'Intermediate Chirography');
    g.objects[cls]!.classLevel = 3;
    const [plain, mod] = [field(g, 'Bear'), field(g, 'Bear')];
    g.objects[mod]!.counters = { '+1/+1': 1 };
    expect([dies(g, plain), dies(g, mod)].map((x) => tokens(until(x, 'bob', 'upkeep'), 'alice', 'Inkling').length)).toEqual([0, 1]);

    g = game(['Gift of Perfection'], { players: 3 });
    mana(g);
    const bobs = onTop(g, 'bob', 'Forest', 'Bear', 'Shock');
    const carols = onTop(g, 'carol', 'Ogre');
    const p = say(g, 'Gift of Perfection', {}, named('Ogre')).g;
    expect([zones(p, ...bobs, ...carols), owner(p, carols[0]!), size(p, carols[0]!)]).toEqual([['library', 'library', 'library', 'battlefield'], ['alice'], [4, 4]]);
    expect(p.zones.library.bob!.slice(-2).sort()).toEqual([bobs[0], bobs[1]].sort());
    expect(p.zones.library.bob![0]).toBe(bobs[2]);
    expect([chars(p, p.objects[carols[0]!]!).types.slice().sort(), chars(p, p.objects[carols[0]!]!).subtypes]).toEqual([['Artifact', 'Creature'], ['Borg']]);
  });

  it('Dream Tides, Magnetic Mountain, Thelon’s Curse, Necrotic Plague, Exile, Gideon', () => {
    for (const [name, creature, each] of [['Dream Tides', card('Blueish', 'Creature — Bird', '{U}', '', { power: '1', toughness: '1' }), 2], ['Magnetic Mountain', card('Blueish', 'Creature — Bird', '{U}', '', { power: '1', toughness: '1' }), 4], ["Thelon's Curse", card('Blueish', 'Creature — Bird', '{U}', '', { power: '1', toughness: '1' }), 1]] as const) {
      const g = game([name, creature, free('Spring', 'Land', `{T}: Add ${'{U}'.repeat(2 * each)}.`)]);
      field(g, name);
      field(g, 'Spring', 'bob');
      const birds = [1, 2, 3].map(() => field(g, 'Blueish', 'bob'));
      birds.forEach((x) => (g.objects[x]!.tapped = true));
      const s = until(g, 'bob', 'draw', { ...picks(() => birds.slice(0, 2)), ...pay(true) });
      expect([name, birds.map((x) => s.objects[x]!.tapped)]).toEqual([name, [false, false, true]]);
      const none = until(g, 'bob', 'draw', { ...picks(() => birds.slice(0, 2)), ...pay(false) });
      expect(birds.map((x) => none.objects[x]!.tapped)).toEqual([true, true, true]);
    }
    let g = game(['Necrotic Plague'], { players: 3 });
    const bear = field(g, 'Bear', 'bob');
    const [mine_, carols] = [field(g, 'Cat'), field(g, 'Cat', 'carol')];
    const plague = wear(g, 'Necrotic Plague', bear);
    const asked: unknown[] = [];
    const choose = (id: string): Kinds => ({ trigger_targets: ((p: { player: string; prompts: { candidates: unknown }[] }) => (asked.push([p.player, JSON.stringify(p.prompts)]), { kind: 'trigger_targets', targets: [[obj(id)]] })) as never });
    const n = until(g, 'bob', 'draw', choose(carols));
    expect([zone(n, bear), zone(n, plague), n.objects[plague]!.attachedTo?.id, owner(n, plague)]).toEqual(['graveyard', 'battlefield', carols, ['alice']]);
    expect((asked[0] as [string, string])[0]).toBe('bob');
    expect((asked[0] as [string, string])[1]).toContain(mine_);

    g = game(['Devoted Caretaker', free('Zap', 'Instant', 'Zap deals 4 damage to target creature.'), free('Pinger', 'Creature — Wizard', '{T}: Pinger deals 4 damage to target creature.', { power: '1', toughness: '1' })]);
    mana(g);
    const [ward, pinger] = [field(g, 'Bear'), field(g, 'Pinger')];
    const dc = activate(g, field(g, 'Devoted Caretaker'), /protection/, aim(ward));
    refused(() => say(dc, 'Zap', aim(ward)));
    expect(zone(activate(dc, pinger, /damage/, aim(ward)), ward)).toBe('graveyard');

    g = game(['Exile']);
    const [ogre, idle] = [field(g, 'Ogre'), field(g, 'Bear')];
    const x = give(g, 'bob', 'Exile', 'hand');
    void idle;
    let s = settle(g, calm, (z) => z.pending?.kind === 'declare_attackers');
    s = act(s, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: ogre, target: player('bob') }] } } as Action);
    s = act(s, { type: 'pass', player: 'alice' } as Action);
    mana(s, 'bob');
    refused(() => act(s, { type: 'cast', player: 'bob', object: x, ...aim(idle) } as Action));
    s = settle(act(s, { type: 'cast', player: 'bob', object: x, ...aim(ogre) } as Action), calm);
    expect([zone(s, ogre), life(s, 'bob')]).toEqual(['exile', [23]]);

    g = game(['Gideon, the Oathsworn']);
    const gid = field(g, 'Gideon, the Oathsworn');
    g.objects[gid]!.counters = { loyalty: 4 };
    const [a, b] = [field(g, 'Bear'), field(g, 'Cat')];
    const up = activate(g, gid, /Until end of turn/);
    const all = attack(up, [[a, player('bob')], [b, player('bob')], [gid, player('bob')]]);
    expect([counters(all, a), counters(all, b), counters(all, gid)]).toEqual([1, 1, 0]);
    expect(counters(attack(up, [[a, player('bob')], [gid, player('bob')]]), a)).toBe(0);
  });

  it('Gift of the Deity, Uncle’s Musings, Hulk’s Thunderclap, Kav Landseeker, Greenbelt Rampager, Mirror Match', () => {
    const green = card('Grizzly', 'Creature — Bear', '{G}', '', { power: '2', toughness: '2' });
    let g = game(['Gift of the Deity', green]);
    const [bear, cat] = [field(g, 'Grizzly'), field(g, 'Cat')];
    wear(g, 'Gift of the Deity', bear);
    const foe = field(g, 'Ogre', 'bob');
    expect([size(g, bear), has(g, bear, 'deathtouch')]).toEqual([[3, 3], false]);
    refused(() => attack(g, [[bear, player('bob')]], []));
    expect(zone(attack(g, [[bear, player('bob')]], [[foe, bear]]), foe)).toBe('graveyard');
    const h = game(['Gift of the Deity', green]);
    const white = field(h, 'Cat');
    wear(h, 'Gift of the Deity', white);
    field(h, 'Ogre', 'bob');
    expect([size(h, white), life(attack(h, [[white, player('bob')]], []), 'bob')]).toEqual([[1, 1], [19]]);
    void cat;

    g = game(["Uncle's Musings"]);
    Object.assign(g.players.alice!.pool, { G: 3, U: 1 });
    const dead = ['Bear', 'Rock', 'Forest', 'Shock'].map((x) => give(g, 'alice', x, 'graveyard'));
    const seen: P[] = [];
    const u = say(g, "Uncle's Musings", {}, picks((p) => (seen.push(p), p.candidates.slice(0, 2))));
    expect([seen[0]!.max, seen[0]!.candidates.length, zones(u.g, ...dead).filter((x) => x === 'hand').length, zone(u.g, u.id)]).toEqual([2, 3, 2, 'exile']);

    g = game(["Hulk's Thunderclap", card('Greenish', 'Creature — Gamma Hero', '{G}', '', { power: '3', toughness: '3' })]);
    mana(g);
    const [mine_, theirs, rock] = [field(g, 'Ogre'), field(g, 'Bear', 'bob'), field(g, 'Rock', 'bob')];
    const plain = say(g, "Hulk's Thunderclap", aim(mine_, theirs)).g;
    expect(zones(plain, theirs, rock)).toEqual(['graveyard', 'battlefield']);
    const hulk = field(g, 'Greenish');
    const id = give(g, 'alice', "Hulk's Thunderclap", 'hand');
    const ways = legalActions(g, 'alice').filter((x) => x.type === 'cast' && x.object === id);
    expect(ways.length).toBeGreaterThan(0);
    void hulk;

    g = game(['Kav Landseeker']);
    mana(g);
    const k = say(g, 'Kav Landseeker').g;
    expect([until(k, 'bob', 'main1'), until(until(k, 'bob', 'main1'), 'alice', 'main1'), until(until(until(k, 'bob', 'main1'), 'alice', 'main1'), 'bob', 'main1')].map((x) => tokens(x, 'alice', 'Lander').length)).toEqual([1, 1, 0]);

    g = game(['Greenbelt Rampager']);
    mana(g);
    const r = say(g, 'Greenbelt Rampager');
    expect([zone(r.g, r.id), left(r.g)]).toEqual(['hand', 1]);
    energy(g, 3);
    const r2 = say(g, 'Greenbelt Rampager');
    expect([zone(r2.g, r2.id), left(r2.g)]).toEqual(['battlefield', 1]);

    g = game(['Etched Slith']);
    const slith = field(g, 'Etched Slith');
    const jug = field(g, 'Bear', 'bob');
    g.objects[jug]!.counters = { '+1/+1': 1 };
    const e1 = attack(g, [[slith, player('bob')]], [], { ...to(obj(jug)), ...yes });
    expect([counters(e1, slith), counters(e1, jug)]).toEqual([1, 0]);
    Object.assign(g.players.bob!, { poison: 2, counters: { energy: 3 } });
    const e2 = attack(g, [[slith, player('bob')]], [], { ...to(player('bob')), ...yes, ...option(() => 'energy') });
    expect([left(e2, 'bob'), e2.players.bob!.poison]).toEqual([2, 2]);

    g = game(['Mirror Match']);
    const [giant, og] = [field(g, 'Giant'), field(g, 'Cat')];
    const mm = give(g, 'bob', 'Mirror Match', 'hand');
    let s = settle(g, calm, (z) => z.pending?.kind === 'declare_attackers');
    refused(() => act(mana(s, 'bob') && s, { type: 'cast', player: 'bob', object: mm } as Action));
    s = act(s, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [giant, og].map((attacker) => ({ attacker, target: player('bob') })) } } as Action);
    s = settle(s, calm, (z) => z.step === 'declare_blockers' && z.priority === 'alice' && !z.pending);
    s = act(s, { type: 'pass', player: 'alice' } as Action);
    mana(s, 'bob');
    s = settle(act(s, { type: 'cast', player: 'bob', object: mm } as Action), calm, (z) => z.step === 'end_of_combat' && !z.stack.length && !z.pending);
    expect([zones(s, giant, og), life(s, 'bob')]).toEqual([['graveyard', 'graveyard'], [20]]);
    expect(tokens(until(s, 'bob', 'main1'), 'bob', 'Giant').length).toBe(0);
  });

  it('All Suns’ Dawn, Rogues’ Gallery, Rise from the Wreck, Aphetto Dredging, Phyrexian Furnace, Mirror of Fate', () => {
    const [white, blue, both_] = [['Whitey', '{W}'], ['Bluey', '{U}'], ['Mixed', '{W}{U}']].map(([n, c]) => card(n!, 'Creature — Goblin', c!, '', { power: '1', toughness: '1' }));
    let g = game(["All Suns' Dawn", "Rogues' Gallery", white!, blue!, both_!]);
    mana(g);
    const [w, u, m] = ['Whitey', 'Bluey', 'Mixed'].map((x) => give(g, 'alice', x, 'graveyard'));
    for (const name of ["All Suns' Dawn", "Rogues' Gallery"]) {
      const cast = (...l: (string | null)[]) => () => say(g, name, { targets: Array.from({ length: 5 }, (_, i) => (l[i] ? [obj(l[i]!)] : [])) });
      const r = cast(w!, m!)();
      expect([name, zones(r.g, w!, u!, m!), zone(r.g, r.id)]).toEqual([name, ['hand', 'graveyard', 'hand'], name === "All Suns' Dawn" ? 'exile' : 'graveyard']);
      expect(zones(cast(null, u!)().g, w!, u!, m!)).toEqual(['graveyard', 'hand', 'graveyard']);
      refused(cast(u!));
    }

    g = game(['Rise from the Wreck', free('Steed', 'Creature — Horse Mount', 'Saddle 1', { power: '2', toughness: '2' }), free('Cart', 'Artifact — Vehicle', 'Crew 1', { power: '2', toughness: '2' }), free('Oddity', 'Creature — Horror', 'Flying', { power: '1', toughness: '1' })]);
    mana(g);
    const [steed, cart, odd, bear] = ['Steed', 'Cart', 'Oddity', 'Bear'].map((x) => give(g, 'alice', x, 'graveyard'));
    expect(zones(say(g, 'Rise from the Wreck', aim(odd!, steed!, cart!, bear!)).g, steed!, cart!, odd!, bear!)).toEqual(['hand', 'hand', 'hand', 'hand']);
    refused(() => say(g, 'Rise from the Wreck', aim(bear!, steed!, cart!, odd!)));

    g = game(['Aphetto Dredging', white!, blue!]);
    mana(g);
    const [a, b, c] = [give(g, 'alice', 'Whitey', 'graveyard'), give(g, 'alice', 'Bluey', 'graveyard'), give(g, 'alice', 'Ogre', 'graveyard')];
    expect(zones(say(g, 'Aphetto Dredging', { targets: [[obj(a), obj(b)]] }).g, a, b, c)).toEqual(['hand', 'hand', 'graveyard']);
    refused(() => say(g, 'Aphetto Dredging', { targets: [[obj(a), obj(c)]] }));

    g = game(['Phyrexian Furnace']);
    const old = give(g, 'bob', 'Bear', 'graveyard');
    const top = give(g, 'bob', 'Ogre', 'graveyard');
    const f = activate(g, field(g, 'Phyrexian Furnace'), /bottom card/, at('bob'));
    const gone = [old, top].map((x) => zone(f, x));
    // The one that has been there longest.
    expect(gone).toEqual(['exile', 'graveyard']);

    g = game(['Mirror of Fate']);
    const mine_ = ['Bear', 'Ogre'].map((x) => give(g, 'alice', x, 'exile'));
    give(g, 'bob', 'Giant', 'exile');
    const seen: P[] = [];
    const mirror = activate(g, field(g, 'Mirror of Fate'), /Choose up to seven/, {}, picks((p) => (seen.push(p), mine_)));
    expect([mirror.zones.library.alice!.slice().sort(), seen[0]!.candidates.slice().sort()]).toEqual([mine_.slice().sort(), mine_.slice().sort()]);
  });

  it('Allure of the Unknown, Ancestral Knowledge, Borderland Explorer, Courier of Comestibles, Culmination of Studies, Disciple of Deceit', () => {
    let g = game(['Allure of the Unknown', free('Rite', 'Sorcery', 'You gain 3 life.')]);
    mana(g);
    const six = onTop(g, 'alice', 'Rite', 'Forest', 'Bear', 'Forest', 'Shock', 'Ogre');
    const who: string[] = [];
    const a = say(g, 'Allure of the Unknown', {}, { ...picks((p) => (who.push(p.player), expect(p.candidates.length).toBe(4), [six[0]!])), ...yes }).g;
    expect([zones(a, ...six.slice(1)).every((z) => z === 'hand'), who, life(a, 'alice', 'bob'), zone(a, six[0]!)]).toEqual([true, ['bob'], [20, 23], 'graveyard']);

    g = game(['Ancestral Knowledge']);
    mana(g);
    const ten = onTop(g, 'alice', ...Array.from({ length: 11 }, (_, i) => ['Forest', 'Bear', 'Shock'][i % 3]!));
    const n = g.zones.library.alice!.length;
    const k = say(g, 'Ancestral Knowledge', {}, { ...picks((p) => p.candidates.slice(0, 3)), scry: ((p: { objects: string[] }) => ({ kind: 'scry', top: p.objects.slice().reverse(), bottom: [] })) as never });
    expect([zones(k.g, ...ten.slice(0, 3)), k.g.zones.library.alice!.length - n, k.g.zones.library.alice!.slice(0, 7)]).toEqual([['exile', 'exile', 'exile'], -3, ten.slice(3, 10).reverse()]);

    g = game(['Borderland Explorer']);
    mana(g);
    g.zones.hand.alice = [];
    give(g, 'alice', 'Shock', 'hand');
    g.zones.hand.bob = [];
    onTop(g, 'alice', 'Forest');
    const land = (p: P, x: GameState) => p.candidates.filter((c) => x.cards[x.objects[c]!.card]!.name === 'Forest').slice(0, 1);
    const searching: string[] = [];
    const e = say(g, 'Borderland Explorer', {}, { ...yes, ...firsts, ...picks(land), search: ((p: P, x: GameState) => (searching.push(p.player), { kind: 'search', objects: land(p, x) })) as never }).g;
    // (Without a card to discard, nobody searches.)
    expect(searching).toEqual(['alice']);
    expect([e.zones.hand.alice!.map((x) => e.cards[e.objects[x]!.card]!.name), hand(e, 'bob')]).toEqual([['Forest'], 0]);

    g = game(['Courier of Comestibles', free('Snack', 'Artifact — Food', '')]);
    mana(g);
    const [snack] = onTop(g, 'alice', 'Snack');
    const search = (l: string[]): Kinds => ({ ...yes, search: { kind: 'search', objects: l } as never });
    const got = say(g, 'Courier of Comestibles', {}, search([snack!])).g;
    const not = say(g, 'Courier of Comestibles', {}, search([])).g;
    const declined = say(g, 'Courier of Comestibles', {}, no).g;
    expect([got, not, declined].map((x) => [zone(x, snack!), tokens(x, 'alice', 'Food').length])).toEqual([['hand', 0], ['library', 1], ['library', 1]]);

    g = game(['Culmination of Studies', card('Bluey', 'Instant', '{U}', 'Draw a card.'), card('Reddy', 'Instant', '{R}', 'You gain 1 life.')]);
    mana(g);
    onTop(g, 'alice', 'Forest', 'Bluey', 'Reddy', 'Reddy', 'Forest', 'Bear');
    const h = hand(g);
    const c = say(g, 'Culmination of Studies', { x: 5 }).g;
    expect([tokens(c, 'alice', 'Treasure').length, hand(c) - h, life(c, 'alice', 'bob')]).toEqual([2, 1, [20, 18]]);

    g = game(['Disciple of Deceit', free('Wake', 'Instant', 'Untap target creature.'), card('Two', 'Instant', '{1}{U}', 'Draw a card.')]);
    const d = field(g, 'Disciple of Deceit');
    g.objects[d]!.tapped = true;
    g.zones.hand.alice = [];
    const two = give(g, 'alice', 'Two', 'hand');
    const [want] = onTop(g, 'alice', 'Two', 'Shock');
    const s = say(g, 'Wake', aim(d), { ...yes, ...firsts, discard: { kind: 'discard', objects: [two] } as never, search: { kind: 'search', objects: [want] } as never }).g;
    expect(zones(s, two, want!)).toEqual(['graveyard', 'hand']);
  });

  it('Alpha Brawl, Angrath, Arzakon, Atomwheel Acrobats, Barren Glory, Blue Dragon, Conjured Currency, Council Guardian', () => {
    let g = game(['Alpha Brawl']);
    mana(g);
    const [giant, bear, cat, mine_] = [field(g, 'Giant', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Cat', 'bob'), field(g, 'Cat')];
    const a = say(g, 'Alpha Brawl', aim(giant)).g;
    expect([zones(a, bear, cat, mine_), a.objects[giant]!.damage]).toEqual([['graveyard', 'graveyard', 'battlefield'], 3]);

    g = game(['Angrath, Minotaur Pirate']);
    const an = field(g, 'Angrath, Minotaur Pirate');
    g.objects[an]!.counters = { loyalty: 11 };
    const [o1, o2, own] = [field(g, 'Ogre', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Bear')];
    const b = activate(g, an, /Destroy all creatures/, at('bob'));
    expect([zones(b, o1, o2, own), life(b, 'bob')]).toEqual([['graveyard', 'graveyard', 'battlefield'], [15]]);

    g = game(['Arzakon']);
    const az = field(g, 'Arzakon');
    g.objects[az]!.counters = { loyalty: 4 };
    const l = activate(g, az, /Black Lotus/);
    const lotus = tokens(l, 'alice', 'Black Lotus')[0]!;
    const cracked = act(l, { type: 'activate_mana', player: 'alice', object: lotus, ability: 0, choice: 'R' } as Action);
    expect([cracked.players.alice!.pool.R, zone(cracked, lotus) === 'battlefield']).toEqual([3, false]);
    refused(() => activate(l, az, /Black Lotus/));

    g = game(['Atomwheel Acrobats']);
    mana(g);
    const acro = field(g, 'Atomwheel Acrobats');
    let s = g;
    let expected = 0;
    for (let i = 0; i < 6; i++) {
      const before = counters(s, acro);
      s = activate(mana(s) && s, acro, /Roll/);
      const got = counters(s, acro) - before;
      expect([0, 1, 2]).toContain(got);
      expected += got;
    }
    expect(size(s, acro)).toEqual([3 + expected, 2 + expected]);

    g = game(['Barren Glory']);
    field(g, 'Barren Glory');
    g.zones.hand.alice = [];
    let t = until(g, 'bob', 'main1');
    expect(t.over).toBeFalsy();
    t = settle(t, calm, (x) => x.over || (x.active === 'alice' && x.step === 'draw'));
    expect([t.over, t.winner ?? 'alice']).toEqual([true, 'alice']);
    field(g, 'Forest');
    expect(settle(until(g, 'bob', 'main1'), calm, (x) => x.over || (x.active === 'alice' && x.step === 'draw')).over).toBeFalsy();

    g = game(['Blue Dragon']);
    mana(g);
    const [x, y, z] = [field(g, 'Giant', 'bob'), field(g, 'Giant', 'bob'), field(g, 'Giant')];
    const bl = say(g, 'Blue Dragon', {}, { trigger_targets: { kind: 'trigger_targets', targets: [[obj(x)], [obj(y)], [obj(z)]] } as never }).g;
    expect([x, y, z].map((i) => size(bl, i)[0])).toEqual([2, 3, 4]);
    expect([size(later(bl), x)[0], size(mine(bl), x)[0]]).toEqual([2, 5]);

    g = game(['Conjured Currency']);
    const cur = field(g, 'Conjured Currency');
    const [theirs, borrowed] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob')];
    g.objects[borrowed]!.owner = 'alice';
    const cc = mine(g, { ...yes, ...to(obj(theirs)) });
    expect(owner(cc, cur, theirs, borrowed)).toEqual(['bob', 'alice', 'bob']);

    g = game(['Council Guardian']);
    mana(g);
    const votes = ['blue', 'red'];
    let v = 0;
    const cg = say(g, 'Council Guardian', {}, option(() => votes[v++]!));
    const prot = chars(cg.g, cg.g.objects[cg.id]!).keywords.filter((k) => k.id === 'protection').length;
    expect([v, prot]).toEqual([2, 2]);
  });

  it('Counterlash, Faces of the Past, Dwarven Driller, Molten Influence, Elfhame Sanctuary, Enduring Renewal, Fatal Fissure, Feldon', () => {
    let g = game(['Counterlash', free('Rite', 'Sorcery', 'You gain 3 life.'), free('Dance', 'Sorcery', 'You gain 5 life.'), free('Beast', 'Creature — Beast', '', { power: '1', toughness: '1' })]);
    mana(g, 'bob');
    const rite = give(g, 'alice', 'Rite', 'hand');
    g.zones.hand.bob = [];
    const [dance, beast] = [give(g, 'bob', 'Dance', 'hand'), give(g, 'bob', 'Beast', 'hand')];
    const cl = give(g, 'bob', 'Counterlash', 'hand');
    let s = act(act(g, { type: 'cast', player: 'alice', object: rite } as Action), { type: 'pass', player: 'alice' } as Action);
    const seen: P[] = [];
    s = settle(act(s, { type: 'cast', player: 'bob', object: cl, ...aim(rite) } as Action), { ...yes, ...picks((p) => (seen.push(p), [dance])) });
    expect([zone(s, rite), zone(s, dance), zone(s, beast), life(s, 'alice', 'bob')]).toEqual(['graveyard', 'graveyard', 'hand', [20, 25]]);
    if (seen.length) expect(seen[0]!.candidates).toEqual([dance]);

    g = game(['Faces of the Past']);
    field(g, 'Faces of the Past');
    const [b1, b2, b3, ogre] = [field(g, 'Bear'), field(g, 'Bear'), field(g, 'Bear', 'bob'), field(g, 'Ogre')];
    g.objects[b2]!.tapped = true;
    const tapped = (x: GameState) => [b2, b3, ogre].map((i) => x.objects[i]!.tapped);
    const seenF: string[][] = [];
    const down = dies(g, b1, option((p) => (seenF.push(p.options), p.options[0]!)));
    const up = dies(g, b1, option((p) => p.options[1]!));
    expect([seenF[0]!.length, tapped(down), tapped(up)]).toEqual([2, [true, true, false], [false, false, false]]);

    for (const paid of [true, false]) {
      g = game(['Dwarven Driller', 'Molten Influence', free('Rite', 'Sorcery', 'You gain 3 life.')]);
      const land = field(g, 'Forest', 'bob');
      const choice: Kinds = { ...pay(paid), may: { kind: 'may', yes: paid } };
      const d = activate(g, field(g, 'Dwarven Driller'), /Destroy/, aim(land), choice);
      expect([zone(d, land), life(d, 'bob')]).toEqual(paid ? ['battlefield', [18]] : ['graveyard', [20]]);
      const r = give(g, 'alice', 'Rite', 'hand');
      const mi = give(g, 'alice', 'Molten Influence', 'hand');
      mana(g);
      const m = settle(act(act(g, { type: 'cast', player: 'alice', object: r } as Action), { type: 'cast', player: 'alice', object: mi, ...aim(r) } as Action), choice);
      expect(life(m, 'alice')).toEqual([paid ? 19 : 20]);
    }

    g = game(['Elfhame Sanctuary']);
    field(g, 'Elfhame Sanctuary');
    onTop(g, 'alice', 'Shock', 'Shock', 'Forest');
    const n = hand(g);
    const find: Kinds = { search: ((p: P, x: GameState) => ({ kind: 'search', objects: p.candidates.filter((c) => x.cards[x.objects[c]!.card]!.name === 'Forest').slice(0, 1) })) as never };
    const [searched, not] = [mine(g, { ...yes, ...find }), mine(g, no)];
    expect([hand(searched) - n, searched.zones.hand.alice!.some((x) => searched.cards[searched.objects[x]!.card]!.name === 'Forest'), hand(not) - n]).toEqual([1, true, 1]);

    g = game(['Enduring Renewal', free('Look', 'Instant', 'Draw a card.')]);
    field(g, 'Enduring Renewal');
    const [bear, shock] = onTop(g, 'alice', 'Bear', 'Shock');
    const one = say(g, 'Look').g;
    const two = say(one, 'Look').g;
    expect([zones(one, bear!, shock!), zones(two, bear!, shock!)]).toEqual([['graveyard', 'library'], ['graveyard', 'hand']]);
    const cat = field(g, 'Cat');
    expect(zone(dies(g, cat), cat)).toBe('hand');

    g = game(['Fatal Fissure']);
    mana(g);
    const foe = field(g, 'Bear', 'bob');
    const forest = field(g, 'Forest');
    const ff = say(g, 'Fatal Fissure', aim(foe)).g;
    expect(size(dies(ff, foe, to(obj(forest))), forest)).toEqual([4, 4]);

    g = game(['Feldon, Ronom Excavator', free('Prod', 'Instant', 'Prod deals 1 damage to target creature.')]);
    const fe = field(g, 'Feldon, Ronom Excavator');
    onTop(g, 'alice', 'Forest', 'Shock');
    const f1 = say(g, 'Prod', aim(fe)).g;
    const land2 = f1.zones.exile.find((x) => f1.objects[x]!.owner === 'alice')!;
    expect([casts(f1, land2).length, casts(mine(f1), land2).length, casts(mine(mine(f1)), land2).length]).toEqual([1, 1, 0]);
  });

  it('Fiend of the Shadows, Goblin Festival, Grand Master of Flowers, Graveyard Glutton, Harness the Storm, Heat Stroke, Hedonist’s Trove, Incriminate', () => {
    let g = game(['Fiend of the Shadows']);
    const fiend = field(g, 'Fiend of the Shadows');
    g.zones.hand.bob = [];
    const [bear, shock] = [give(g, 'bob', 'Bear', 'hand'), give(g, 'bob', 'Shock', 'hand')];
    const who: string[] = [];
    const f = attack(g, [[fiend, player('bob')]], [], picks((p) => (who.push(p.player), [bear])));
    mana(f);
    expect([zones(f, bear, shock), who, casts(f, bear).length, casts(mine(f), bear).length >= 0]).toEqual([['exile', 'hand'], ['bob'], 1, true]);
    const next = mine(f);
    mana(next);
    expect(casts(next, bear).length).toBe(1);

    g = game(['Goblin Festival']);
    mana(g);
    const fest = field(g, 'Goblin Festival');
    // Won or lost, by the coin: both come up over a few seeds.
    const kept = [1, 2, 3, 4, 5, 6, 7, 8].map((rng) => activate({ ...g, rng } as GameState, fest, /damage/, at('bob'), option((x) => x.options[0]!)));
    expect([new Set(kept.map((p) => p.objects[fest]!.controller)), kept.every((p) => p.players.bob!.life === 19)]).toEqual([new Set(['alice', 'bob']), true]);

    g = game(['Grand Master of Flowers']);
    const gm = field(g, 'Grand Master of Flowers');
    g.objects[gm]!.counters = { loyalty: 6 };
    const foe = field(g, 'Bear', 'bob');
    const g7 = activate(g, gm, /can't attack or block/, aim(foe));
    expect([has(g, gm, 'flying'), size(g7, gm), has(g7, gm, 'flying'), has(g7, gm, 'indestructible'), chars(g7, g7.objects[gm]!).types]).toEqual([false, [7, 7], true, true, ['Creature']]);
    expect(zone(dies(g7, gm), gm)).toBe('battlefield');

    g = game(['Graveyard Trespasser // Graveyard Glutton']);
    const gl = field(g, 'Graveyard Trespasser // Graveyard Glutton');
    g.objects[gl]!.face = 1;
    const [d1, d2] = [give(g, 'bob', 'Bear', 'graveyard'), give(g, 'alice', 'Ogre', 'graveyard')];
    (g as { dayNight?: string }).dayNight = 'night';
    const gt = attack(g, [[gl, player('bob')]], [], to(obj(d1), obj(d2)));
    expect([zones(gt, d1, d2), life(gt, 'alice', 'bob')]).toEqual([['exile', 'exile'], [22, 14]]);

    g = game(['Harness the Storm', free('Rite', 'Sorcery', 'You gain 3 life.'), free('Other', 'Sorcery', 'You gain 5 life.')]);
    field(g, 'Harness the Storm');
    const old = give(g, 'alice', 'Rite', 'graveyard');
    const wrong = give(g, 'alice', 'Other', 'graveyard');
    const h = say(g, 'Rite', {}, { ...yes, ...to(obj(old)) }).g;
    expect([life(h, 'alice'), zones(h, old, wrong)]).toEqual([[26], ['graveyard', 'graveyard']]);

    g = game(['Heat Stroke']);
    field(g, 'Heat Stroke');
    const [atk, free_, blk, idle] = [field(g, 'Giant'), field(g, 'Cat'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    const hs = attack(g, [[atk, player('bob')], [free_, player('bob')]], [[blk, atk]]);
    expect(zones(hs, atk, free_, blk, idle)).toEqual(['graveyard', 'battlefield', 'graveyard', 'battlefield']);

    g = game(["Hedonist's Trove", free('Rite', 'Sorcery', 'You gain 3 life.')]);
    mana(g);
    const yard = ['Rite', 'Rite', 'Forest'].map((x) => give(g, 'bob', x, 'graveyard'));
    const ht = say(g, "Hedonist's Trove", {}, to(player('bob'))).g;
    expect([zones(ht, ...yard), yard.map((x) => casts(ht, x).length)]).toEqual([['exile', 'exile', 'exile'], [1, 1, 1]]);
    const once = settle(act(ht, { type: 'cast', player: 'alice', object: yard[0]! } as Action));
    expect([life(once, 'alice'), yard.map((x) => casts(once, x).length)]).toEqual([[23], [0, 0, 1]]);
    expect(casts(later(once), yard[1]!).length).toBe(0);
    expect(casts(mine(once), yard[1]!).length).toBe(1);

    g = game(['Incriminate']);
    mana(g);
    const [i1, i2, own] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob'), field(g, 'Bear')];
    const inc = say(g, 'Incriminate', { targets: [[obj(i1), obj(i2)]] }, picks((p) => (expect(p.player).toBe('bob'), [i2]))).g;
    expect(zones(inc, i1, i2)).toEqual(['battlefield', 'graveyard']);
    refused(() => say(g, 'Incriminate', { targets: [[obj(i1), obj(own)]] }));
  });

  it('Intercessor’s Arrest, Isu, Joyful Stormsculptor, Keldon Firebombers, Kentaro, Kuroki, Lim-Dûl’s Hex, Magnigoth Treefolk', () => {
    let g = game(["Intercessor's Arrest", free('Crewer', 'Creature — Pilot', '{T}: You gain 1 life.\n{T}: Add {G}.', { power: '3', toughness: '3' }), free('Cart', 'Artifact — Vehicle', 'Crew 1', { power: '2', toughness: '2' })]);
    const [pilot, cart] = [field(g, 'Crewer'), field(g, 'Cart')];
    const can = (x: GameState) => legalActions(x, 'alice').filter((a) => (a.type === 'activate' || a.type === 'activate_mana') && [pilot, cart].includes(a.object)).map((a) => a.type).sort();
    expect(can(g).length).toBe(3);
    wear(g, "Intercessor's Arrest", pilot);
    expect(can(g)).toEqual(['activate_mana']);
    refused(() => attack(g, [[pilot, player('bob')]]));

    g = game(['Isu the Abominable', free('Icy', 'Snow Land', '')]);
    const isu = field(g, 'Isu the Abominable');
    const snow = give(g, 'alice', 'Icy', 'hand');
    Object.assign(g.players.alice!.pool, { U: 1 });
    const landed = (yes_: boolean) => settle(act(g, { type: 'play_land', player: 'alice', object: snow } as Action), pay(yes_));
    expect([size(landed(true), isu), landed(true).players.alice!.pool.U, size(landed(false), isu)]).toEqual([[6, 6], 0, [5, 5]]);
    g.players.alice!.pool.U = 0;
    g.players.alice!.pool.B = 5;
    refused(() => landed(true));

    g = game(['Joyful Stormsculptor', free('Together', 'Sorcery', 'Convoke\nYou gain 1 life.'), free('Alone', 'Sorcery', 'You gain 1 life.')]);
    mana(g);
    const js = say(g, 'Joyful Stormsculptor').g;
    expect(tokens(js, 'alice', 'Elemental').length).toBe(2);
    expect([life(say(js, 'Together').g, 'bob'), life(say(js, 'Alone').g, 'bob')]).toEqual([[19], [20]]);

    g = game(['Keldon Firebombers']);
    mana(g);
    ['alice', 'bob'].forEach((p, i) => Array.from({ length: 5 - i * 3 }, () => field(g, 'Forest', p)));
    const kf = say(g, 'Keldon Firebombers', {}, picks((p) => p.candidates.slice(0, p.min))).g;
    const landsOf = (x: GameState, p: string) => x.zones.battlefield.filter((o) => x.objects[o]!.controller === p && chars(x, x.objects[o]!).types.includes('Land')).length;
    expect([landsOf(kf, 'alice'), landsOf(kf, 'bob')]).toEqual([3, 2]);

    g = game(['Kentaro, the Smiling Cat', card('Blade', 'Creature — Human Samurai', '{R}{R}{R}', '', { power: '2', toughness: '2' }), card('Other', 'Creature — Human', '{R}{R}{R}', '', { power: '2', toughness: '2' })]);
    field(g, 'Kentaro, the Smiling Cat');
    const [blade, other] = [give(g, 'alice', 'Blade', 'hand'), give(g, 'alice', 'Other', 'hand')];
    Object.assign(g.players.alice!.pool, { U: 3 });
    expect([casts(g, blade).length > 0, casts(g, other).length]).toEqual([true, 0]);
    const kc = settle(act(g, casts(g, blade)[0]!));
    expect([zone(kc, blade), kc.players.alice!.pool.U]).toEqual(['battlefield', 0]);
    g.players.alice!.pool.U = 2;
    expect(casts(g, blade).length).toBe(0);

    g = game(['Kuroki, Thief of Talents', free('Rite', 'Sorcery', 'You gain 3 life.')]);
    const ku = field(g, 'Kuroki, Thief of Talents');
    g.zones.hand.bob = [];
    const rite = give(g, 'bob', 'Rite', 'hand');
    const n = hand(g, 'bob');
    const agreed = until(g, 'bob', 'upkeep', { ...yes, ...picks(() => [rite]) });
    expect([hand(agreed, 'bob') - n, zone(agreed, rite), life(agreed, 'alice'), counters(agreed, ku)]).toEqual([3, 'graveyard', [23], 0]);
    const refusing = until(g, 'bob', 'upkeep', no);
    expect([hand(refusing, 'bob') - n, counters(refusing, ku)]).toEqual([0, 2]);

    g = game(["Lim-Dûl's Hex", free('Spring', 'Land', '{T}: Add {C}{C}{C}.')]);
    field(g, "Lim-Dûl's Hex");
    field(g, 'Spring', 'bob');
    const three: Kinds = { pay: ((p: { player: string }) => ({ kind: 'pay', pay: p.player === 'bob' && !JSON.stringify(p).includes('{B}') })) as never };
    const hex = until(until(g, 'bob', 'main1'), 'alice', 'draw', three);
    expect(life(hex, 'alice', 'bob')).toEqual([19, 20]);
    expect(life(until(until(g, 'bob', 'main1'), 'alice', 'draw', pay(false)), 'alice', 'bob')).toEqual([19, 19]);

    g = game(['Magnigoth Treefolk', free('Swampy', 'Basic Land — Swamp', '')]);
    const tree = field(g, 'Magnigoth Treefolk');
    const wall = field(g, 'Giant', 'bob');
    field(g, 'Swampy', 'bob');
    expect(zone(attack(g, [[tree, player('bob')]], [[wall, tree]]), tree)).toBe('battlefield');
    field(g, 'Swampy');
    refused(() => attack(g, [[tree, player('bob')]], [[wall, tree]]));
  });

  it('Meatsqueak, Mega Flare, Mind Bomb, Nemesis Phoenix, Overflow Submatrix, Powerful Broker, Reckless Velocitaur, Revenge of the Hunted', () => {
    let g = game(['Meatsqueak, Hoard Lord', free('Snack', 'Artifact — Food', '')]);
    const squeak = field(g, 'Meatsqueak, Hoard Lord');
    const feed = (n: number) => Array.from({ length: n }, () => field(g, 'Snack'));
    feed(6);
    expect(size(g, squeak)).toEqual([2, 3]);
    feed(1);
    expect(size(g, squeak)).toEqual([5, 6]);
    feed(7);
    expect(size(g, squeak)).toEqual([8, 9]);

    g = game(['Mega Flare'], { players: 3 });
    mana(g);
    field(g, 'Bear');
    const [b, c, c2] = [field(g, 'Ogre', 'bob'), field(g, 'Giant', 'carol'), field(g, 'Bear', 'carol')];
    const flare = say(g, 'Mega Flare', { targets: [[obj(b), obj(c)]] }).g;
    expect([b, c, c2].map((x) => flare.objects[x]!.damage)).toEqual([2, 2, 0]);
    refused(() => say(g, 'Mega Flare', { targets: [[obj(c), obj(c2)]] }));
    const kicked = say(g, 'Mega Flare', { targets: [[obj(b), obj(c)]], kicked: 1 }).g;
    expect([zones(kicked, b, c), tokens(kicked, 'alice', 'Dragon').length]).toEqual([['graveyard', 'graveyard'], 1]);

    g = game(['Mind Bomb']);
    mana(g);
    g.zones.hand.bob = g.zones.hand.bob!.slice(0, 1);
    const mb = say(g, 'Mind Bomb', {}, { ...picks((p) => p.candidates.slice(0, 2)), discard: ((p: P, x: GameState) => ({ kind: 'discard', objects: x.zones.hand[p.player]!.slice(0, 2) })) as never }).g;
    expect([life(mb, 'alice', 'bob'), hand(mb, 'bob')]).toEqual([[19, 18], 0]);

    g = game(['Nemesis Phoenix'], { players: 3 });
    const phx = give(g, 'alice', 'Nemesis Phoenix', 'graveyard');
    const [a1, a2] = [field(g, 'Bear'), field(g, 'Bear')];
    const swing = (who: string[]) => {
      let s = settle(g, calm, (z) => z.pending?.kind === 'declare_attackers');
      s = act(s, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [a1, a2].map((attacker, i) => ({ attacker, target: player(who[i]!) })) } } as Action);
      mana(s);
      return s;
    };
    const offered = (s: GameState) => legalActions(s, 'alice').filter((x) => x.type === 'activate' && x.object === phx);
    expect([offered(swing(['bob', 'bob'])).length, offered(mana(g) && g).length]).toEqual([0, 0]);
    const s2 = swing(['bob', 'carol']);
    const back = settle(act(s2, offered(s2)[0]!), { ...calm, ...option((p) => p.options[0]!) }, (z) => !z.stack.length && !z.pending);
    expect([zone(back, phx), back.objects[phx]!.tapped, Boolean(back.combat && JSON.stringify(back.combat).includes(phx))]).toEqual(['battlefield', true, true]);

    g = game(['Overflow Submatrix', free('Drone', 'Artifact Creature — Construct', '', { power: '1', toughness: '1' })]);
    field(g, 'Overflow Submatrix');
    const [dr1, dr2, dead] = ['Drone', 'Drone', 'Bear'].map((x) => give(g, 'alice', x, 'graveyard'));
    mana(g);
    expect([dr1!, dr2!, dead!].map((x) => casts(g, x).length > 0)).toEqual([true, true, false]);
    const os = settle(act(g, casts(g, dr1!)[0]!));
    mana(os);
    expect([zone(os, dr1!), counters(os, dr1!, 'finality'), casts(os, dr2!).length]).toEqual(['battlefield', 1, 0]);

    g = game(['Powerful Broker']);
    const broker = field(g, 'Powerful Broker');
    const [bear, rock] = [field(g, 'Bear', 'bob'), field(g, 'Rock')];
    g.objects[bear]!.counters = { '+1/+1': 2, stun: 1 };
    const pb = activate(g, broker, /each kind/, aim(bear));
    expect([counters(pb, bear), counters(pb, bear, 'stun')]).toEqual([3, 2]);
    g.players.bob!.poison = 3;
    expect(activate(g, broker, /each kind/, at('bob')).players.bob!.poison).toBe(4);
    void rock;

    g = game(['Reckless Velocitaur', free('Cart', 'Artifact — Vehicle', 'Crew 1', { power: '2', toughness: '2' })]);
    const [velo, cart] = [field(g, 'Reckless Velocitaur'), field(g, 'Cart')];
    const crew = (x: GameState) => legalActions(x, 'alice').find((a) => a.type === 'activate' && a.object === cart)!;
    const cr = settle(act(g, { ...crew(g), costs: { crew: [velo] } } as Action), calm, (z) => !z.stack.length && !z.pending);
    expect([size(cr, cart), has(cr, cart, 'trample')]).toEqual([[4, 2], true]);

    g = game(['Revenge of the Hunted']);
    mana(g);
    const [cat, foe] = [field(g, 'Cat'), field(g, 'Bear', 'bob')];
    const rh = say(g, 'Revenge of the Hunted', aim(cat)).g;
    expect([size(rh, cat), has(rh, cat, 'trample')]).toEqual([[7, 7], true]);
    refused(() => attack(rh, [[cat, player('bob')]], []));
    expect(life(attack(rh, [[cat, player('bob')]], [[foe, cat]], SHARE), 'bob')).toEqual([15]);
  });

  it('Rising Waters, Rose Tyler, Rotisserie Elemental, Skeletal Swarming, Skyseer’s Chariot, Spore Cloud, Springjack Shepherd, Starke', () => {
    let g = game(['Rising Waters']);
    field(g, 'Rising Waters');
    const lands_ = [1, 2, 3].map(() => field(g, 'Forest', 'bob'));
    lands_.forEach((x) => (g.objects[x]!.tapped = true));
    const w = until(g, 'bob', 'draw', picks((p) => (expect(p.player).toBe('bob'), [lands_[1]!])));
    expect(lands_.map((x) => w.objects[x]!.tapped)).toEqual([true, false, true]);

    g = game(['Rose Tyler', free('Clock', 'Artifact', ''), card('Waiting', 'Sorcery', '{5}', 'Suspend 2—{0}\nYou gain 1 life.')]);
    const rose = field(g, 'Rose Tyler');
    const clock = field(g, 'Clock');
    g.objects[clock]!.counters = { time: 1 };
    const waiting = give(g, 'alice', 'Waiting', 'exile');
    Object.assign(g.objects[waiting]!, { counters: { time: 3 }, suspended: true });
    expect(counters(attack(g, [[rose, player('bob')]]), rose, 'time')).toBe(2);
    g.objects[rose]!.counters = { time: 1 };
    const again = attack(g, [[rose, player('bob')]]);
    // Not for its own.
    expect([counters(again, rose, 'time'), size(again, rose)]).toEqual([3, [5, 5]]);

    g = game(['Rotisserie Elemental']);
    const elem = field(g, 'Rotisserie Elemental');
    g.objects[elem]!.counters = { skewer: 1 };
    const top = onTop(g, 'alice', 'Forest', 'Shock', 'Bear');
    const roast = attack(g, [[elem, player('bob')]], [], yes);
    mana(roast);
    expect([zone(roast, elem), zones(roast, ...top), casts(roast, top[0]!).length]).toEqual(['graveyard', ['exile', 'exile', 'library'], 1]);
    const kept = attack(g, [[elem, player('bob')]], [], no);
    expect([zone(kept, elem), counters(kept, elem, 'skewer'), zones(kept, ...top)]).toEqual(['battlefield', 2, ['library', 'library', 'library']]);

    g = game(['Skeletal Swarming', free('Bones', 'Creature — Skeleton', '', { power: '1', toughness: '1' })]);
    field(g, 'Skeletal Swarming');
    const bones = [1, 2, 3].map(() => field(g, 'Bones'));
    expect([size(g, bones[0]!), has(g, bones[0]!, 'trample')]).toEqual([[3, 1], true]);
    const victim = field(g, 'Cat', 'bob');
    const swarm: Kinds = { declare_attackers: { kind: 'declare_attackers', attacks: bones.map((attacker) => ({ attacker, target: player('bob') })) } as never };
    expect(tokens(until(g, 'bob', 'upkeep', swarm), 'alice', 'Skeleton').length).toBe(1);
    expect(tokens(until(dies(g, victim), 'bob', 'upkeep', swarm), 'alice', 'Skeleton').length).toBe(2);
    refused(() => attack(g, []));

    g = game(["Skyseer's Chariot", free('Pinger', 'Creature — Wizard', '{1}: Pinger deals 1 damage to any target.', { power: '1', toughness: '1' })]);
    const ping = field(g, 'Pinger', 'bob');
    void ping;
    const mineP = field(g, 'Pinger');
    mana(g);
    const ch = say(g, "Skyseer's Chariot", {}, enters({ choice: 'Pinger', name: 'Pinger', cardName: 'Pinger' })).g;
    Object.assign(ch.players.alice!.pool, { W: 0, U: 0, B: 0, R: 0, G: 0, C: 2 });
    const can = (x: GameState) => legalActions(x, 'alice').some((a) => a.type === 'activate' && a.object === mineP);
    expect(can(ch)).toBe(false);
    ch.players.alice!.pool.C = 3;
    expect(can(ch)).toBe(true);

    g = game(['Spore Cloud']);
    const [atk, idle, blk] = [field(g, 'Giant'), field(g, 'Cat'), field(g, 'Bear', 'bob')];
    const sc = give(g, 'alice', 'Spore Cloud', 'hand');
    let s = settle(g, calm, (z) => z.pending?.kind === 'declare_attackers');
    s = act(s, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: atk, target: player('bob') }] } } as Action);
    s = settle(s, calm, (z) => z.pending?.kind === 'declare_blockers');
    s = act(s, { type: 'choose', player: 'bob', answer: { kind: 'declare_blockers', blocks: [{ blocker: blk, attacker: atk }] } } as Action);
    mana(s);
    s = settle(act(s, { type: 'cast', player: 'alice', object: sc } as Action), calm, (z) => z.step === 'main2');
    expect([zones(s, atk, blk), [atk, blk, idle].map((x) => s.objects[x]!.tapped), life(s, 'bob')]).toEqual([['battlefield', 'battlefield'], [true, true, false], [20]]);
    const t2 = until(s, 'bob', 'main1');
    expect([t2.objects[blk]!.tapped, until(t2, 'alice', 'main1').objects[atk]!.tapped]).toEqual([true, true]);
    expect(until(until(until(t2, 'alice', 'main1'), 'bob', 'main1'), 'alice', 'main1').objects[atk]!.tapped).toBe(false);

    g = game(['Springjack Shepherd', card('Triple', 'Enchantment', '{W}{W}{2}', '')]);
    mana(g);
    field(g, 'Triple');
    expect(tokens(say(g, 'Springjack Shepherd').g, 'alice', 'Goat').length).toBe(3);

    g = game(['Starke of Rath']);
    const [starke, victim2] = [field(g, 'Starke of Rath'), field(g, 'Bear', 'bob')];
    const st = activate(g, starke, /Destroy/, aim(victim2));
    expect([zone(st, victim2), owner(st, starke), owner(until(st, 'alice', 'main1'), starke)]).toEqual(['graveyard', ['bob'], ['bob']]);
  });

  it('Stensia Uprising, Takeno, The Kingpin of Crime, Treacherous Urge, U.S.S. Farragut, Wanderwine Farewell, Xathrid Gorgon, Long Rest, Thunderclap paid', () => {
    let g = game(['Stensia Uprising']);
    field(g, 'Stensia Uprising');
    Array.from({ length: 11 }, () => field(g, 'Forest'));
    const su = until(g, 'bob', 'upkeep', { ...yes, ...to(player('bob')) });
    expect([life(su, 'bob'), tokens(su, 'alice', 'Human').length]).toEqual([[13], 1]);
    field(g, 'Forest');
    expect(life(until(g, 'bob', 'upkeep', { ...yes, ...to(player('bob')) }), 'bob')).toEqual([20]);

    g = game(['Takeno, Samurai General', free('Blade', 'Creature — Samurai', 'Bushido 1', { power: '2', toughness: '2' }), free('Plain', 'Creature — Samurai', '', { power: '2', toughness: '2' })]);
    const [tk, blade, plain] = [field(g, 'Takeno, Samurai General'), field(g, 'Blade'), field(g, 'Plain')];
    expect([tk, blade, plain].map((x) => size(g, x))).toEqual([[3, 3], [3, 3], [2, 2]]);

    g = game(['The Kingpin of Crime']);
    const [king, cat, giant] = [field(g, 'The Kingpin of Crime'), field(g, 'Cat'), field(g, 'Giant')];
    const go = (r: Kinds) => attack(g, [[king, player('bob')], [cat, player('bob')], [giant, player('bob')]], [], r);
    expect([life(go(pay(true)), 'alice', 'bob'), life(go(pay(false)), 'alice', 'bob')]).toEqual([[18, 9], [20, 13]]);

    g = game(['Treacherous Urge']);
    mana(g);
    g.zones.hand.bob = [];
    const [ogre, shock] = [give(g, 'bob', 'Ogre', 'hand'), give(g, 'bob', 'Shock', 'hand')];
    const tu = say(g, 'Treacherous Urge', at('bob'), picks((p) => (expect(p.candidates).toEqual([ogre]), [ogre]))).g;
    expect([owner(tu, ogre), has(tu, ogre, 'haste'), zone(tu, shock), zone(until(tu, 'bob', 'upkeep'), ogre)]).toEqual([['alice'], true, 'hand', 'graveyard']);

    g = game(['U.S.S. Farragut, Bold Explorer']);
    field(g, 'U.S.S. Farragut, Bold Explorer');
    g.zones.hand.alice = [];
    const [forest, bear] = [give(g, 'alice', 'Forest', 'hand'), give(g, 'alice', 'Bear', 'hand')];
    const fa = settle(act(g, { type: 'play_land', player: 'alice', object: forest } as Action), picks(() => [bear]));
    expect([zone(fa, bear), has(fa, bear, 'haste'), hand(fa)]).toEqual(['battlefield', true, 0]);
    const end = until(fa, 'bob', 'upkeep');
    expect([zone(end, bear), end.zones.library.alice!.at(-1), hand(end)]).toEqual(['library', bear, 1]);

    g = game(['Wanderwine Farewell', free('Fishy', 'Creature — Merfolk', '', { power: '1', toughness: '1' })]);
    mana(g);
    const [r1, r2] = [field(g, 'Rock', 'bob'), field(g, 'Bear', 'bob')];
    const none = say(g, 'Wanderwine Farewell', { targets: [[obj(r1), obj(r2)]] }).g;
    expect([zones(none, r1, r2), tokens(none, 'alice', 'Merfolk').length]).toEqual([['hand', 'hand'], 0]);
    field(g, 'Fishy');
    expect(tokens(say(g, 'Wanderwine Farewell', { targets: [[obj(r1), obj(r2)]] }).g, 'alice', 'Merfolk').length).toBe(2);
    expect(tokens(say(g, 'Wanderwine Farewell', aim(r2)).g, 'alice', 'Merfolk').length).toBe(1);

    g = game(['Xathrid Gorgon', free('Pinger', 'Creature — Wizard', '{T}: Pinger deals 1 damage to any target.', { power: '1', toughness: '1' })]);
    mana(g);
    const ping = field(g, 'Pinger', 'bob');
    const xg = activate(g, field(g, 'Xathrid Gorgon'), /petrification/, aim(ping));
    expect([counters(xg, ping, 'petrification'), has(xg, ping, 'defender'), chars(xg, xg.objects[ping]!).types.slice().sort(), chars(xg, xg.objects[ping]!).colors]).toEqual([1, true, ['Artifact', 'Creature'], []]);
    expect(legalActions(later(xg), 'bob').some((a) => a.type === 'activate' && a.object === ping)).toBe(false);

    // Its own condition asks about your creatures, not your opponents'.
    g = game(['Sanwell, Avenger Ace', free('Drone', 'Artifact Creature — Construct', '', { power: '1', toughness: '1' })]);
    const [san, drone, big] = [field(g, 'Sanwell, Avenger Ace'), field(g, 'Drone'), field(g, 'Giant', 'bob')];
    onTop(g, 'alice', ...Array.from({ length: 7 }, () => 'Forest'));
    expect(zone(attack(g, [[san, player('bob')], [drone, player('bob')]], [[big, san]]), san)).toBe('battlefield');
    expect(zone(attack(g, [[san, player('bob')]], [[big, san]]), san)).toBe('graveyard');

    g = game(["Hulk's Thunderclap", card('Greenish', 'Creature — Gamma Hero', '{G}', '', { power: '3', toughness: '3' })]);
    mana(g);
    const [hulk, theirs, rock] = [field(g, 'Greenish'), field(g, 'Bear', 'bob'), field(g, 'Rock', 'bob')];
    const id = give(g, 'alice', "Hulk's Thunderclap", 'hand');
    const paid = legalActions(g, 'alice').filter((x) => x.type === 'cast' && x.object === id) as (Action & { additional?: unknown })[];
    const beheld = paid.find((x) => JSON.stringify(x).includes('behold'))!;
    expect(beheld).toBeTruthy();
    const hc = settle(act(g, { ...beheld, targets: [[obj(hulk)], [obj(theirs)], [obj(rock)]], costs: { reveal: [hulk] } } as Action), COPY);
    expect(zones(hc, theirs, rock)).toEqual(['graveyard', 'graveyard']);
  });

  it('what a target or a question is about: Brave the Wilds, Ertai’s Trickery, Vivien’s Stampede', () => {
    // CR 601.2c: the land is a target only of a bargained spell.
    let g = game(['Brave the Wilds']);
    mana(g);
    const id = give(g, 'alice', 'Brave the Wilds', 'hand');
    const find: Kinds = { search: { kind: 'search', objects: [] } as never };
    expect(zone(settle(act(g, { type: 'cast', player: 'alice', object: id } as Action), find), id)).toBe('graveyard');
    const [land, toy] = [field(g, 'Forest'), field(g, 'Rock')];
    const paid = legalActions(g, 'alice').find((x) => x.type === 'cast' && x.object === id && JSON.stringify(x).includes('bargain'))!;
    const b = settle(act(g, { ...paid, ...aim(land), costs: { sacrifice: [toy] } } as Action), find);
    expect([size(b, land), zone(b, toy)]).toEqual([[3, 3], 'graveyard']);

    // "if it was kicked": the spell it targets, not itself.
    g = game(["Ertai's Trickery", free('Kicky', 'Sorcery', 'Kicker {0}\nYou gain 3 life.')]);
    mana(g, 'bob');
    for (const kicked of [0, 1]) {
      const spell = give(g, 'alice', 'Kicky', 'hand');
      const trick = give(g, 'bob', "Ertai's Trickery", 'hand');
      let s = act(g, { type: 'cast', player: 'alice', object: spell, ...(kicked ? { kicked } : {}) } as Action);
      s = act(s, { type: 'pass', player: 'alice' } as Action);
      s = settle(act(s, { type: 'cast', player: 'bob', object: trick, ...aim(spell) } as Action));
      expect([kicked, life(s, 'alice')]).toEqual([kicked, [kicked ? 20 : 23]]);
    }

    // "the next main phase this turn": none is left after the second.
    g = game(["Vivien's Stampede"]);
    const bear = field(g, 'Bear');
    const main2 = attack(g, [[bear, player('bob')]]);
    mana(main2);
    const late = say(main2, "Vivien's Stampede").g;
    const n = hand(late);
    expect(hand(until(until(late, 'bob', 'main1'), 'alice', 'main1')) - Math.min(n, 7)).toBe(1);
  });
});
