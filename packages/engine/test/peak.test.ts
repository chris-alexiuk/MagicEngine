import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give } from './helpers.js';
import { lands, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at, attack, counters, dies, firsts, game, has, obj, option, owner, refused, say, zones } from './saying.js';
import { attacking, beast, blocking, bob, every, first, free, later, mine, no, none, now, onto, pass, picks, plus, SHARE, these, upkeep, uses, useIts, yard } from './turns.js';
import { calm, field, hand, life, mana, pay, player, size, until, wear } from './scenes.js';

const alice = player('alice');
const choice = (word: RegExp) => option((p) => p.options.find((o) => word.test(o))!);
const toss = (...ids: string[]): Kinds => ({ discard: { kind: 'discard', objects: ids } as never });

/** The list by how much cards are played, entries 1701 to 2288: the cards from Q to Z (grammar/peak.ts). */
describe('regenerated this way (CR 701.19)', () => {
  it('Matopi Golem, Skeleton Scavengers: once for each shield, and only for these', () => {
    const g = game(['Matopi Golem', 'Skeleton Scavengers', free('Mend', 'Instant', 'Regenerate target creature.')]);
    mana(g);
    const golem = field(g, 'Matopi Golem');
    const once = dies(activate(g, golem, /Regenerate/), golem);
    expect([zone(once, golem), counters(once, golem, '-1/-1'), once.objects[golem]!.tapped]).toEqual(['battlefield', 1, true]);
    const twice = activate(activate(g, golem, /Regenerate/), golem, /Regenerate/);
    const one = dies(twice, golem);
    const two = dies(one, golem);
    expect([counters(one, golem, '-1/-1'), counters(two, golem, '-1/-1'), zone(dies(two, golem), golem)]).toEqual([1, 2, 'graveyard']);
    const plain = dies(say(g, 'Mend', aim(golem)).g, golem);
    expect([zone(plain, golem), counters(plain, golem, '-1/-1')]).toEqual(['battlefield', 0]);
    expect(zone(dies(later(activate(g, golem, /Regenerate/)), golem), golem)).toBe('graveyard');

    const made = say(g, 'Skeleton Scavengers');
    plus(made.g, made.id, 3);
    made.g.players.alice!.pool = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 5 } as never;
    const paid = activate(made.g, made.id, /Regenerate/);
    expect(paid.players.alice!.pool.C).toBe(2);
    expect(uses(paid, made.id)).toEqual([]);
    expect(size(dies(paid, made.id), made.id)).toEqual([4, 4]);
  });

  it('Soldevi Sentry, Debt of Loyalty', () => {
    const g = game(['Soldevi Sentry', 'Debt of Loyalty']);
    mana(g);
    const [sentry, ogre] = [field(g, 'Soldevi Sentry'), field(g, 'Ogre', 'bob')];
    const s = dies(activate(g, sentry, /Regenerate/, at('bob')), sentry, yes);
    expect([zone(s, sentry), hand(s, 'bob') - hand(g, 'bob')]).toEqual(['battlefield', 1]);
    const held = say(g, 'Debt of Loyalty', aim(ogre)).g;
    expect([owner(held, ogre), owner(dies(held, ogre), ogre)]).toEqual([['bob'], ['alice']]);
  });
});

