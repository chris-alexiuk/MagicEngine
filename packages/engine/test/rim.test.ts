import { describe, expect, it } from 'vitest';
import { chars, legalActions, viewFor, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle } from './cedh.js';
import { onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at, attack, card, chapter, counters, dies, enters, firsts, game, has, obj, objects, option, owner, refused, say, zones, type P } from './saying.js';
import { calm, field, hand, life, mana, pay, player, size, to, until, wear } from './scenes.js';

const free = (name: string, type: string, text = '', more: object = {}) => card(name, type, '{0}', text, more);
const picks = (f: (p: P, g: GameState) => string[]) => objects((p, g) => (p.candidates.length ? f(p, g) : []));
const first = picks((p) => p.candidates.slice(0, Math.max(1, p.min)));
const none = objects(() => []);
const casts = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a) => (a.type === 'cast' || a.type === 'play_land') && a.object === id);
const uses = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a) => a.type === 'activate' && a.object === id);
const later = (g: GameState, replies: Kinds = {}) => until(g, 'bob', 'main1', replies);
const mine = (g: GameState, replies: Kinds = {}) => until(later(g, replies), 'alice', 'main1', replies);
const upkeep = (g: GameState, replies: Kinds = {}) => until(later(g, replies), 'alice', 'draw', replies);
const no: Kinds = { may: { kind: 'may', yes: false } };
const bob = player('bob');
const now = (g: GameState, id: string) => chars(g, g.objects[id]!);
const yard = (g: GameState, name: string, who = 'alice') => give(g, who, name, 'graveyard');
const pass = (g: GameState, who = g.priority!) => act(g, { type: 'pass', player: who } as Action);
const plus = (g: GameState, id: string, n: number, kind = '+1/+1') => void (g.objects[id]!.counters[kind] = n);
const attacking = (g: GameState, ids: string[], replies: Kinds = {}) => {
  const s = settle(g, replies, (x) => x.pending?.kind === 'declare_attackers');
  return settle(act(s, { type: 'choose', player: s.pending!.player, answer: { kind: 'declare_attackers', attacks: ids.map((attacker) => ({ attacker, target: bob })) } } as Action), replies, (x) => !x.pending && !x.stack.length);
};
/** A creature of a color, a size and a cost. */
const beast = (name: string, type: string, cost = '{0}', more: object = {}) => card(name, `Creature — ${type}`, cost, '', { power: '2', toughness: '2', ...more });