describe('until it leaves, or is no longer yours', () => {
  it('Khârn the Betrayer: he goes over to them, and you draw two', () => {
    const g = game(['Khârn the Betrayer']);
    mana(g);
    const kharn = field(g, 'Khârn the Betrayer');
    const held = hand(g);
    const s = say(g, 'Pain', aim(kharn)).g;
    expect([owner(s, kharn), s.objects[kharn]!.damage, hand(s) - held]).toEqual([['bob'], 0, 2]);
    const before = hand(g);
    expect(hand(dies(g, kharn)) - before).toBe(2);

    const many = game(['Khârn the Betrayer'], { players: 3 });
    mana(many);
    const wild = field(many, 'Khârn the Betrayer');
    const asked: string[][] = [];
    const over = say(many, 'Pain', aim(wild), option((p) => (asked.push(p.options), p.options.find((o) => /carol/i.test(o))!))).g;
    expect([asked.length, asked[0]!.length, owner(over, wild)]).toEqual([1, 2, ['carol']]);
  });

  it('Gustha’s Scepter, Duplicity: what they hold is lost with them', () => {
    const g = game(["Gustha's Scepter", 'Duplicity', free('Ruin', 'Instant', 'Destroy target enchantment.')]);
    mana(g);
    const scepter = field(g, "Gustha's Scepter");
    const bear = give(g, 'alice', 'Bear', 'hand');
    const put = activate(g, scepter, /Exile a card/, {}, these(bear));
    expect([zone(put, bear), put.objects[bear]!.hiddenFor]).toEqual(['exile', 'alice']);
    const ready = mine(put);
    expect(zone(activate(ready, scepter, /Return a card/, {}, first), bear)).toBe('hand');
    expect(zone(say(put, 'Smash', aim(scepter)).g, bear)).toBe('graveyard');

    const made = say(g, 'Duplicity');
    expect(made.g.zones.exile.length).toBe(5);
    const gone = say(made.g, 'Ruin', aim(made.id)).g;
    expect([gone.zones.exile.length, gone.zones.graveyard.alice!.length]).toEqual([0, 7]);
  });

  it('Lumbering Battlement, Quarantine Field, Foreboding Steamboat', () => {
    const g = game(['Lumbering Battlement', 'Quarantine Field', 'Foreboding Steamboat', free('Ruin', 'Instant', 'Destroy target enchantment.')]);
    mana(g);
    const [a, b, his, his2] = [field(g, 'Bear'), field(g, 'Ogre'), field(g, 'Bear', 'bob'), field(g, 'Rock', 'bob')];
    const wall = say(g, 'Lumbering Battlement', {}, these(a, b));
    expect([zones(wall.g, a, b), size(wall.g, wall.id)]).toEqual([['exile', 'exile'], [8, 9]]);
    expect(zones(dies(wall.g, wall.id), a, b)).toEqual(['battlefield', 'battlefield']);

    const two: Kinds = { trigger_targets: { kind: 'trigger_targets', targets: [[obj(his), obj(his2)]] } as never };
    const quarantine = say(g, 'Quarantine Field', { x: 2 }, two);
    expect(zones(quarantine.g, his, his2)).toEqual(['exile', 'exile']);
    expect(zones(say(quarantine.g, 'Ruin', aim(quarantine.id)).g, his, his2)).toEqual(['battlefield', 'battlefield']);
    refused(() => say(g, 'Quarantine Field', { x: 1 }, two));

    const third = field(g, 'Cat', 'bob');
    const boat = say(g, 'Foreboding Steamboat', {}, every);
    expect(zones(boat.g, a, b, his, third)).toEqual(['exile', 'exile', 'exile', 'exile']);
    const s = boat.g;
    const rower = field(s, 'Giant');
    Object.assign(s.objects[boat.id]!, { sick: false });
    const crewed = act(s, { ...uses(s, boat.id)[0]!, costs: { crew: [rower] } } as never);
    const sailed = attacking(settle(crewed), [boat.id], these(his));
    expect([zone(sailed, his), tokens(sailed, 'alice', 'Clue').length]).toEqual(['graveyard', 1]);
    expect(zones(say(sailed, 'Smash', aim(boat.id)).g, a, b, his, third)).toEqual(['battlefield', 'battlefield', 'graveyard', 'battlefield']);
  });

  it('Puppet Master, Scarwood Bandits, Tangle Kelp', () => {
    const g = game(['Puppet Master', 'Scarwood Bandits', 'Tangle Kelp']);
    mana(g);
    const bear = field(g, 'Bear');
    const strings = wear(g, 'Puppet Master', bear);
    expect(zones(dies(g, bear, pay(true)), bear, strings)).toEqual(['hand', 'hand']);
    expect(zones(dies(g, bear, pay(false)), bear, strings)).toEqual(['hand', 'graveyard']);

    const [thief, rock] = [field(g, 'Scarwood Bandits'), field(g, 'Rock', 'bob')];
    const stolen = activate(g, thief, /gain control/, aim(rock), pay(false));
    expect([owner(stolen, rock), owner(dies(stolen, thief), rock)]).toEqual([['alice'], ['bob']]);
    const rich = structuredClone(g);
    lands(rich, 'bob', 2);
    expect(owner(activate(rich, thief, /gain control/, aim(rock), pay(true)), rock)).toEqual(['bob']);

    const h = game(['Tangle Kelp']);
    const ogre = field(h, 'Ogre', 'bob');
    wear(h, 'Tangle Kelp', ogre);
    const swung = attack(until(h, 'bob', 'main1'), [[ogre, alice]]);
    const next = until(until(swung, 'alice', 'main1'), 'bob', 'main1');
    expect(next.objects[ogre]!.tapped).toBe(true);
    expect(until(until(next, 'alice', 'main1'), 'bob', 'main1').objects[ogre]!.tapped).toBe(false);
  });
});

describe('whoever has the most', () => {
  it('Wild Mammoth, Thoughtbound Primoc, Sokenzan Renegade', () => {
    const g = game(['Wild Mammoth', 'Thoughtbound Primoc', 'Sokenzan Renegade', beast('Mage', 'Wizard')]);
    const [mammoth, primoc, samurai] = ['Wild Mammoth', 'Thoughtbound Primoc', 'Sokenzan Renegade'].map((n) => field(g, n));
    g.zones.hand.bob = g.zones.hand.alice!.length ? g.zones.hand.bob!.slice(0, 1) : [];
    for (let i = 0; i < 3; i++) field(g, 'Bear', 'bob');
    const tied = upkeep(g);
    expect(owner(tied, mammoth!, primoc!)).toEqual(['alice', 'alice']);
    field(g, 'Mage', 'bob');
    const s = upkeep(g);
    expect(owner(s, mammoth!, primoc!)).toEqual(['bob', 'bob']);
    expect(owner(s, samurai!)).toEqual(['alice']);
    const full = structuredClone(g);
    for (let i = 0; i < 9; i++) give(full, 'bob', 'Forest', 'hand');
    full.zones.hand.alice = [];
    expect(owner(until(until(full, 'bob', 'upkeep'), 'alice', 'draw', { ...calm }), samurai!)).toEqual(['bob']);
  });

  it('Hooded Horror, Sheltering Prayers, Topple, Superior Numbers', () => {
    const g = game(['Hooded Horror', 'Sheltering Prayers', 'Topple', 'Superior Numbers', free('Quake', 'Instant', 'Destroy target land.')]);
    mana(g);
    const [horror, foe] = [field(g, 'Hooded Horror'), field(g, 'Bear', 'bob')];
    refused(() => blocking(g, [horror], [[foe, horror]]));
    field(g, 'Bear');
    expect(blocking(g, [horror], [[foe, horror]]).combat).toBeTruthy();

    field(g, 'Sheltering Prayers');
    const three = lands(g, 'bob', 3);
    refused(() => say(g, 'Quake', aim(three[0]!)));
    lands(g, 'bob', 1);
    expect(zone(say(g, 'Quake', aim(three[0]!)).g, three[0]!)).toBe('graveyard');

    const giant = field(g, 'Giant', 'bob');
    refused(() => say(g, 'Topple', aim(foe)));
    expect(zone(say(g, 'Topple', aim(giant)).g, giant)).toBe('exile');

    for (let i = 0; i < 3; i++) field(g, 'Cat');
    const hit = say(g, 'Superior Numbers', { targets: [[obj(giant)], [bob]] }).g;
    expect(hit.objects[giant]!.damage).toBe(3);
  });
});

describe('combat', () => {
  it('Marble Priest, Talruum Piper, Slayer’s Cleaver: who has to block', () => {
    const g = game(['Marble Priest', 'Talruum Piper', "Slayer's Cleaver", beast('Fort', 'Wall'), free('Hawk', 'Creature — Bird', 'Flying', { power: '1', toughness: '1' }), beast('Spawn', 'Eldrazi')]);
    const [priest, wall, bear] = [field(g, 'Marble Priest'), field(g, 'Fort', 'bob'), field(g, 'Bear', 'bob')];
    refused(() => blocking(g, [priest], []));
    refused(() => blocking(g, [priest], [[bear, priest]]));
    const s = until(blocking(g, [priest], [[wall, priest]]), 'alice', 'main2', SHARE);
    expect(s.objects[priest]!.damage).toBe(0);

    const h = game(['Talruum Piper', free('Hawk', 'Creature — Bird', 'Flying', { power: '1', toughness: '1' })]);
    const [piper, hawk, ogre] = [field(h, 'Talruum Piper'), field(h, 'Hawk', 'bob'), field(h, 'Ogre', 'bob')];
    refused(() => blocking(h, [piper], [[ogre, piper]]));
    expect(blocking(h, [piper], [[hawk, piper]]).combat).toBeTruthy();

    const k = game(["Slayer's Cleaver", beast('Spawn', 'Eldrazi')]);
    const [cat, foe] = [field(k, 'Cat'), field(k, 'Bear', 'bob')];
    wear(k, "Slayer's Cleaver", cat);
    expect([size(k, cat), blocking(k, [cat], []).combat !== undefined]).toEqual([[4, 2], true]);
    const spawn = field(k, 'Spawn', 'bob');
    refused(() => blocking(k, [cat], []));
    refused(() => blocking(k, [cat], [[foe, cat]]));
    expect(blocking(k, [cat], [[spawn, cat]]).combat).toBeTruthy();
  });

  it('Katabatic Winds, Serra Bestiary: no attack, no block, no {T}', () => {
    const g = game(['Katabatic Winds', 'Serra Bestiary', free('Drake Mage', 'Creature — Drake', 'Flying\n{T}: Add {G}.\n{T}: You gain 1 life.\n{1}: You gain 1 life.', { power: '2', toughness: '2' })]);
    mana(g);
    const drake = field(g, 'Drake Mage');
    expect(uses(g, drake).length).toBe(2);
    const calm_ = structuredClone(g);
    field(calm_, 'Katabatic Winds');
    expect(uses(calm_, drake).length).toBe(1);
    refused(() => attacking(calm_, [drake]));
    refused(() => act(calm_, { type: 'activate_mana', player: 'alice', object: drake, ability: 0 } as never));
    expect(act(g, { type: 'activate_mana', player: 'alice', object: drake, ability: 0 } as never).objects[drake]!.tapped).toBe(true);
    wear(g, 'Serra Bestiary', drake);
    expect(uses(g, drake).length).toBe(1);
  });

  it('Rysorian Badger, Triceraton Regenta, Rumbling Ruin, Sewers of Estark', () => {
    const g = game(['Rysorian Badger', 'Triceraton Regenta', 'Rumbling Ruin', 'Sewers of Estark']);
    mana(g);
    const [badger, dead1, dead2] = [field(g, 'Rysorian Badger'), yard(g, 'Bear', 'bob'), yard(g, 'Giant', 'bob')];
    const both: Kinds = { trigger_targets: { kind: 'trigger_targets', targets: [[obj(dead1), obj(dead2)]] } as never };
    const s = attack(g, [[badger, bob]], [], { ...both, ...yes });
    expect([zones(s, dead1, dead2), life(s, 'alice', 'bob')]).toEqual([['exile', 'exile'], [22, 20]]);
    expect(life(attack(g, [[badger, bob]], [], { ...both, ...no }), 'alice', 'bob')).toEqual([20, 18]);

    const [dino, bear] = [field(g, 'Triceraton Regenta'), field(g, 'Bear')];
    g.objects[bear]!.tapped = true;
    expect(attacking(g, [dino], onto(bear)).objects[bear]!.tapped).toBe(false);

    plus(g, bear, 2);
    const [small, big] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob')];
    const shaken = say(g, 'Rumbling Ruin').g;
    refused(() => blocking(shaken, [dino], [[small, dino]], onto(bear)));
    expect(blocking(shaken, [dino], [[big, dino]], onto(bear)).combat).toBeTruthy();

    const run = attacking(g, [dino], onto(bear));
    mana(run);
    const slip = say(run, 'Sewers of Estark', aim(dino)).g;
    const free_ = settle(slip, calm, (x) => x.pending?.kind === 'declare_blockers' || x.step === 'main2');
    expect(life(until(free_, 'alice', 'main2'), 'bob')).toEqual([18]);
    const met = blocking(g, [dino], [[big, dino]], onto(bear));
    mana(met);
    const quiet = until(say(met, 'Sewers of Estark', aim(big)).g, 'alice', 'main2');
    expect([quiet.objects[dino]!.damage, quiet.objects[big]!.damage]).toEqual([0, 0]);
  });

  it('Sizzling Barrage, Sea Troll, Trial // Error, Venomous Breath, Vigorous Charge, Zombie Boa', () => {
    const g = game(['Sizzling Barrage', 'Sea Troll', 'Trial // Error', 'Venomous Breath', 'Vigorous Charge', 'Zombie Boa', beast('Eel', 'Fish', '{U}')]);
    mana(g);
    const [troll, giant, eel, cat] = [field(g, 'Sea Troll'), field(g, 'Giant'), field(g, 'Eel', 'bob'), field(g, 'Cat', 'bob')];
    refused(() => say(g, 'Sizzling Barrage', aim(eel)));
    expect(uses(g, troll)).toEqual([]);
    const met = blocking(g, [troll, giant], [[eel, troll], [cat, giant]]);
    mana(met);
    expect(uses(met, troll).length).toBe(1);
    expect(zone(say(met, 'Sizzling Barrage', aim(eel)).g, eel)).toBe('graveyard');
    const other = blocking(g, [troll, giant], [[cat, troll]]);
    mana(other);
    expect(uses(other, troll)).toEqual([]);
    expect(zones(say(met, 'Trial // Error', { ...aim(giant), face: 0 }).g, eel, cat)).toEqual(['battlefield', 'hand']);
    const doomed = say(met, 'Venomous Breath', aim(troll)).g;
    expect(zones(until(doomed, 'alice', 'main2'), eel)).toEqual(['graveyard']);

    const [plain, kicked] = [say(g, 'Vigorous Charge', aim(giant)).g, say(g, 'Vigorous Charge', { ...aim(giant), kicked: true }).g];
    expect(life(attack(plain, [[giant, bob]], [[cat, giant]], SHARE), 'alice', 'bob')).toEqual([20, 16]);
    expect(life(attack(kicked, [[giant, bob]], [[cat, giant]], SHARE), 'alice', 'bob')).toEqual([25, 16]);

    const boa = field(g, 'Zombie Boa');
    const [ogre, bear] = [field(g, 'Ogre', 'bob'), field(g, 'Bear', 'bob')];
    const red = activate(g, boa, /Choose a color/, {}, choice(/red/i));
    expect([zone(blocking(red, [boa], [[ogre, boa]]), ogre), zone(blocking(red, [boa], [[bear, boa]]), bear)]).toEqual(['graveyard', 'battlefield']);
  });

  it('Unerring Sling, Veteran’s Voice, Stone Giant, Species 8472', () => {
    const g = game(['Unerring Sling', "Veteran's Voice", 'Stone Giant', 'Species 8472', free('Hawk', 'Creature — Bird', 'Flying', { power: '1', toughness: '4' }), free('Wand', 'Artifact', '{T}: Wand deals 1 damage to target creature.')]);
    mana(g);
    const [sling, ogre, hawk] = [field(g, 'Unerring Sling'), field(g, 'Ogre'), field(g, 'Hawk', 'bob')];
    const flown = pass(attacking(until(g, 'bob', 'main1'), [hawk], {}, alice));
    mana(flown);
    const shot = activate(flown, sling, /tapped creature/, { costs: { crew: [ogre] }, ...aim(hawk) });
    expect([shot.objects[hawk]!.damage, shot.objects[ogre]!.tapped]).toEqual([3, true]);

    wear(g, "Veteran's Voice", ogre);
    const [bear, voice] = [field(g, 'Bear'), g.zones.battlefield.find((x) => g.objects[x]!.card === "Veteran's Voice")!];
    refused(() => activate(g, voice, /gets/, aim(ogre)));
    const led = activate(g, voice, /gets/, aim(bear));
    expect([size(led, bear), led.objects[ogre]!.tapped, uses(led, voice).length]).toEqual([[4, 3], true, 0]);

    const giant = field(g, 'Stone Giant');
    refused(() => activate(g, giant, /gains flying/, aim(ogre)));
    const thrown = activate(g, giant, /gains flying/, aim(bear));
    expect([has(thrown, bear, 'flying'), zone(until(thrown, 'bob', 'upkeep'), bear)]).toEqual([true, 'graveyard']);

    const [bug, wand] = [field(g, 'Species 8472', 'bob'), field(g, 'Wand')];
    refused(() => activate(g, wand, /deals 1/, aim(bug)));
    expect(say(g, 'Shock', aim(bug)).g.objects[bug]!.damage).toBe(2);
  });
});