/** Entries 1401 to 1700 of the list by how much cards are played (grammar/rim.ts). */
describe('the list, 1401 to 1700', () => {
  it('sizes: Angry Mob, Arcades Sabboth, Aspect of Wolf, Kirk, Light from Within, Hellkite Hatchling, Burden of Proof, Mishra’s Domination, Armament of Nyx', () => {
    let g = game(['Angry Mob', 'Arcades Sabboth']);
    const mob = field(g, 'Angry Mob');
    give(g, 'bob', 'Forest', 'battlefield');
    expect(size(g, mob)).toEqual([2, 2]);
    g = game(['Angry Mob', 'Arcades Sabboth', free('Bog', 'Land — Swamp')]);
    const [m, dragon, bear] = [field(g, 'Angry Mob'), field(g, 'Arcades Sabboth'), field(g, 'Bear')];
    field(g, 'Bog', 'bob');
    field(g, 'Bog');
    expect([size(g, m), size(g, bear)]).toEqual([[3, 5], [2, 4]]);
    expect(size(later(g, pay(false)), m)).toEqual([2, 4]);
    g.objects[bear]!.tapped = true;
    expect(size(g, bear)).toEqual([2, 2]);
    g.objects[bear]!.tapped = false;
    const a = attacking(g, [bear]);
    expect(size(a, bear)).toEqual([2, 2]);
    void dragon;

    g = game(['Aspect of Wolf']);
    const wolf = field(g, 'Cat');
    for (let i = 0; i < 5; i++) field(g, 'Forest');
    wear(g, 'Aspect of Wolf', wolf);
    expect(size(g, wolf)).toEqual([3, 4]);

    g = game(['Kirk, Man of Action', beast('Healer', 'Human Doctor'), beast('Wright', 'Human Artificer'), free('Ship', 'Artifact Creature — Spacecraft', '', { power: '2', toughness: '2' })]);
    const [kirk, doc, wright, ship, other] = [field(g, 'Kirk, Man of Action'), field(g, 'Healer'), field(g, 'Wright'), field(g, 'Ship'), field(g, 'Bear')];
    expect([kirk, doc, wright, ship, other].map((id) => size(g, id)[0])).toEqual([3, 4, 4, 4, 2]);

    g = game(['Light from Within', beast('Priest', 'Cleric', '{1}{W}{W}'), beast('Hybrid', 'Cleric', '{G/W}')]);
    field(g, 'Light from Within');
    expect(['Priest', 'Hybrid', 'Bear'].map((n) => size(g, field(g, n)))).toEqual([[4, 4], [3, 3], [2, 2]]);

    g = game(['Hellkite Hatchling']);
    mana(g);
    const food = field(g, 'Bear');
    const ate = say(g, 'Hellkite Hatchling', {}, enters({ sacrifice: [food] }));
    expect([has(ate.g, ate.id, 'flying'), size(ate.g, ate.id)]).toEqual([true, [3, 3]]);
    const thin = say(g, 'Hellkite Hatchling', {}, enters({ sacrifice: [] }));
    expect(has(thin.g, thin.id, 'flying')).toBe(false);

    g = game(['Burden of Proof', "Mishra's Domination", 'Armament of Nyx', beast('Sleuth', 'Human Detective'), free('Idol', 'Enchantment Creature — Spirit', '', { power: '2', toughness: '2' })]);
    const [sleuth, thief, foe] = [field(g, 'Sleuth'), field(g, 'Giant', 'bob'), field(g, 'Ogre', 'bob')];
    wear(g, 'Burden of Proof', sleuth);
    wear(g, 'Burden of Proof', thief);
    expect([size(g, sleuth), size(g, thief)]).toEqual([[4, 4], [1, 1]]);
    // It can't block the Detective, and can block the rest.
    const bear2 = field(g, 'Bear');
    refused(() => attack(g, [[sleuth, bob]], [[thief, sleuth]]));
    expect(zone(attack(g, [[bear2, bob]], [[thief, bear2]]), thief)).toBe('graveyard');
    wear(g, "Mishra's Domination", bear2);
    wear(g, "Mishra's Domination", foe);
    expect([size(g, bear2), size(g, foe)]).toEqual([[4, 4], [3, 3]]);
    expect(life(attack(g, [[bear2, bob]], [[foe, bear2]]), 'bob')).toEqual([16]);
    const [idol, plain] = [field(g, 'Idol'), field(g, 'Bear')];
    wear(g, 'Armament of Nyx', idol);
    wear(g, 'Armament of Nyx', plain);
    expect([has(g, idol, 'double_strike'), has(g, plain, 'double_strike'), life(attack(g, [[idol, bob], [plain, bob]]), 'bob')]).toEqual([true, false, [16]]);
  });

  it('what lands and colors are: Lush Growth, Phantasmal Terrain, Mystic Decree, Favor of the Mighty, One with the Stars, Gloom, Cursed Rack', () => {
    let g = game(['Lush Growth', 'Phantasmal Terrain']);
    mana(g);
    const isle = field(g, 'Island');
    wear(g, 'Lush Growth', isle);
    expect(now(g, isle).subtypes.sort()).toEqual(['Forest', 'Mountain', 'Plains']);
    const other = field(g, 'Forest');
    const p = say(g, 'Phantasmal Terrain', aim(other), enters({ choice: 'Swamp' })).g;
    expect(now(p, other).subtypes).toEqual(['Swamp']);
    g = game(['Convincing Mirage']);
    mana(g);
    const tomb = field(g, 'Tomb');
    const cm = say(g, 'Convincing Mirage', aim(tomb), enters({ choice: 'Plains' })).g;
    const taps = settle(act(cm, legalActions(cm, 'alice').find((a) => a.type === 'activate_mana' && a.object === tomb)!)).players.alice!.pool;
    expect([now(cm, tomb).subtypes, taps.W - cm.players.alice!.pool.W, taps.C - cm.players.alice!.pool.C]).toEqual([['Plains'], 1, 0]);

    g = game(['Mystic Decree', free('Swimmer', 'Creature — Merfolk', 'Islandwalk', { power: '1', toughness: '1' }), free('Hiker', 'Creature — Scout', 'Forestwalk\nFlying', { power: '1', toughness: '1' })]);
    const [swim, hike, guard] = [field(g, 'Swimmer'), field(g, 'Hiker'), field(g, 'Giant', 'bob')];
    field(g, 'Island', 'bob');
    refused(() => attack(g, [[swim, bob]], [[guard, swim]]));
    field(g, 'Mystic Decree');
    expect(zone(attack(g, [[swim, bob]], [[guard, swim]]), swim)).toBe('graveyard');
    expect(has(g, hike, 'flying')).toBe(false);
    field(g, 'Forest', 'bob');
    refused(() => attack(g, [[hike, bob]], [[guard, hike]]));

    g = game(['Favor of the Mighty', free('Zap', 'Instant', 'Zap deals 1 damage to target creature.', { colors: ['R'] })]);
    field(g, 'Favor of the Mighty');
    const [big, small] = [field(g, 'Giant'), field(g, 'Bear')];
    refused(() => say(g, 'Zap', aim(big)));
    expect(say(g, 'Zap', aim(small)).g.objects[small]!.damage).toBe(1);

    g = game(['One with the Stars']);
    const star = field(g, 'Bear');
    wear(g, 'One with the Stars', star);
    expect([now(g, star).types, now(g, star).subtypes]).toEqual([['Enchantment'], []]);
    refused(() => attack(g, [[star, bob]]));

    g = game(['Gloom', free('Altar', 'Enchantment', '{1}: You gain 1 life.', { colors: ['W'] }), free('Pit', 'Enchantment', '{1}: You gain 1 life.', { colors: ['B'] }), card('Prayer', 'Sorcery', '{W}', 'You gain 2 life.')]);
    field(g, 'Gloom');
    const [altar, pit, prayer] = [field(g, 'Altar'), field(g, 'Pit'), give(g, 'alice', 'Prayer', 'hand')];
    g.players.alice!.pool.W = 3;
    expect([uses(g, altar).length, uses(g, pit).length, casts(g, prayer).length]).toEqual([0, 1, 0]);
    g.players.alice!.pool.W = 4;
    expect([uses(g, altar).length, casts(g, prayer).length]).toEqual([1, 1]);

    g = game(['Cursed Rack'], { players: 3 });
    mana(g);
    const r = say(g, 'Cursed Rack', {}, enters({ choice: 'bob' })).g;
    for (const who of ['alice', 'bob', 'carol']) while (hand(r, who) < 7) give(r, who, 'Bear', 'hand');
    const round = until(until(until(r, 'bob', 'main1'), 'carol', 'main1'), 'alice', 'main1');
    expect([hand(round, 'bob'), hand(round, 'carol')]).toEqual([4, 7]);
  });

  it('attacking and blocking: Aetherflame Wall, Expedition Lookout, Forgestoker Dragon, Goblin Vandal, Guardian of the Ages, Harsh Justice, Laccolith Rig, Jagged Poppet, Ardent Dustspeaker, Grime Gorger, Whiplash Wordsmith', () => {
    let g = game(['Aetherflame Wall', free('Shade', 'Creature — Shade', 'Shadow', { power: '2', toughness: '2' })]);
    const [shade, wall] = [field(g, 'Shade'), field(g, 'Aetherflame Wall', 'bob')];
    expect(life(attack(g, [[shade, bob]], [[wall, shade]]), 'bob')).toEqual([20]);

    g = game(['Expedition Lookout']);
    const [scout, guard] = [field(g, 'Expedition Lookout'), field(g, 'Bear', 'bob')];
    refused(() => attack(g, [[scout, bob]]));
    for (let i = 0; i < 8; i++) yard(g, 'Forest', 'bob');
    expect(life(attack(g, [[scout, bob]]), 'bob')).toEqual([18]);
    refused(() => attack(g, [[scout, bob]], [[guard, scout]]));

    g = game(['Forgestoker Dragon']);
    const [dragon, ogre] = [field(g, 'Forgestoker Dragon'), field(g, 'Ogre', 'bob')];
    mana(g);
    refused(() => activate(g, dragon, /can't block/, aim(ogre)));
    const f = attacking(g, [dragon]);
    mana(f);
    const hot = activate(f, dragon, /can't block/, aim(ogre));
    expect([hot.objects[ogre]!.damage, hot.effects.some((e) => (e.rules ?? []).includes('cant_block' as never))]).toEqual([1, true]);

    g = game(['Goblin Vandal', free('Flint', 'Land', '{T}: Add {R}.')]);
    const [vandal, rock] = [field(g, 'Goblin Vandal'), field(g, 'Rock', 'bob')];
    field(g, 'Flint');
    const v = attack(g, [[vandal, bob]], [], pay(true));
    expect([zone(v, rock), life(v, 'bob')]).toEqual(['graveyard', [20]]);
    expect(life(attack(g, [[vandal, bob]], [], pay(false)), 'bob')).toEqual([19]);

    g = game(['Guardian of the Ages']);
    const [golem, raider] = [field(g, 'Guardian of the Ages', 'bob'), field(g, 'Cat')];
    const s = attacking(g, [raider]);
    expect([has(s, golem, 'defender'), has(s, golem, 'trample')]).toEqual([false, true]);

    g = game(['Harsh Justice']);
    const [bully, meek] = [field(g, 'Ogre'), field(g, 'Bear')];
    const h = pass(attacking(g, [bully, meek]), 'alice');
    mana(h, 'bob');
    expect(life(until(say(h, 'Harsh Justice', {}, {}, 'hand', 'bob').g, 'alice', 'main2'), 'alice', 'bob')).toEqual([15, 15]);

    g = game(['Laccolith Rig']);
    const [bearer, blocker, prey] = [field(g, 'Ogre'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    wear(g, 'Laccolith Rig', bearer);
    const rig = attack(g, [[bearer, bob]], [[blocker, bearer]], { ...yes, ...to(obj(prey)) });
    expect(zones(rig, prey, blocker, bearer)).toEqual(['graveyard', 'battlefield', 'battlefield']);

    g = game(['Jagged Poppet']);
    const poppet = field(g, 'Jagged Poppet');
    const n = hand(g, 'bob');
    expect(hand(attack(g, [[poppet, bob]], [], firsts), 'bob')).toBe(n);
    g.zones.hand.alice!.length = 0;
    expect(hand(attack(g, [[poppet, bob]], [], firsts), 'bob')).toBe(n - 3);

    g = game(['Ardent Dustspeaker']);
    const minotaur = field(g, 'Ardent Dustspeaker');
    const spell = yard(g, 'Shock');
    yard(g, 'Bear');
    const top = g.zones.library.alice!.slice(0, 2);
    const d = attacking(g, [minotaur], picks((p) => p.candidates.filter((id) => id === spell)));
    expect([zone(d, spell), zones(d, ...top)]).toEqual(['library', ['exile', 'exile']]);
    expect(zones(attacking(g, [minotaur], none), spell, ...top)).toEqual(['graveyard', 'library', 'library']);

    g = game(['Grime Gorger', free('Halo', 'Enchantment')]);
    const gorger = field(g, 'Grime Gorger');
    const eaten = ['Bear', 'Rock', 'Forest', 'Halo', 'Shock'].map((name) => yard(g, name, 'bob'));
    const [own, second] = [yard(g, 'Bear'), yard(g, 'Ogre', 'bob')];
    const go = attacking(g, [gorger], picks((p) => p.candidates.slice(0, 1)));
    expect([zones(go, ...eaten), zones(go, own, second), counters(go, gorger)]).toEqual([['exile', 'exile', 'exile', 'exile', 'exile'], ['graveyard', 'graveyard'], 5]);

    g = game(['Whiplash Wordsmith // Vicious Verse']);
    const smith = field(g, 'Whiplash Wordsmith // Vicious Verse');
    expect(has(g, smith, 'flying')).toBe(false);
    mana(g);
    expect(has(say(g, 'Shock', at('bob')).g, smith, 'flying')).toBe(true);
  });

  it('their turn: Imaginary Threats, Gideon’s Triumph, Festival, Fractured Loyalty, Seizures, Teferi’s Realm, Horn of Plenty, Aura Flux', () => {
    let g = game(['Imaginary Threats', free('Pillow', 'Creature — Wall', '', { power: '0', toughness: '9' })]);
    const [bear, wall] = [field(g, 'Bear', 'bob'), field(g, 'Pillow')];
    void wall;
    let s = pass(later(g), 'bob');
    mana(s);
    s = say(s, 'Imaginary Threats', at('bob')).g;
    refused(() => until(s, 'bob', 'main2'));
    const went = settle(act(settle(s, {}, (x) => x.pending?.kind === 'declare_attackers'), { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [{ attacker: bear, target: player('alice') }] } } as Action), calm, (x) => x.step === 'main2');
    expect(until(until(went, 'alice', 'main1'), 'bob', 'main1').objects[bear]!.tapped).toBe(true);

    g = game(["Gideon's Triumph", card('Gid', 'Legendary Planeswalker — Gideon', '{0}', '+1: You gain 1 life.', { loyalty: '4' })]);
    const [a1, a2, a3] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob'), field(g, 'Cat', 'bob')];
    s = settle(later(g), {}, (x) => x.pending?.kind === 'declare_attackers');
    s = settle(act(s, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [a1, a2].map((attacker) => ({ attacker, target: player('alice') })) } } as Action), calm, (x) => x.step === 'declare_attackers' && !x.pending);
    s = pass(s, 'bob');
    mana(s);
    const one = say(s, "Gideon's Triumph", at('bob'), firsts).g;
    expect(zones(one, a1, a2, a3).filter((z) => z === 'graveyard').length).toBe(1);
    const gid = field(s, 'Gid');
    s.objects[gid]!.counters.loyalty = 4;
    expect(zones(say(s, "Gideon's Triumph", at('bob'), firsts).g, a1, a2, a3)).toEqual(['graveyard', 'graveyard', 'battlefield']);

    g = game(['Festival']);
    mana(g);
    const fest = give(g, 'alice', 'Festival', 'hand');
    expect(casts(g, fest).length).toBe(0);
    const up = pass(until(g, 'bob', 'upkeep'), 'bob');
    mana(up);
    expect(casts(up, fest).length).toBe(1);
    const raider = field(up, 'Bear', 'bob');
    const held = settle(act(up, { ...casts(up, fest)[0]!, autoTap: true } as Action));
    expect(has(held, raider, 'haste')).toBe(false);
    const fight = settle(held, {}, (x) => x.pending?.kind === 'declare_attackers' || x.step === 'main2');
    expect(fight.pending?.kind).toBeUndefined();

    g = game(['Fractured Loyalty', free('Pat', 'Instant', 'Target creature gets +0/+1 until end of turn.')]);
    const prize = field(g, 'Giant', 'bob');
    wear(g, 'Fractured Loyalty', prize);
    const p = say(g, 'Pat', aim(prize)).g;
    expect([owner(p, prize), owner(mine(p), prize)]).toEqual([['alice'], ['alice']]);

    g = game(['Seizures', free('Twist', 'Instant', 'Tap target creature.')]);
    mana(g, 'bob');
    const host = field(g, 'Bear', 'bob');
    wear(g, 'Seizures', host);
    const jolt = (yes_: boolean) => life(say(g, 'Twist', aim(host), pay(yes_)).g, 'bob');
    expect([jolt(true), jolt(false)]).toEqual([[20], [17]]);

    g = game(["Teferi's Realm", free('Halo', 'Enchantment'), free('Charm', 'Enchantment — Aura', 'Enchant creature')]);
    const [realm, halo, cat, rock, token] = [field(g, "Teferi's Realm"), field(g, 'Halo'), field(g, 'Cat', 'bob'), field(g, 'Rock'), field(g, 'Bear')];
    g.objects[token]!.token = true;
    const asked: string[] = [];
    const out = until(g, 'bob', 'draw', option((q) => { asked.push(q.player); return q.options.find((o) => /Creature/.test(o))!; }));
    expect([asked, [realm, halo, cat, rock, token].map((id) => !!out.objects[id]!.phasedOut)]).toEqual([['bob'], [false, false, true, false, false]]);

    g = game(['Horn of Plenty']);
    field(g, 'Horn of Plenty');
    mana(g);
    const h = say(g, 'Insight', {}, pay(true)).g;
    const n = hand(h);
    expect(hand(until(h, 'alice', 'end')) - n).toBe(1);

    g = game(['Aura Flux', free('Halo', 'Enchantment')]);
    const [flux, mineH, theirs] = [field(g, 'Aura Flux'), field(g, 'Halo'), field(g, 'Halo', 'bob')];
    expect(zones(later(g, pay(false)), flux, mineH, theirs)).toEqual(['battlefield', 'battlefield', 'graveyard']);
    expect(zones(mine(g, pay(false)), flux, mineH)).toEqual(['battlefield', 'graveyard']);
  });

  it('hands: Check for Traps, Soul Search, Salt Vampire, Monomania, Noxious Vapors, Tsabo’s Decree, Moonhold, Sawtooth Loon, Carnage Interpreter, Kazandu Stomper', () => {
    const only = (g: GameState, who: string, ...names: string[]) => { g.zones.hand[who]!.length = 0; return names.map((n) => give(g, who, n, 'hand')); };
    let g = game(['Check for Traps', 'Soul Search', 'Salt Vampire']);
    mana(g);
    const [shock, bear, land] = only(g, 'bob', 'Shock', 'Bear', 'Forest');
    const take = (id: string, name = 'Check for Traps') => say(g, name, at('bob'), picks(() => [id])).g;
    expect([zone(take(shock!), shock!), life(take(shock!), 'alice', 'bob'), life(take(bear!), 'alice', 'bob')]).toEqual(['exile', [20, 19], [19, 20]]);
    refused(() => take(land!));
    const [cat] = only(g, 'bob', 'Shock');
    expect(tokens(take(cat!, 'Soul Search'), 'alice', 'Spirit').length).toBe(1);
    const [ogre] = only(g, 'bob', 'Ogre');
    expect(tokens(take(ogre!, 'Soul Search'), 'alice', 'Spirit').length).toBe(0);
    const v = say(g, 'Salt Vampire', {}, { ...to(bob), ...picks(() => [ogre!]) }).g;
    expect([zone(v, ogre!), hand(v, 'bob')]).toEqual(['exile', 1]);
    const v2 = say(g, 'Salt Vampire', {}, { ...to(bob), ...none }).g;
    expect([zone(v2, ogre!), hand(v2, 'bob')]).toEqual(['hand', 1]);

    g = game(['Monomania']);
    mana(g);
    const three = only(g, 'bob', 'Bear', 'Ogre', 'Cat');
    const asked: string[] = [];
    const mono = say(g, 'Monomania', at('bob'), objects((p) => { asked.push(p.player); return [three[1]!]; })).g;
    expect([asked, zones(mono, ...three)]).toEqual([['bob'], ['graveyard', 'hand', 'graveyard']]);

    g = game(['Noxious Vapors', beast('Gold', 'Cat', '{0}', { colors: ['W', 'U'] }), beast('Red', 'Cat', '{0}', { colors: ['R'] }), beast('Red Two', 'Cat', '{0}', { colors: ['R'] }), beast('Grey', 'Cat')]);
    mana(g);
    const kept = only(g, 'bob', 'Gold', 'Red', 'Red Two', 'Grey', 'Forest');
    only(g, 'alice');
    const nox = say(g, 'Noxious Vapors', {}, picks((p) => p.candidates.slice(0, 1))).g;
    expect(zones(nox, ...kept)).toEqual(['hand', 'hand', 'graveyard', 'graveyard', 'hand']);

    g = game(["Tsabo's Decree", beast('Pup', 'Dog'), beast('Hound', 'Dog')]);
    mana(g);
    const held = only(g, 'bob', 'Pup', 'Bear');
    const [d1, b1, ours] = [field(g, 'Hound', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Hound')];
    const dec = say(g, "Tsabo's Decree", at('bob'), { ...none, ...option(() => 'Dog') }).g;
    expect([zones(dec, ...held), zones(dec, d1, b1, ours)]).toEqual([['graveyard', 'hand'], ['graveyard', 'battlefield', 'battlefield']]);

    g = game(['Moonhold']);
    const [forest, tiny] = only(g, 'bob', 'Forest', 'Cat');
    const moon = (color: 'R' | 'W') => {
      const t = pass(later(g), 'bob');
      Object.assign(t.players.alice!.pool, { [color]: 1, C: 2 });
      const b = say(t, 'Moonhold', at('bob')).g;
      b.players.bob!.pool.W = 1;
      return [casts(b, forest!, 'bob').length, casts(b, tiny!, 'bob').length];
    };
    expect([moon('R'), moon('W')]).toEqual([[0, 1], [1, 0]]);

    g = game(['Sawtooth Loon']);
    mana(g);
    const n = hand(g);
    const loon = say(g, 'Sawtooth Loon', {}, first).g;
    expect([hand(loon) - n, zone(loon, loon.zones.library.alice!.at(-1)!)]).toEqual([1, 'library']);

    g = game(['Carnage Interpreter']);
    mana(g);
    const dev = say(g, 'Carnage Interpreter');
    expect([hand(dev.g), tokens(dev.g, 'alice', 'Clue').length, size(dev.g, dev.id)]).toEqual([0, 4, [5, 5]]);

    g = game(['Kazandu Stomper']);
    mana(g);
    const lands = [field(g, 'Forest'), field(g, 'Forest'), field(g, 'Forest')];
    expect(zones(say(g, 'Kazandu Stomper', {}, picks((p) => p.candidates.slice(0, 2))).g, ...lands).filter((z) => z === 'hand').length).toBe(2);
    expect(zones(say(g, 'Kazandu Stomper', {}, none).g, ...lands)).toEqual(['battlefield', 'battlefield', 'battlefield']);
  });

  it('libraries: Advice from the Fae, Bison Whistle, Cerebral Eruption, Petals of Insight, Overgrown Pest, Nightmare Incursion, Sanity Grinding, Sword-Point Diplomacy, Hazoret’s Undying Fury', () => {
    let g = game(['Advice from the Fae'], { players: 3 });
    mana(g);
    const order: Kinds = picks((p) => (p.min > 2 ? p.candidates : p.candidates.slice(0, p.max)));
    const gain = () => { const n = hand(g); return hand(say(g, 'Advice from the Fae', {}, order).g) - n; };
    field(g, 'Bear', 'bob');
    expect(gain()).toBe(1);
    field(g, 'Bear');
    expect(gain()).toBe(1);
    field(g, 'Bear');
    expect(gain()).toBe(2);

    g = game(['Bison Whistle', beast('Buff', 'Bison')]);
    mana(g);
    const whistle = field(g, 'Bison Whistle');
    const blow = (name: string, replies: Kinds) => { const [id] = onTop(g, 'alice', name); return zone(activate(g, whistle, /Bison/, {}, { ...none, ...replies }), id!); };
    expect([blow('Buff', yes), blow('Bear', first), blow('Bear', none), blow('Rock', yes), blow('Rock', no)]).toEqual(['battlefield', 'hand', 'library', 'graveyard', 'library']);
    expect(blow('Buff', { ...no, ...first })).toBe('hand');

    g = game(['Cerebral Eruption']);
    mana(g);
    const [ogre, own] = [field(g, 'Ogre', 'bob'), field(g, 'Bear')];
    onTop(g, 'bob', 'Giant');
    const e = say(g, 'Cerebral Eruption', at('bob'));
    expect([life(e.g, 'bob'), zone(e.g, ogre), e.g.objects[own]!.damage, zone(e.g, e.id)]).toEqual([[15], 'graveyard', 0, 'graveyard']);
    onTop(g, 'bob', 'Forest');
    const e2 = say(g, 'Cerebral Eruption', at('bob'));
    expect([life(e2.g, 'bob'), zone(e2.g, e2.id)]).toEqual([[20], 'hand']);

    g = game(['Petals of Insight']);
    mana(g);
    const top = onTop(g, 'alice', 'Rock', 'Bear', 'Cat');
    const all_ = picks((p) => p.candidates);
    const down = say(g, 'Petals of Insight', {}, { ...all_, ...yes });
    expect([zone(down.g, down.id), down.g.zones.library.alice!.slice(-3).sort()]).toEqual(['hand', [...top].sort()]);
    const drawn = say(g, 'Petals of Insight', {}, { ...all_, ...no });
    expect([zone(drawn.g, drawn.id), zones(drawn.g, ...top)]).toEqual(['graveyard', ['hand', 'hand', 'hand']]);

    g = game(['Overgrown Pest', 'Invasion of Pyrulea // Gargantuan Slabhorn']);
    mana(g);
    const seen: number[] = [];
    onTop(g, 'alice', 'Forest', 'Bear', 'Invasion of Pyrulea // Gargantuan Slabhorn', 'Rock', 'Cat');
    say(g, 'Overgrown Pest', {}, { ...yes, ...objects((p) => { seen.push(p.candidates.length); return p.candidates.slice(0, 1); }) });
    expect(seen[0]).toBe(2);

    g = game(['Nightmare Incursion', free('Bog', 'Land — Swamp')]);
    mana(g);
    field(g, 'Bog');
    field(g, 'Bog');
    const lib = g.zones.library.bob!;
    const want = [lib[3]!, lib[5]!];
    expect(zones(say(g, 'Nightmare Incursion', at('bob'), { search: { kind: 'search', objects: want } as never }).g, ...want)).toEqual(['exile', 'exile']);
    refused(() => say(g, 'Nightmare Incursion', at('bob'), { search: { kind: 'search', objects: [...want, lib[6]!] } as never }));

    g = game(['Sanity Grinding', beast('Blue', 'Cat', '{U}{U}'), beast('Mixed', 'Cat', '{U/R}{1}')]);
    mana(g);
    onTop(g, 'alice', 'Blue', 'Mixed', 'Bear', 'Blue', 'Rock', 'Rock', 'Rock', 'Rock', 'Rock', 'Rock', 'Blue');
    const had = g.zones.library.bob!.length;
    expect(had - say(g, 'Sanity Grinding', at('bob'), all_).g.zones.library.bob!.length).toBe(5);

    g = game(['Sword-Point Diplomacy'], { players: 3 });
    mana(g);
    const deal = onTop(g, 'alice', 'Rock', 'Bear', 'Cat');
    const asks: string[] = [];
    let i = 0;
    const sword = say(g, 'Sword-Point Diplomacy', {}, { pay: (p) => { asks.push(p.player as string); return { kind: 'pay', pay: i++ === 1 } as never; } }).g;
    expect([zones(sword, ...deal), life(sword, 'bob', 'carol'), asks]).toEqual([['exile', 'hand', 'hand'], [20, 17], ['bob', 'carol', 'bob', 'carol', 'bob', 'carol']]);

    g = game(["Hazoret's Undying Fury"]);
    mana(g);
    const forest = field(g, 'Forest');
    g.objects[forest]!.tapped = true;
    const fury = say(g, "Hazoret's Undying Fury", {}, { cast_free: { kind: 'cast_free', cast: false } as never, ...none });
    expect([fury.g.zones.exile.length, mine(fury.g).objects[forest]!.tapped]).toEqual([4, true]);
  });

  it('graveyards: Anurid Scavenger, Arashin Sovereign, Grim Captain’s Call, Ichorid, Relive the Past, Sheoldred’s Restoration, Soldevi Digger, Specter of Mortality, Shadows’ Verdict, Watchers of the Dead, Voracious Brood, Vengeful Rebirth, Mister Immortal, Invasive Surgery', () => {
    let g = game(['Anurid Scavenger']);
    const frog = field(g, 'Anurid Scavenger');
    expect(zone(upkeep(g), frog)).toBe('graveyard');
    const dead = yard(g, 'Bear');
    const kept = upkeep(g, { ...pay(true), ...first });
    expect([zone(kept, frog), kept.zones.library.alice!.includes(dead)]).toEqual(['battlefield', true]);

    g = game(['Arashin Sovereign']);
    const dragon = field(g, 'Arashin Sovereign');
    const where = (says: RegExp) => dies(g, dragon, { ...yes, ...option((p) => p.options.find((o) => says.test(o))!) }).zones.library.alice!;
    expect([where(/[Tt]op/)[0], where(/[Bb]ottom/).at(-1)]).toEqual([dragon, dragon]);

    g = game(["Grim Captain's Call", beast('Jack', 'Human Pirate'), beast('Vlad', 'Vampire'), beast('Rex', 'Dinosaur')]);
    mana(g);
    const four = ['Jack', 'Vlad', 'Rex', 'Bear'].map((n) => yard(g, n));
    expect(zones(say(g, "Grim Captain's Call").g, ...four)).toEqual(['hand', 'hand', 'hand', 'graveyard']);

    g = game(['Ichorid', beast('Rat', 'Rat', '{B}')]);
    const [horror, rat, bear] = [yard(g, 'Ichorid'), yard(g, 'Rat'), yard(g, 'Bear')];
    const up = upkeep(g, picks((p) => p.candidates.slice(0, 1)));
    expect(zones(up, horror, rat, bear)).toEqual(['battlefield', 'exile', 'graveyard']);
    expect(zones(upkeep(g, none), horror, rat)).toEqual(['graveyard', 'graveyard']);

    g = game(['Relive the Past', free('Halo', 'Enchantment')]);
    mana(g);
    const [rock, forest, halo] = [yard(g, 'Rock'), yard(g, 'Forest'), yard(g, 'Halo')];
    const r = say(g, 'Relive the Past', { targets: [[obj(rock)], [obj(forest)], [obj(halo)]] }).g;
    expect([zones(r, rock, forest, halo), [rock, forest, halo].map((id) => size(r, id)), now(r, forest).types.sort(), now(r, rock).subtypes]).toEqual([['battlefield', 'battlefield', 'battlefield'], [[5, 5], [5, 5], [5, 5]], ['Creature', 'Land'], ['Elemental']]);
    expect(zones(say(g, 'Relive the Past', { targets: [[], [obj(forest)], []] }).g, rock, forest)).toEqual(['graveyard', 'battlefield']);

    g = game(["Sheoldred's Restoration"]);
    mana(g);
    const giant = yard(g, 'Giant');
    const back = (more: object) => { const s = say(g, "Sheoldred's Restoration", { ...aim(giant), ...more }); return [zone(s.g, giant), life(s.g, 'alice')[0], zone(s.g, s.id)]; };
    expect([back({}), back({ kicked: 1 })]).toEqual([['battlefield', 15, 'exile'], ['battlefield', 25, 'exile']]);

    g = game(['Soldevi Digger']);
    mana(g);
    const digger = field(g, 'Soldevi Digger');
    const [low, high] = [yard(g, 'Bear'), yard(g, 'Ogre')];
    const dug = activate(g, digger, /top card of your graveyard/);
    expect([zones(dug, low, high).sort(), [low, high].includes(dug.zones.library.alice!.at(-1)!)]).toEqual([['graveyard', 'library'], true]);

    g = game(['Specter of Mortality']);
    mana(g);
    const [d1, d2] = [yard(g, 'Bear'), yard(g, 'Cat')];
    const [ours, theirs] = [field(g, 'Giant'), field(g, 'Bear', 'bob')];
    const spec = say(g, 'Specter of Mortality', {}, picks((p) => p.candidates));
    expect([zones(spec.g, d1, d2, theirs), size(spec.g, ours), size(spec.g, spec.id)]).toEqual([['exile', 'exile', 'graveyard'], [3, 3], [3, 3]]);
    expect(size(say(g, 'Specter of Mortality', {}, none).g, ours)).toEqual([5, 5]);

    g = game(["Shadows' Verdict"]);
    mana(g);
    const ids = [field(g, 'Bear', 'bob'), field(g, 'Giant'), yard(g, 'Cat', 'bob'), yard(g, 'Giant'), yard(g, 'Rock')];
    expect(zones(say(g, "Shadows' Verdict").g, ...ids)).toEqual(['exile', 'battlefield', 'exile', 'graveyard', 'graveyard']);

    g = game(['Watchers of the Dead'], { players: 3 });
    const cat = field(g, 'Watchers of the Dead');
    const pile = ['Bear', 'Ogre', 'Rock', 'Cat'].map((n) => yard(g, n, 'bob'));
    const mineY = yard(g, 'Bear');
    const w = activate(g, cat, /chooses two/, {}, picks((p) => [pile[1]!, pile[3]!].filter((x) => p.candidates.includes(x))));
    expect([zones(w, ...pile), zone(w, mineY)]).toEqual([['exile', 'graveyard', 'exile', 'graveyard'], 'graveyard']);

    g = game(['Voracious Brood', free('Reap', 'Sorcery', 'Mill three cards.'), free('Doom', 'Sorcery', 'Destroy all creatures.')]);
    const brood = field(g, 'Voracious Brood');
    onTop(g, 'alice', 'Bear', 'Rock', 'Ogre');
    expect(counters(say(g, 'Reap').g, brood)).toBe(2);

    g = game(['Vengeful Rebirth']);
    mana(g);
    const [five, isle] = [yard(g, 'Giant'), yard(g, 'Forest')];
    const reb = (id: string) => { const s = say(g, 'Vengeful Rebirth', { targets: [[obj(id)], [bob]] }).g; return [zone(s, id), life(s, 'bob')[0]]; };
    expect([reb(five), reb(isle)]).toEqual([['hand', 15], ['hand', 20]]);

    g = game(['Mister Immortal']);
    mana(g);
    for (const from of ['graveyard', 'exile'] as const) {
      const id = give(g, 'alice', 'Mister Immortal', from);
      const s = settle(act(g, uses(g, id)[0]! as Action));
      expect([uses(g, id).length, zone(s, id), s.objects[id]!.tapped]).toEqual([1, 'battlefield', true]);
    }

    g = game(['Invasive Surgery', card('Study', 'Sorcery', '{0}', 'Draw a card.')]);
    mana(g, 'bob');
    const twin = give(g, 'alice', 'Study', 'library');
    const cast = () => { const s = pass(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Study', 'hand') } as Action), 'alice'); return say(s, 'Invasive Surgery', aim((s.stack[0] as { object: string }).object), { ...picks((p) => p.candidates), search: (p) => ({ kind: 'search', objects: (p as unknown as { candidates: string[] }).candidates }) as never }, 'hand', 'bob').g; };
    expect(zone(cast(), twin)).toBe('library');
    for (const n of ['Bear', 'Rock', 'Forest', 'Shock']) yard(g, n, 'bob');
    expect(zone(cast(), twin)).toBe('exile');
  });

  it('Clergy of the Holy Nimbus, Knights of Thorn; Quash finds the cards of whoever controlled the spell', () => {
    let g = game(['Clergy of the Holy Nimbus', free('Doom', 'Sorcery', 'Destroy all creatures.')]);
    mana(g, 'bob');
    const clergy = field(g, 'Clergy of the Holy Nimbus');
    const once = say(g, 'Doom').g;
    expect([zone(once, clergy), once.objects[clergy]!.tapped, uses(g, clergy).length]).toEqual(['battlefield', true, 0]);
    const held = pass(g, 'alice');
    const spent = settle(act(held, uses(held, clergy, 'bob')[0]! as Action), {}, (x) => !x.stack.length);
    expect(zone(say(spent, 'Doom').g, clergy)).toBe('graveyard');

    g = game(['Knights of Thorn', free('Zap', 'Instant', 'Zap deals 1 damage to target creature.', { colors: ['R'] })]);
    const thorn = field(g, 'Knights of Thorn');
    refused(() => say(g, 'Zap', aim(thorn)));
    expect(has(g, thorn, 'banding')).toBe(true);

    g = game(['Quash', card('Study', 'Sorcery', '{0}', 'Draw a card.')]);
    mana(g, 'bob');
    const [hers, his] = [give(g, 'alice', 'Study', 'library'), give(g, 'bob', 'Study', 'library')];
    const spell = give(g, 'alice', 'Study', 'hand');
    const s = pass(act(g, { type: 'cast', player: 'alice', object: spell } as Action), 'alice');
    expect(zones(say(s, 'Quash', aim(spell), {}, 'hand', 'bob').g, hers, his)).toEqual(['exile', 'library']);
  });

  it('two targets that have to go together, and don’t: the ability goes away (CR 603.3d; Daring Thief)', () => {
    const g = game(['Daring Thief']);
    const [thief, isle] = [field(g, 'Daring Thief'), field(g, 'Forest', 'bob')];
    g.objects[thief]!.tapped = true;
    const s = settle(until(g, 'bob', 'main1'), calm, (x) => x.active === 'alice' && x.step === 'draw');
    expect(owner(s, thief, isle)).toEqual(['alice', 'bob']);
  });

  it('asked about one card of the library after the other: which ones is not for others to know (Moonlight Bargain)', () => {
    const g = game(['Moonlight Bargain']);
    mana(g);
    const top = onTop(g, 'alice', 'Bear', 'Ogre', 'Cat', 'Rock', 'Shock');
    const asked: string[] = [];
    const s = say(g, 'Moonlight Bargain', {}, {
      pay: (p, now) => {
        asked.push((p as unknown as { text: string }).text);
        const there = top.filter((id) => now.objects[id]!.zone === 'library');
        expect(there.some((id) => JSON.stringify(viewFor(now, 'bob')).includes(`"${id}"`))).toBe(false);
        return { kind: 'pay', pay: asked.length < 3 } as never;
      },
    });
    expect([asked[0], zones(s.g, ...top), life(s.g, 'alice')]).toEqual(["Bear: pay 2 life, or else: put it into its owner's graveyard", ['hand', 'hand', 'graveyard', 'graveyard', 'graveyard'], [16]]);
  });

  it('counters and damage: Daghatar, Eye of Doom, Heartmender, Hunted Nightmare, Imminent Doom, Plague Boiler, Powder Keg, Concussive Bolt, Cone of Flame, Lava Blister, Graceful Takedown, Snarl Song, Historian’s Wisdom', () => {
    let g = game(['Daghatar the Adamant']);
    mana(g);
    const [dag, cat] = [field(g, 'Daghatar the Adamant'), field(g, 'Cat')];
    plus(g, dag, 4);
    const d = activate(g, dag, /Move a/, { targets: [[obj(dag)], [obj(cat)]] });
    expect([counters(d, dag), counters(d, cat)]).toEqual([3, 1]);
    refused(() => activate(g, dag, /Move a/, { targets: [[obj(cat)], [obj(cat)]] }));

    g = game(['Eye of Doom']);
    mana(g);
    const [bear, ogre, forest] = [field(g, 'Bear'), field(g, 'Ogre', 'bob'), field(g, 'Forest', 'bob')];
    const eye = say(g, 'Eye of Doom', {}, objects((p) => [p.player === 'alice' ? ogre : bear]));
    eye.g.objects[eye.id]!.sick = false;
    mana(eye.g);
    expect(zones(activate(eye.g, eye.id, /doom counter/), bear, ogre, forest)).toEqual(['graveyard', 'graveyard', 'battlefield']);

    g = game(['Heartmender']);
    field(g, 'Heartmender');
    const [weak, foe] = [field(g, 'Giant'), field(g, 'Giant', 'bob')];
    for (const id of [weak, foe]) plus(g, id, 2, '-1/-1');
    const m = upkeep(g);
    expect([counters(m, weak, '-1/-1'), counters(m, foe, '-1/-1')]).toEqual([1, 2]);

    g = game(['Hunted Nightmare']);
    mana(g);
    const [t1, t2] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob')];
    const asked: string[] = [];
    const h = say(g, 'Hunted Nightmare', {}, { ...to(bob), ...objects((p) => { asked.push(p.player); return [t2]; }) }).g;
    expect([asked, has(h, t2, 'deathtouch'), has(h, t1, 'deathtouch')]).toEqual([['bob'], true, false]);

    g = game(['Imminent Doom', card('One', 'Sorcery', '{1}', 'You gain 1 life.'), card('Two', 'Sorcery', '{2}', 'You gain 1 life.')]);
    mana(g);
    const doom = field(g, 'Imminent Doom');
    plus(g, doom, 1, 'doom');
    const once = say(g, 'One', {}, to(bob)).g;
    expect([life(once, 'bob'), counters(once, doom, 'doom')]).toEqual([[19], 2]);
    const twice = say(once, 'Two', {}, to(bob)).g;
    expect([life(twice, 'bob'), counters(twice, doom, 'doom'), life(say(once, 'One', {}, to(bob)).g, 'bob')]).toEqual([[17], 3, [19]]);

    g = game(['Plague Boiler', 'Powder Keg']);
    mana(g);
    const [boiler, keg] = [field(g, 'Plague Boiler'), field(g, 'Powder Keg')];
    plus(g, boiler, 1, 'plague');
    const turn = (says: RegExp) => counters(activate(g, boiler, /plague counter/, {}, option((p) => p.options.find((o) => says.test(o))!)), boiler, 'plague');
    expect([turn(/Put/), turn(/Remove/)]).toEqual([2, 0]);
    plus(g, keg, 2, 'fuse');
    const [two, rock, three] = [field(g, 'Bear'), field(g, 'Rock'), field(g, 'Ogre')];
    expect(zones(activate(g, keg, /Destroy each/), two, rock, three)).toEqual(['graveyard', 'graveyard', 'battlefield']);

    g = game(['Concussive Bolt']);
    mana(g);
    const [guard, runner] = [field(g, 'Bear', 'bob'), field(g, 'Cat')];
    const bolt = () => { const s = say(g, 'Concussive Bolt', at('bob')).g; expect(life(s, 'bob')).toEqual([16]); return life(attack(s, [[runner, bob]], [[guard, runner]]), 'bob'); };
    expect(bolt()).toEqual([16]);
    for (let i = 0; i < 3; i++) field(g, 'Rock');
    expect(bolt()).toEqual([15]);

    g = game(['Cone of Flame']);
    mana(g);
    const [x, y] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob')];
    const cone = say(g, 'Cone of Flame', { targets: [[bob], [obj(x)], [obj(y)]] }).g;
    expect([life(cone, 'bob'), zones(cone, x, y)]).toEqual([[19], ['graveyard', 'graveyard']]);
    refused(() => say(g, 'Cone of Flame', { targets: [[bob], [obj(x)], [obj(x)]] }));
    refused(() => say(g, 'Cone of Flame', { targets: [[bob], [obj(x)], [bob]] }));

    g = game(['Lava Blister', free('Cave', 'Land')]);
    mana(g);
    const cave = field(g, 'Cave', 'bob');
    const blister = (yes_: boolean) => { const s = say(g, 'Lava Blister', aim(cave), { ...pay(yes_), may: { kind: 'may', yes: yes_ } }).g; return [zone(s, cave), life(s, 'bob')[0]]; };
    expect([blister(true), blister(false)]).toEqual([['battlefield', 14], ['graveyard', 20]]);
    refused(() => say(g, 'Lava Blister', aim(field(g, 'Forest', 'bob'))));

    g = game(['Graceful Takedown', free('Halo', 'Enchantment — Aura', 'Enchant creature')]);
    mana(g);
    const [e1, e2, p1, p2, big] = [field(g, 'Cat'), field(g, 'Cat'), field(g, 'Bear'), field(g, 'Bear'), field(g, 'Giant', 'bob')];
    wear(g, 'Halo', e1);
    wear(g, 'Halo', e2);
    expect(say(g, 'Graceful Takedown', { targets: [[obj(e1), obj(e2)], [obj(p1)], [obj(big)]] }).g.objects[big]!.damage).toBe(4);
    refused(() => say(g, 'Graceful Takedown', { targets: [[obj(p2)], [obj(p1)], [obj(big)]] }));

    g = game(['Snarl Song']);
    Object.assign(g.players.alice!.pool, { G: 2, U: 1, R: 1, C: 2 });
    const song = say(g, 'Snarl Song').g;
    expect([tokens(song, 'alice', 'Fractal').map((id) => size(song, id)), life(song, 'alice')]).toEqual([[[3, 3], [3, 3]], [23]]);

    g = game(["Historian's Wisdom"]);
    mana(g);
    const [top, low, rock2] = [field(g, 'Giant', 'bob'), field(g, 'Bear'), field(g, 'Rock')];
    const reads = (id: string) => { const n = hand(g); return hand(say(g, "Historian's Wisdom", aim(id)).g) - n; };
    expect([reads(top), reads(low), reads(rock2)]).toEqual([1, 0, 0]);
  });

  it('control, exile and the rest: Skyfire Kirin, Celestial Kirin, Clash of Elements, Telim’Tor’s Edict, Unification, Vortex Elemental, Witch Engine, the Wormfangs, Global Ruin, Breaking Wave, Goblin Flectomancer, Psychic Pickpocket, Riding the Dilu Horse, Greensleeves', () => {
    const PRAYER = card('Prayer', 'Instant — Arcane', '{2}', 'You gain 1 life.');
    let g = game(['Skyfire Kirin', 'Celestial Kirin', PRAYER]);
    mana(g);
    const kirin = field(g, 'Skyfire Kirin');
    const [two, five] = [field(g, 'Bear', 'bob'), field(g, 'Giant', 'bob')];
    const sky = say(g, 'Prayer', {}, { ...yes, ...to(obj(two)) }).g;
    expect([owner(sky, two, five), owner(later(sky), two), zone(sky, kirin)]).toEqual([['alice', 'bob'], ['bob'], 'battlefield']);
    g = game(['Celestial Kirin', PRAYER]);
    mana(g);
    field(g, 'Celestial Kirin');
    const ids = [field(g, 'Bear', 'bob'), field(g, 'Rock'), field(g, 'Giant', 'bob'), field(g, 'Forest')];
    expect(zones(say(g, 'Prayer').g, ...ids)).toEqual(['graveyard', 'graveyard', 'battlefield', 'battlefield']);

    g = game(['Clash of Elements']);
    mana(g);
    const target = field(g, 'Bear', 'bob');
    const asked: string[] = [];
    const clash = (yes_: boolean) => { const s = say(g, 'Clash of Elements', aim(target), { may: (p) => { asked.push(p.player); return { kind: 'may', yes: yes_ } as never; } }).g; const lib = s.zones.library.bob!; return [lib[0] === target, lib.at(-1) === target, life(s, 'bob')[0]]; };
    expect([clash(true), clash(false), asked]).toEqual([[true, false, 18], [false, true, 20], ['bob', 'bob']]);

    g = game(["Telim'Tor's Edict"]);
    mana(g);
    const [mineO, theirs] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    g.objects[mineO]!.controller = 'bob';
    g.objects[mineO]!.baseController = 'bob';
    const ed = say(g, "Telim'Tor's Edict", aim(mineO)).g;
    expect([zone(ed, mineO), hand(until(ed, 'bob', 'draw')) - hand(ed)]).toEqual(['exile', 1]);
    refused(() => say(g, "Telim'Tor's Edict", aim(theirs)));

    g = game(['Unification']);
    const gone = field(g, 'Giant', 'bob');
    const n = hand(g, 'bob');
    const saga = field(g, 'Unification');
    g.objects[saga]!.counters.lore = 0;
    const u = chapter(g, 'Unification', 1, { ...to(obj(gone)), ...no }).g;
    expect(['library', 'hand'].includes(zone(u, gone)!)).toBe(true);
    void n;

    g = game(['Vortex Elemental']);
    const [vortex, attacker, other] = [field(g, 'Vortex Elemental', 'bob'), field(g, 'Giant'), field(g, 'Bear')];
    let s = attacking(g, [attacker, other]);
    s = settle(s, { declare_blockers: { kind: 'declare_blockers', blocks: [{ blocker: vortex, attacker }] } }, (x) => x.step === 'declare_blockers' && !x.pending);
    mana(s, 'bob');
    s = activate(pass(s, 'alice'), vortex, /blocked by it/, {}, {}, 'bob');
    expect(zones(s, vortex, attacker, other)).toEqual(['library', 'library', 'battlefield']);

    g = game(['Witch Engine']);
    const engine = field(g, 'Witch Engine');
    const w = activate(g, engine, /gains control/, at('bob'));
    expect([w.players.alice!.pool.B, owner(w, engine), owner(mine(w), engine)]).toEqual([4, ['bob'], ['bob']]);

    g = game(['Wormfang Crab', 'Wormfang Drake', 'Wormfang Newt', 'Wormfang Turtle']);
    mana(g);
    const [bear, forest] = [field(g, 'Bear'), field(g, 'Forest')];
    for (const [name, lost, reply] of [['Wormfang Crab', bear, objects((p) => (expect(p.player).toBe('bob'), [bear]))], ['Wormfang Drake', bear, { ...pay(true), ...yes, ...first }], ['Wormfang Newt', forest, first], ['Wormfang Turtle', forest, first]] as [string, string, Kinds][]) {
      const c = say(g, name, {}, reply);
      expect([name, zone(c.g, lost), zone(c.g, c.id)]).toEqual([name, 'exile', 'battlefield']);
      expect([name, zone(dies(c.g, c.id), lost)]).toEqual([name, 'battlefield']);
    }
    const drake = say(g, 'Wormfang Drake', {}, { ...pay(false), ...no });
    expect(zones(drake.g, drake.id, bear)).toEqual(['graveyard', 'battlefield']);

    g = game(['Global Ruin']);
    mana(g);
    const lands = ['Forest', 'Forest', 'Island', 'Tomb'].map((l) => field(g, l));
    const ruin = say(g, 'Global Ruin', {}, first).g;
    expect([zones(ruin, ...lands).filter((z) => z === 'battlefield').length, zone(ruin, lands[2]!), zone(ruin, lands[3]!)]).toEqual([2, 'battlefield', 'graveyard']);

    g = game(['Breaking Wave']);
    mana(g);
    const [up, down] = [field(g, 'Bear'), field(g, 'Ogre', 'bob')];
    g.objects[down]!.tapped = true;
    const wave = say(g, 'Breaking Wave').g;
    expect([wave.objects[up]!.tapped, wave.objects[down]!.tapped]).toEqual([true, false]);

    g = game(['Goblin Flectomancer']);
    mana(g, 'bob');
    const [mancer, mark] = [field(g, 'Goblin Flectomancer'), field(g, 'Bear', 'bob')];
    const shock = give(g, 'bob', 'Shock', 'hand');
    const held = pass(act(pass(g, 'alice'), { type: 'cast', player: 'bob', object: shock, targets: [[player('alice')]], autoTap: true } as Action), 'bob');
    const flect = activate(held, mancer, /change the targets/, aim(shock), { ...yes, copy_targets: { kind: 'copy_targets', targets: [[obj(mark)]] } as never, ...to(obj(mark)) });
    expect([life(flect, 'alice'), zone(flect, mark)]).toEqual([[20], 'graveyard']);

    g = game(['Psychic Pickpocket']);
    mana(g);
    const stolen = field(g, 'Giant', 'bob');
    expect(zone(say(g, 'Psychic Pickpocket', {}, { ...firsts, ...to(obj(stolen)) }).g, stolen)).toBe('hand');

    g = game(['Riding the Dilu Horse']);
    mana(g);
    const rider = field(g, 'Bear');
    const ride = mine(say(g, 'Riding the Dilu Horse', aim(rider)).g);
    expect([size(ride, rider), has(ride, rider, 'horsemanship')]).toEqual([[4, 4], true]);

    g = game(['Greensleeves', 'Mistform Sliver', 'Riftmarked Knight']);
    mana(g);
    const maro = field(g, 'Greensleeves');
    g.objects[maro]!.counters.loyalty = 5;
    const badger = activate(g, maro, /Badger/);
    expect(tokens(badger, 'alice', 'Giant Badger').map((id) => [size(badger, id), now(badger, id).colors])).toEqual([[[2, 2], ['G']]]);
    const sliver = field(g, 'Mistform Sliver');
    const form = settle(act(g, uses(g, sliver)[0]! as Action), option(() => 'Goblin'));
    expect(now(form, sliver).subtypes.sort()).toEqual(['Goblin', 'Illusion', 'Sliver']);
    const knight = field(g, 'Riftmarked Knight');
    expect([has(g, knight, 'flanking'), has(g, knight, 'protection')]).toEqual([true, true]);
    const h = game(['Igneous Pouncer', 'Pale Recluse', 'Sanctum Plowbeast']);
    mana(h);
    expect(['Igneous Pouncer', 'Pale Recluse', 'Sanctum Plowbeast'].map((name) => uses(h, give(h, 'alice', name, 'hand')).length)).toEqual([2, 2, 2]);
  });
});