describe('spells', () => {
  it('Broken into its parts: Ritual of the Returned, Pyrrhic Revival, Recursive Recruitment', () => {
    const g = game(['Ritual of the Returned', 'Pyrrhic Revival', 'Recursive Recruitment', free('Crab', 'Creature — Crab', '', { power: '1', toughness: '5' })]);
    mana(g);
    const [crab, his, cat] = [yard(g, 'Crab'), yard(g, 'Ogre', 'bob'), yard(g, 'Cat')];
    const s = say(g, 'Ritual of the Returned', aim(crab)).g;
    expect([zone(s, crab), size(s, tokens(s, 'alice', 'Zombie Token')[0]!)]).toEqual(['exile', [1, 5]]);
    refused(() => say(g, 'Ritual of the Returned', aim(his)));

    const up = say(g, 'Pyrrhic Revival').g;
    expect([owner(up, crab, his), size(up, his), zone(up, cat)]).toEqual([['alice', 'bob'], [2, 2], 'graveyard']);

    const first_ = say(g, 'Recursive Recruitment');
    expect(tokens(first_.g, 'alice', 'Cadet').map((x) => size(first_.g, x))).toEqual([[2, 2], [2, 2]]);
    for (let i = 0; i < 4; i++) yard(first_.g, 'Forest');
    const again = settle(act(first_.g, { type: 'cast', player: 'alice', object: first_.id, autoTap: true } as never));
    expect(tokens(again, 'alice', 'Cadet').map((x) => counters(again, x)).sort()).toEqual([0, 0, 2, 2]);
  });

  it('Rakdos Augermage, Reviving Vapors, Talara’s Bane, Sirocco, Tainted Specter: hands', () => {
    const g = game(['Rakdos Augermage', 'Reviving Vapors', "Talara's Bane", 'Sirocco', 'Tainted Specter', free('Splash', 'Instant', 'Draw a card.', { mana_cost: '{U}' })]);
    mana(g);
    g.zones.hand.bob = [];
    g.zones.hand.alice = [];
    const [a1, a2] = [give(g, 'alice', 'Bear', 'hand'), give(g, 'alice', 'Giant', 'hand')];
    const [b1, b2, b3] = [give(g, 'bob', 'Bear', 'hand'), give(g, 'bob', 'Splash', 'hand'), give(g, 'bob', 'Ogre', 'hand')];
    const auger = field(g, 'Rakdos Augermage');
    const asked: string[] = [];
    const s = activate(g, auger, /Reveal your hand/, at('bob'), picks((p) => (asked.push(p.player), p.candidates.includes(a2) ? [a2] : [b3])));
    expect([asked, zones(s, a1, a2, b1, b3)]).toEqual([['bob', 'alice'], ['hand', 'graveyard', 'hand', 'graveyard']]);

    const tops = onTop(g, 'alice', 'Giant', 'Bear', 'Forest');
    const v = say(g, 'Reviving Vapors', {}, these(tops[0]!)).g;
    expect([zones(v, ...tops), life(v, 'alice')]).toEqual([['hand', 'graveyard', 'graveyard'], [25]]);

    const bane = say(g, "Talara's Bane", at('bob'), these(b1)).g;
    expect([zone(bane, b1), life(bane, 'alice')]).toEqual(['graveyard', [22]]);

    const hot = say(g, 'Sirocco', at('bob'), { ...none, ...pay(false) }).g;
    expect([zones(hot, b1, b2), life(hot, 'bob')]).toEqual([['hand', 'graveyard'], [20]]);
    const kept = say(g, 'Sirocco', at('bob'), { ...none, ...pay(true) }).g;
    expect([zones(kept, b1, b2), life(kept, 'bob')]).toEqual([['hand', 'hand'], [16]]);

    const ghost = field(g, 'Tainted Specter');
    const lost = activate(g, ghost, /discards/, at('bob'), { ...pay(false), ...toss(b1) });
    expect([zone(lost, b1), life(lost, 'alice', 'bob')]).toEqual(['graveyard', [19, 19]]);
    const saved = activate(g, ghost, /discards/, at('bob'), { ...pay(true), ...these(b1) });
    expect([saved.zones.library.bob![0], life(saved, 'alice', 'bob')]).toEqual([b1, [20, 20]]);
  });

  it('Rhystic Circle, Rhystic Lightning, Soul Strings, Stench of Evil: if they pay', () => {
    const g = game(['Rhystic Circle', 'Rhystic Lightning', 'Soul Strings', 'Stench of Evil', free('Meadow', 'Basic Land — Plains')]);
    mana(g);
    const ogre = field(g, 'Ogre', 'bob');
    expect(zone(say(g, 'Rhystic Lightning', aim(ogre), pay(false)).g, ogre)).toBe('graveyard');
    const [dead, dead2] = [yard(g, 'Bear'), yard(g, 'Bear')];
    const rich = structuredClone(g);
    lands(rich, 'bob', 3);
    expect(say(rich, 'Rhystic Lightning', aim(ogre), pay(true)).g.objects[ogre]!.damage).toBe(2);
    expect(life(say(rich, 'Rhystic Lightning', at('bob'), pay(true)).g, 'bob')).toEqual([18]);

    const two = { x: 2, targets: [[obj(dead), obj(dead2)]] };
    const theirs = (yes_: boolean): Kinds => ({ pay: (p) => ({ kind: 'pay', pay: yes_ && p.player === 'bob' }) as never });
    expect(zones(say(rich, 'Soul Strings', two, theirs(true)).g, dead, dead2)).toEqual(['graveyard', 'graveyard']);
    expect(zones(say(rich, 'Soul Strings', two, theirs(false)).g, dead, dead2)).toEqual(['hand', 'hand']);

    const [p1, p2] = lands(g, 'bob', 2, 'Meadow');
    const plague = say(g, 'Stench of Evil', {}, pay(false)).g;
    expect([zones(plague, p1!, p2!), life(plague, 'bob')]).toEqual([['graveyard', 'graveyard'], [18]]);

    const circle = field(g, 'Rhystic Circle');
    const source: Kinds = { ...pay(false), choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as unknown as { candidates: string[] }).candidates.filter((x) => x === ogre).slice(0, 1) }) as never };
    const safe = activate(g, circle, /Any player/, {}, source);
    expect(life(attack(until(safe, 'alice', 'main1'), [], []), 'alice')).toEqual([20]);
    const guarded = pass(attacking(until(g, 'bob', 'main1'), [ogre], {}, alice));
    mana(guarded);
    expect(life(until(activate(guarded, circle, /Any player/, {}, source), 'bob', 'main2'), 'alice')).toEqual([20]);
  });

  it('Rite of Ruin, Rohgahh, Rumbling Aftershocks, Sanguine Praetor, Serendib Djinn', () => {
    const g = game(['Rite of Ruin', 'Sanguine Praetor']);
    mana(g);
    const count = (x: GameState, who: string, type: string) => x.zones.battlefield.filter((i) => x.objects[i]!.controller === who && now(x, i).types.includes(type)).length;
    for (const who of ['alice', 'bob']) {
      for (let i = 0; i < 3; i++) field(g, 'Rock', who), field(g, 'Bear', who);
      lands(g, who, 3);
    }
    const s = say(g, 'Rite of Ruin', {}, { ...firsts, ...choice(/^Lands, artifacts, creatures$/i) }).g;
    expect(['alice', 'bob'].map((w) => ['Land', 'Artifact', 'Creature'].map((t) => count(s, w, t)))).toEqual([[2, 1, 0], [2, 1, 0]]);

    const h = game(['Sanguine Praetor', 'Serendib Djinn']);
    mana(h);
    const [praetor, bear, his, ogre] = [field(h, 'Sanguine Praetor'), field(h, 'Bear'), field(h, 'Bear', 'bob'), field(h, 'Ogre', 'bob')];
    expect(zones(activate(h, praetor, /Destroy each/, { costs: { sacrifice: [bear] } }), bear, his, ogre, praetor)).toEqual(['graveyard', 'graveyard', 'battlefield', 'battlefield']);
    const [isle] = lands(h, 'alice', 1, 'Island');
    const forests = lands(h, 'alice', 1);
    field(h, 'Serendib Djinn');
    const eat = (id: string): Kinds => ({ sacrifice: { kind: 'sacrifice', objects: [id] } as never });
    expect([life(upkeep(h, eat(isle!)), 'alice'), life(upkeep(h, eat(forests[0]!)), 'alice')]).toEqual([[17], [20]]);

    const k = game(['Rohgahh of Kher Keep', 'Rumbling Aftershocks', free('Kobolds of Kher Keep', 'Creature — Kobold', '', { power: '0', toughness: '1' }), free('Kicked Zap', 'Instant', 'Kicker {1}\nYou gain 1 life.')]);
    mana(k);
    const [lord, kobold, own] = [field(k, 'Rohgahh of Kher Keep'), field(k, 'Kobolds of Kher Keep'), field(k, 'Bear')];
    expect(size(k, kobold)).toEqual([2, 3]);
    const lost = upkeep(k, pay(false));
    expect([owner(lost, lord, kobold, own), lost.objects[kobold]!.tapped]).toEqual([['bob', 'bob', 'alice'], true]);
    field(k, 'Rumbling Aftershocks');
    const shaken = say(k, 'Kicked Zap', { kicked: true }, { ...yes, trigger_targets: { kind: 'trigger_targets', targets: [[bob]] } as never }).g;
    expect(life(shaken, 'alice', 'bob')).toEqual([21, 19]);
    expect(life(say(k, 'Kicked Zap', {}, yes).g, 'alice', 'bob')).toEqual([21, 20]);
  });

  it('Second Guess, Dead Ringers, Winnow, Winter Blast, Word of Blasting, Whipkeeper', () => {
    const g = game(['Second Guess', 'Dead Ringers', 'Winnow', 'Winter Blast', 'Word of Blasting', 'Whipkeeper', beast('Fort', 'Wall', '{3}'), free('Hawk', 'Creature — Bird', 'Flying', { power: '1', toughness: '4' })]);
    mana(g);
    const one = give(g, 'alice', 'Shock', 'hand');
    const held = act(g, { type: 'cast', player: 'alice', object: one, ...at('bob') } as never);
    refused(() => say(held, 'Second Guess', aim(one)));
    const two = give(held, 'alice', 'Shock', 'hand');
    const both = act(held, { type: 'cast', player: 'alice', object: two, ...at('bob') } as never);
    refused(() => say(both, 'Second Guess', aim(one)));
    expect(life(say(both, 'Second Guess', aim(two)).g, 'bob')).toEqual([18]);

    const [bear, twin, ogre] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob')];
    expect(zones(say(g, 'Dead Ringers', { targets: [[obj(bear), obj(twin)]] }).g, bear, twin)).toEqual(['graveyard', 'graveyard']);
    expect(zones(say(g, 'Dead Ringers', { targets: [[obj(bear), obj(ogre)]] }).g, bear, ogre)).toEqual(['battlefield', 'battlefield']);
    expect([zone(say(g, 'Winnow', aim(bear)).g, bear), zone(say(g, 'Winnow', aim(ogre)).g, ogre)]).toEqual(['graveyard', 'battlefield']);

    const hawk = field(g, 'Hawk', 'bob');
    const cold = say(g, 'Winter Blast', { x: 2, targets: [[obj(hawk), obj(ogre)]] }).g;
    expect([cold.objects[hawk]!.damage, cold.objects[ogre]!.damage, cold.objects[ogre]!.tapped]).toEqual([2, 0, true]);
    const wall = field(g, 'Fort', 'bob');
    const blown = say(g, 'Word of Blasting', aim(wall)).g;
    expect([zone(blown, wall), life(blown, 'bob')]).toEqual(['graveyard', [17]]);

    const whip = field(g, 'Whipkeeper');
    const giant = field(g, 'Giant', 'bob');
    expect(activate(say(g, 'Shock', aim(giant)).g, whip, /already dealt/, aim(giant)).objects[giant]!.damage).toBe(4);
  });

  it('Premature Burial, Venser’s Diffusion, Void Stalker, Visions, Thran Tome, Phyrexian Grimoire', () => {
    const g = game(['Premature Burial', "Venser's Diffusion", 'Void Stalker', 'Visions', 'Thran Tome', 'Phyrexian Grimoire']);
    mana(g);
    const old = field(g, 'Bear', 'bob');
    const theirs = until(g, 'bob', 'main1');
    mana(theirs, 'bob');
    const came = say(theirs, 'Ogre', {}, {}, 'hand', 'bob');
    const back = until(came.g, 'alice', 'main1');
    mana(back);
    refused(() => say(back, 'Premature Burial', aim(old)));
    expect(zone(say(back, 'Premature Burial', aim(came.id)).g, came.id)).toBe('graveyard');
    const long = mine(back);
    mana(long);
    refused(() => say(long, 'Premature Burial', aim(came.id)));

    expect(zone(say(g, "Venser's Diffusion", aim(old)).g, old)).toBe('hand');
    const waiting = give(g, 'bob', 'Giant', 'exile');
    refused(() => say(g, "Venser's Diffusion", aim(waiting)));
    Object.assign(g.objects[waiting]!, { suspended: true });
    plus(g, waiting, 2, 'time');
    expect(zone(say(g, "Venser's Diffusion", aim(waiting)).g, waiting)).toBe('hand');

    const stalker = field(g, 'Void Stalker');
    expect(zones(activate(g, stalker, /on top/, aim(old)), stalker, old)).toEqual(['library', 'library']);
    expect(say(g, 'Visions', at('bob'), { ...none, ...no }).g.zones.library.bob).toEqual(g.zones.library.bob);

    const tome = field(g, 'Thran Tome');
    const tops = onTop(g, 'alice', 'Bear', 'Giant', 'Cat');
    const asked: string[] = [];
    const t = activate(g, tome, /Reveal/, at('bob'), picks((p) => (asked.push(p.player), [tops[1]!])));
    expect([asked, zones(t, ...tops)]).toEqual([['bob'], ['hand', 'graveyard', 'hand']]);

    const grim = field(g, 'Phyrexian Grimoire');
    const [low, mid, high] = [yard(g, 'Bear'), yard(g, 'Ogre'), yard(g, 'Giant')];
    const offered: string[][] = [];
    const d = activate(g, grim, /top two/, at('bob'), picks((p) => (offered.push(p.candidates), [high])));
    expect([new Set(offered[0]), zones(d, low, mid, high)]).toEqual([new Set([mid, high]), ['graveyard', 'hand', 'exile']]);
  });

  it('Haunting Echoes, Dichotomancy, Stomping Slabs, Psychic Transfer, Touch of the Eternal', () => {
    const g = game(['Haunting Echoes', 'Dichotomancy', 'Stomping Slabs', 'Psychic Transfer', 'Touch of the Eternal']);
    mana(g);
    const [bear, land, twin, other] = [yard(g, 'Bear', 'bob'), yard(g, 'Forest', 'bob'), ...onTop(g, 'bob', 'Bear', 'Ogre')];
    const found: Kinds = { search: (p) => ({ kind: 'search', objects: (p as unknown as { candidates: string[]; count: number }).candidates.slice(0, (p as unknown as { count: number }).count) }) as never };
    expect(zones(say(g, 'Haunting Echoes', at('bob'), found).g, bear, land, twin!, other!)).toEqual(['exile', 'graveyard', 'exile', 'library']);

    const mine_ = field(g, 'Bear', 'bob');
    field(g, 'Ogre', 'bob');
    g.objects[mine_]!.tapped = true;
    const s = say(g, 'Dichotomancy', at('bob'), found).g;
    expect([owner(s, twin!), zone(s, other!)]).toEqual([['alice'], 'library']);

    onTop(g, 'alice', 'Bear', 'Stomping Slabs', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest');
    expect(life(say(g, 'Stomping Slabs', at('bob'), every).g, 'bob')).toEqual([13]);
    onTop(g, 'alice', 'Bear', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest');
    expect(life(say(g, 'Stomping Slabs', at('bob'), every).g, 'bob')).toEqual([20]);

    g.players.bob!.life = 15;
    expect(life(say(g, 'Psychic Transfer', at('bob')).g, 'alice', 'bob')).toEqual([15, 20]);
    g.players.bob!.life = 14;
    expect(life(say(g, 'Psychic Transfer', at('bob')).g, 'alice', 'bob')).toEqual([20, 14]);

    const h = game(['Touch of the Eternal']);
    field(h, 'Touch of the Eternal');
    lands(h, 'alice', 4);
    expect(life(upkeep(h), 'alice')).toEqual([5]);
  });

  it('Temporal Firestorm, Spoils of the Hunt, Stalking Yeti, Wicked Guardian, Sengir Nosferatu', () => {
    const g = game(['Temporal Firestorm', 'Spoils of the Hunt', 'Stalking Yeti', 'Wicked Guardian', 'Sengir Nosferatu']);
    mana(g);
    const [bear, ogre] = [field(g, 'Bear'), field(g, 'Ogre', 'bob')];
    const s = say(g, 'Temporal Firestorm', { kicked: [0] }, these(bear)).g;
    expect([s.objects[bear]!.phasedOut, zone(s, ogre)]).toEqual(['directly', 'graveyard']);
    expect(zone(say(g, 'Temporal Firestorm', {}, none).g, bear)).toBe('graveyard');

    const rich = say(say(g, 'Treasure Maker').g, 'Treasure Maker').g;
    rich.players.alice!.pool = { W: 0, U: 0, B: 0, R: 0, G: 1, C: 0 } as never;
    const big = field(rich, 'Giant', 'bob');
    expect(say(rich, 'Spoils of the Hunt', { targets: [[obj(bear)], [obj(big)]], autoTap: true }).g.objects[big]!.damage).toBe(4);
    expect(say(g, 'Spoils of the Hunt', { targets: [[obj(bear)], [obj(ogre)]] }).g.objects[ogre]!.damage).toBe(2);

    const yeti = say(g, 'Stalking Yeti', {}, onto(ogre));
    expect(zones(yeti.g, yeti.id, ogre)).toEqual(['graveyard', 'graveyard']);

    const held = hand(g);
    const guard = say(g, 'Wicked Guardian', {}, { ...yes, ...these(bear) });
    expect([zone(guard.g, bear), hand(guard.g) - held]).toEqual(['graveyard', 1]);

    const vampire = field(g, 'Sengir Nosferatu');
    const flown = activate(g, vampire, /Create/);
    const [bat] = tokens(flown, 'alice', 'Bat Token');
    expect([zone(flown, vampire), size(flown, bat!)]).toEqual(['exile', [1, 2]]);
    const back = useIts(flown, bat!, {}, first);
    expect([zone(back, vampire), zone(back, bat!)]).toEqual(['battlefield', undefined]);
  });
});

describe('what sets it off', () => {
  it('Rakshasa Vizier, Shipwreck Sifters, Virtual Assistant, Venerated Teacher', () => {
    const g = game(['Rakshasa Vizier', 'Shipwreck Sifters', 'Venerated Teacher', 'Hexdrinker', free('Sweep', 'Sorcery', 'Exile all cards from your graveyard.'), beast('Wisp', 'Spirit'), free('Toss', 'Sorcery', 'Discard a card.')]);
    mana(g);
    const vizier = field(g, 'Rakshasa Vizier');
    for (let i = 0; i < 3; i++) yard(g, 'Bear');
    expect(counters(say(g, 'Sweep').g, vizier)).toBe(3);

    const sifters = field(g, 'Shipwreck Sifters');
    const [wisp, bear] = [give(g, 'alice', 'Wisp', 'hand'), give(g, 'alice', 'Bear', 'hand')];
    expect([counters(say(g, 'Toss', {}, toss(wisp)).g, sifters), counters(say(g, 'Toss', {}, toss(bear)).g, sifters)]).toEqual([1, 0]);

    const [snake, other] = [field(g, 'Hexdrinker'), field(g, 'Bear')];
    const s = say(g, 'Venerated Teacher').g;
    expect([counters(s, snake, 'level'), counters(s, other, 'level')]).toEqual([2, 0]);
  });

  it('Virtual Assistant: only for a spell cast using teamwork', () => {
    const g = game(['Virtual Assistant', 'Beast Mode']);
    mana(g);
    field(g, 'Virtual Assistant');
    const bear = field(g, 'Bear');
    expect(tokens(say(g, 'Beast Mode', aim(bear)).g, 'alice', 'Robot Hero Token').length).toBe(0);
    const team = say(g, 'Beast Mode', { ...aim(bear), extras: ['teamwork'], costs: { crew: [bear] } }).g;
    expect([tokens(team, 'alice', 'Robot Hero Token').length, counters(team, bear)]).toEqual([1, 1]);
  });

  it('Tephraderm, Thelon’s Chant, Tourach’s Chant, Urborg Stalker, Unnatural Hunger', () => {
    const g = game(['Tephraderm', "Thelon's Chant", "Tourach's Chant", 'Urborg Stalker', 'Unnatural Hunger', free('Bog', 'Basic Land — Swamp')]);
    mana(g);
    const beast_ = field(g, 'Tephraderm', 'bob');
    expect(life(say(g, 'Pain', aim(beast_)).g, 'alice')).toEqual([17]);

    field(g, "Thelon's Chant");
    const bog = give(g, 'alice', 'Bog', 'hand');
    const land = (x: GameState, replies: Kinds) => settle(act(x, { type: 'play_land', player: 'alice', object: bog } as never), replies);
    expect(life(land(g, pay(false)), 'alice')).toEqual([17]);
    const bear = field(g, 'Bear');
    const marked = land(g, { ...pay(true), ...these(bear) });
    expect([life(marked, 'alice'), counters(marked, bear, '-1/-1')]).toEqual([[20], 1]);

    const h = game(["Tourach's Chant", 'Urborg Stalker', 'Unnatural Hunger']);
    field(h, "Tourach's Chant");
    const wood = give(h, 'alice', 'Forest', 'hand');
    expect(life(settle(act(h, { type: 'play_land', player: 'alice', object: wood } as never), pay(false)), 'alice')).toEqual([17]);
    h.zones.battlefield = [];
    field(h, 'Urborg Stalker');
    expect(life(until(h, 'bob', 'draw'), 'bob')).toEqual([20]);
    field(h, 'Rock', 'bob');
    expect(life(until(h, 'bob', 'draw'), 'bob')).toEqual([19]);

    const k = game(['Unnatural Hunger']);
    const [ogre, food] = [field(k, 'Ogre', 'bob'), field(k, 'Cat', 'bob')];
    wear(k, 'Unnatural Hunger', ogre);
    const fed = until(k, 'bob', 'draw', { ...pay(true), ...firsts });
    expect([life(fed, 'bob'), zone(fed, food)]).toEqual([[20], 'graveyard']);
    expect(life(until(k, 'bob', 'draw', pay(false)), 'bob')).toEqual([17]);
  });

  it('Ventifact Bottle, Rampaging Soulrager, Umbra Stalker, Tribal Golem, Reborn Hero, Melting', () => {
    const g = game(['Ventifact Bottle', 'Umbra Stalker', 'Tribal Golem', 'Melting', beast('Hound', 'Beast'), beast('Imp', 'Zombie'), beast('Mage', 'Wizard'), free('Snowfield', 'Snow Land'), card_('Dark', '{B}{B}')]);
    mana(g);
    const bottle = field(g, 'Ventifact Bottle');
    const filled = activate(g, bottle, /Put X/, { x: 3 });
    expect(counters(filled, bottle, 'charge')).toBe(3);
    const poured = until(later(filled), 'alice', 'main1');
    expect([poured.players.alice!.pool.C, counters(poured, bottle, 'charge'), poured.objects[bottle]!.tapped]).toEqual([3, 0, true]);

    const stalker = field(g, 'Umbra Stalker');
    yard(g, 'Dark');
    yard(g, 'Dark');
    yard(g, 'Dark', 'bob');
    expect(size(g, stalker)).toEqual([4, 4]);

    const golem = field(g, 'Tribal Golem');
    const kinds = () => ['trample', 'haste', 'flying'].map((k) => has(g, golem, k));
    expect([kinds(), uses(g, golem).length]).toEqual([[false, false, false], 0]);
    field(g, 'Hound');
    field(g, 'Mage');
    field(g, 'Imp');
    expect([kinds(), uses(g, golem).length]).toEqual([[true, false, true], 1]);

    const snow = field(g, 'Snowfield');
    expect(now(g, snow).supertypes).toEqual(['Snow']);
    field(g, 'Melting');
    expect(now(g, snow).supertypes).toEqual([]);
  });
});

function card_(name: string, mana_cost: string) {
  return free(name, 'Instant', 'You gain 1 life.', { mana_cost });
}
