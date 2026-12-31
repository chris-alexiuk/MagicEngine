import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give } from './helpers.js';
import { lands, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at, attack, counters, dies, firsts, game, has, obj, option, owner, refused, say, zones } from './saying.js';
import { attacking, beast, blocking, bob, casts, every, first, free, later, mine, no, none, now, onto, pass, picks, plus, SHARE, these, upkeep, uses, yard } from './turns.js';
import { calm, field, hand, life, mana, pay, player, size, until, wear } from './scenes.js';

const alice = player('alice');
const mv = (g: GameState, who = 'alice') => g.zones.graveyard[who]!.length;

/** The list by how much cards are played, entries 1701 to 2288: the cards from H to P (grammar/crest.ts). */
describe('bound to what it helped', () => {
  it('Kjeldoran Elite Guard, Heart Wolf, Phantasmal Mount, War Barge: when it leaves this turn', () => {
    const g = game(['Kjeldoran Elite Guard', 'Heart Wolf', 'Phantasmal Mount', 'War Barge', beast('Smith', 'Dwarf')]);
    mana(g);
    const [guard, wolf, mount, barge] = ['Kjeldoran Elite Guard', 'Heart Wolf', 'Phantasmal Mount', 'War Barge'].map((n) => field(g, n));
    const [bear, smith, foe] = [field(g, 'Bear'), field(g, 'Smith'), field(g, 'Giant', 'bob')];
    expect([uses(g, guard!).length, uses(g, wolf!).length, uses(g, mount!).length > 0]).toEqual([0, 0, true]);
    const met = attacking(g, [bear, smith]);
    mana(met);
    const one = activate(met, guard!, /gets/, aim(bear));
    expect([size(one, bear), zone(dies(one, bear), guard!), zone(dies(one, smith), guard!)]).toEqual([[4, 4], 'graveyard', 'battlefield']);
    refused(() => activate(met, wolf!, /gets/, aim(bear)));
    const two = activate(met, wolf!, /gets/, aim(smith));
    expect([size(two, smith), has(two, smith, 'first_strike'), zone(dies(two, smith), wolf!)]).toEqual([[4, 2], true, 'graveyard']);

    refused(() => activate(g, mount!, /gets/, aim(foe)));
    const up = activate(g, mount!, /gets/, aim(bear));
    expect([size(up, bear), has(up, bear, 'flying')]).toEqual([[3, 3], true]);
    expect([zone(dies(up, mount!), bear), zone(dies(up, bear), mount!), zone(dies(later(up), mount!), bear)]).toEqual(['graveyard', 'graveyard', 'battlefield']);

    const sailing = activate(g, barge!, /islandwalk/, aim(foe));
    expect(has(sailing, foe, 'landwalk:island') || now(sailing, foe).keywords.length > 0).toBe(true);
    expect(zone(say(sailing, 'Smash', aim(barge!)).g, foe)).toBe('graveyard');
    expect(zone(say(g, 'Smash', aim(barge!)).g, foe)).toBe('battlefield');
  });

  it('Elkin Bottle, Grinning Totem, Erhnam Djinn, Xenic Poltergeist, Cycle of Life: until the next upkeep', () => {
    const g = game(['Elkin Bottle', 'Grinning Totem', 'Erhnam Djinn', 'Xenic Poltergeist', 'Cycle of Life']);
    mana(g);
    const [top] = onTop(g, 'alice', 'Bear');
    const bottle = field(g, 'Elkin Bottle');
    const s = activate(g, bottle, /Exile/);
    expect([zone(s, top!), casts(s, top!).length > 0]).toEqual(['exile', true]);
    const at_ = (step: string) => {
      const x = until(later(s), 'alice', step);
      mana(x);
      return casts(x, top!).length;
    };
    expect([at_('upkeep'), at_('main1')]).toEqual([0, 0]);

    const totem = field(g, 'Grinning Totem');
    const [land] = lands(g, 'bob', 0).concat(give(g, 'bob', 'Forest', 'library'));
    const t = activate(g, totem, /Search/, at('bob'), { search: { kind: 'search', objects: [land] } as never });
    expect([zone(t, land!), casts(t, land!).length]).toEqual(['exile', 1]);
    expect(zone(upkeep(t), land!)).toBe('graveyard');
    const played = settle(act(t, { type: 'play_land', player: 'alice', object: land! } as never));
    expect(zone(upkeep(played), land!)).toBe('battlefield');

    const [djinn, his] = [field(g, 'Erhnam Djinn'), field(g, 'Bear', 'bob')];
    const walk = upkeep(g);
    expect(now(walk, his).keywords.length).toBe(1);
    expect(now(until(later(walk), 'alice', 'draw'), his).keywords.length).toBe(1);
    expect(now(until(later(dies(walk, djinn)), 'alice', 'draw'), his).keywords.length).toBe(0);

    const [ghost, rock] = [field(g, 'Xenic Poltergeist'), field(g, 'Rock')];
    const alive = activate(g, ghost, /becomes/, aim(rock));
    expect([size(alive, rock), now(later(alive), rock).types, now(upkeep(alive), rock).types]).toEqual([[2, 2], ['Artifact', 'Creature'], ['Artifact']]);

    const cycle = field(g, 'Cycle of Life');
    refused(() => activate(g, cycle, /base power/, aim(ghost)));
    const cast = say(g, 'Giant');
    const small = activate(cast.g, cycle, /base power/, aim(cast.id));
    expect([size(small, cast.id), zone(small, cycle)]).toEqual([[0, 1], 'hand']);
    const grown = upkeep(small);
    expect([size(later(small), cast.id), size(grown, cast.id)]).toEqual([[0, 1], [6, 6]]);
  });

  it('Ertai’s Familiar, Spatial Binding: kept from phasing out', () => {
    const g = game(["Ertai's Familiar", 'Spatial Binding']);
    mana(g);
    const ghost = field(g, "Ertai's Familiar");
    const gone = mine(g);
    expect([gone.objects[ghost]!.phasedOut, mv(gone)]).toEqual(['directly', 3]);
    const held = mine(activate(g, ghost, /phase out/));
    expect([held.objects[ghost]!.phasedOut, mv(held)]).toEqual([undefined, 0]);
    expect(mine(held).objects[ghost]!.phasedOut).toBe('directly');
    const binding = field(g, 'Spatial Binding');
    const bound = activate(g, binding, /phase out/, aim(ghost));
    expect([life(bound, 'alice'), mine(bound).objects[ghost]!.phasedOut]).toEqual([[19], undefined]);
  });

  it('Gabriel Angelfire, Excavator: what it gains', () => {
    const g = game(['Gabriel Angelfire']);
    const gabriel = field(g, 'Gabriel Angelfire');
    const s = upkeep(g, option((p) => p.options.find((o) => /rampage/i.test(o))!));
    expect(has(s, gabriel, 'rampage')).toBe(true);
    const next = upkeep(s, option((p) => p.options.find((o) => /flying/i.test(o))!));
    expect([has(next, gabriel, 'rampage'), has(next, gabriel, 'flying')]).toEqual([false, true]);

    const h = game(['Excavator']);
    const [digger, isle, bear] = [field(h, 'Excavator'), lands(h, 'alice', 1, 'Island')[0]!, field(h, 'Bear')];
    lands(h, 'bob', 1, 'Island');
    const foe = field(h, 'Ogre', 'bob');
    const walks = activate(h, digger, /landwalk/, { costs: { sacrifice: [isle] }, ...aim(bear) });
    refused(() => blocking(walks, [bear], [[foe, bear]]));
    expect(blocking(h, [bear], [[foe, bear]]).combat).toBeTruthy();
  });
});

describe('spells', () => {
  it('Harmonic Convergence, Plow Under, Rebuking Ceremony: on top of their owners’ libraries', () => {
    const g = game(['Harmonic Convergence', 'Plow Under', 'Rebuking Ceremony']);
    mana(g);
    const [mineS, his, his2] = [field(g, 'Shrine'), field(g, 'Shrine', 'bob'), field(g, 'Shrine', 'bob')];
    const s = say(g, 'Harmonic Convergence', {}, every).g;
    expect([s.zones.library.alice![0], [...s.zones.library.bob!.slice(0, 2)].sort()]).toEqual([mineS, [his, his2].sort()]);
    const [a, b] = lands(g, 'bob', 2);
    const p = say(g, 'Plow Under', { targets: [[obj(a!), obj(b!)]] }, every).g;
    expect([...p.zones.library.bob!.slice(0, 2)].sort()).toEqual([a, b].sort());
    const [r, q] = [field(g, 'Rock', 'bob'), field(g, 'Rock')];
    const c = say(g, 'Rebuking Ceremony', { targets: [[obj(r), obj(q)]] }, every).g;
    expect([c.zones.library.bob![0], c.zones.library.alice![0]]).toEqual([r, q]);
  });

  it('Harvest Wurm, Nulltread Gargantuan, Knight of the Mists, Pattern Matcher: as they enter', () => {
    const g = game(['Harvest Wurm', 'Nulltread Gargantuan', 'Knight of the Mists', 'Pattern Matcher', beast('Squire', 'Knight')]);
    mana(g);
    const land = yard(g, 'Forest');
    const fed = say(g, 'Harvest Wurm', {}, pay(true));
    expect(zones(fed.g, fed.id, land)).toEqual(['battlefield', 'hand']);
    const starved = say(g, 'Harvest Wurm', {}, pay(false));
    expect(zones(starved.g, starved.id, land)).toEqual(['graveyard', 'graveyard']);

    const bear = field(g, 'Bear');
    const nul = say(g, 'Nulltread Gargantuan', {}, these(bear));
    expect(nul.g.zones.library.alice![0]).toBe(bear);

    const squire = field(g, 'Squire', 'bob');
    expect(zone(say(g, 'Knight of the Mists', {}, { ...pay(true), ...onto(squire) }).g, squire)).toBe('battlefield');
    expect(zone(say(g, 'Knight of the Mists', {}, { ...pay(false), ...onto(squire) }).g, squire)).toBe('graveyard');

    const [twin] = onTop(g, 'alice', 'Bear');
    const seen: string[][] = [];
    const found = say(g, 'Pattern Matcher', {}, { ...yes, search: (p) => (seen.push((p as unknown as { candidates: string[] }).candidates), { kind: 'search', objects: [twin!] }) as never });
    expect([zone(found.g, twin!), new Set(seen[0]!.map((x) => g.objects[x]!.card))]).toEqual(['hand', new Set(['Bear'])]);
  });

  it('Heretic’s Punishment, Hisoka, Mistfolk, Laquatus’s Disdain, Odds // Ends', () => {
    const g = game(["Heretic's Punishment", 'Hisoka, Minamo Sensei', 'Mistfolk', "Laquatus's Disdain", 'Odds // Ends']);
    mana(g);
    onTop(g, 'alice', 'Bear', 'Giant', 'Forest');
    const pun = field(g, "Heretic's Punishment");
    expect(life(activate(g, pun, /mill three/, at('bob')), 'bob')).toEqual([15]);

    const [hisoka, bear, giant] = [field(g, 'Hisoka, Minamo Sensei'), give(g, 'alice', 'Bear', 'hand'), give(g, 'alice', 'Giant', 'hand')];
    const spell = give(g, 'alice', 'Bear', 'hand');
    const cast = act(g, { type: 'cast', player: 'alice', object: spell } as never);
    const no2 = activate(cast, hisoka, /Counter/, { costs: { discard: [bear] }, ...aim(spell) });
    expect(zone(no2, spell)).toBe('graveyard');
    expect(zone(activate(cast, hisoka, /Counter/, { costs: { discard: [giant] }, ...aim(spell) }), spell)).toBe('battlefield');

    const folk = field(g, 'Mistfolk');
    const [shock, other] = [give(g, 'alice', 'Shock', 'hand'), give(g, 'alice', 'Shock', 'hand')];
    const aimed = act(g, { type: 'cast', player: 'alice', object: shock, ...aim(folk) } as never);
    expect(zones(activate(aimed, folk, /Counter/, aim(shock)), shock, folk)).toEqual(['graveyard', 'battlefield']);
    const elsewhere = act(g, { type: 'cast', player: 'alice', object: other, ...at('bob') } as never);
    refused(() => activate(elsewhere, folk, /Counter/, aim(other)));
    refused(() => say(elsewhere, "Laquatus's Disdain", aim(other)));

    const ends = act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Shock', 'hand'), ...at('bob') } as never);
    const target = (ends.stack[0] as { object: string }).object;
    const lost = new Set([0, 1, 2, 3, 4, 5].map((seed) => life(say({ ...structuredClone(ends), rng: seed * 7919 + 1 } as never, 'Odds // Ends', aim(target)).g, 'bob')[0]));
    expect([...lost].sort()).toEqual([16, 20]);
  });

  it('Identity Crisis, Last Rites, Lost Hours, Noggin Whack, Mind Extraction: their hand', () => {
    const g = game(['Identity Crisis', 'Last Rites', 'Lost Hours', 'Noggin Whack', 'Mind Extraction']);
    mana(g);
    g.zones.hand.bob = [];
    const [bear, shock, giant, cat] = ['Bear', 'Shock', 'Giant', 'Cat'].map((n) => give(g, 'bob', n, 'hand'));
    const old = yard(g, 'Bear', 'bob');
    expect(zones(say(g, 'Identity Crisis', at('bob')).g, bear!, giant!, old)).toEqual(['exile', 'exile', 'exile']);

    for (let i = 0; i < 2; i++) give(g, 'alice', 'Forest', 'hand');
    const mineNow = g.zones.hand.alice!.slice(0, 2);
    const rites = say(g, 'Last Rites', at('bob'), { ...picks((p) => (p.candidates.includes(bear!) ? [bear!, giant!] : mineNow)), discard: { kind: 'discard', objects: mineNow } as never }).g;
    expect([zones(rites, bear!, giant!, shock!), zones(rites, ...mineNow)]).toEqual([['graveyard', 'graveyard', 'hand'], ['graveyard', 'graveyard']]);

    const hours = say(g, 'Lost Hours', at('bob'), these(giant!)).g;
    expect(hours.zones.library.bob![2]).toBe(giant);

    const asked: string[] = [];
    const whack = say(g, 'Noggin Whack', at('bob'), {
      ...picks((p) => (asked.push(p.player), asked.length === 1 ? [bear!, shock!, cat!] : [bear!, cat!])),
    }).g;
    expect([asked, zones(whack, bear!, shock!, giant!, cat!)]).toEqual([['bob', 'alice'], ['graveyard', 'hand', 'hand', 'graveyard']]);

    const ogre = field(g, 'Ogre');
    const mind = say(g, 'Mind Extraction', { costs: { sacrifice: [ogre] }, ...at('bob') }, none).g;
    expect(zones(mind, bear!, shock!, giant!, cat!)).toEqual(['hand', 'graveyard', 'graveyard', 'hand']);
  });

  it('Illuminate, Magma Burst: by what was paid', () => {
    const g = game(['Illuminate', 'Magma Burst']);
    mana(g);
    const ogre = field(g, 'Ogre', 'bob');
    const held = hand(g);
    const [plain, burnt, read] = [[], [0], [1]].map((kicked) => say(g, 'Illuminate', { x: 2, ...aim(ogre), ...(kicked.length ? { kicked } : {}) }).g);
    expect([life(plain!, 'bob'), life(burnt!, 'bob'), life(read!, 'bob')]).toEqual([[20], [18], [20]]);
    expect(hand(read!) - held).toBe(4);

    const TWO = { extras: ['kicker'], costs: { sacrifice: lands(g, 'alice', 2) } };
    expect(zone(say(g, 'Magma Burst', aim(ogre)).g, ogre)).toBe('graveyard');
    const both = say(g, 'Magma Burst', { ...TWO, targets: [[obj(ogre)], [bob]] }).g;
    expect([zone(both, ogre), life(both, 'bob')]).toEqual(['graveyard', [17]]);
    refused(() => say(g, 'Magma Burst', { ...TWO, targets: [[bob], [bob]] }));
  });

  it('Kaervek’s Hex, Tropical Storm, Lava Storm, Meteor Shower, Living Inferno: damage', () => {
    const colors = (name: string, cost: string, text = '') => free(name, 'Creature — Spirit', text, { mana_cost: cost, power: '3', toughness: '5' });
    const g = game(["Kaervek's Hex", 'Tropical Storm', 'Lava Storm', 'Meteor Shower', 'Living Inferno', colors('Verdant', '{G}'), colors('Grave', '{B}'), colors('Rot', '{B}{G}'), colors('Plain', '{W}'), colors('Tide', '{U}'), colors('Gust', '{U}', 'Flying'), colors('Kite', '{W}', 'Flying')]);
    mana(g);
    const all = Object.fromEntries(['Verdant', 'Grave', 'Rot', 'Plain', 'Tide', 'Gust', 'Kite'].map((n) => [n, field(g, n, 'bob')]));
    const hurt = (x: GameState) => Object.fromEntries(Object.entries(all).map(([n, id]) => [n, x.objects[id]!.damage]));
    expect(hurt(say(g, "Kaervek's Hex").g)).toEqual({ Verdant: 2, Grave: 0, Rot: 1, Plain: 1, Tide: 1, Gust: 1, Kite: 1 });
    expect(hurt(say(g, 'Tropical Storm', { x: 2 }).g)).toEqual({ Verdant: 0, Grave: 0, Rot: 0, Plain: 0, Tide: 1, Gust: 3, Kite: 2 });

    const giant = field(g, 'Giant');
    const met = blocking(g, [giant], [[all.Plain!, giant]]);
    mana(met);
    const storm = (says: RegExp) => say(met, 'Lava Storm', {}, option((p) => p.options.find((o) => says.test(o))!)).g;
    expect([storm(/attacking/).objects[giant]!.damage, storm(/blocking/).objects[giant]!.damage, hurt(storm(/blocking/)).Plain]).toEqual([2, 0, 2]);

    const shower = say(g, 'Meteor Shower', { x: 2, targets: [[obj(all.Grave!), bob]], divide: [2, 1] }).g;
    expect([hurt(shower).Grave, life(shower, 'bob')]).toEqual([2, [19]]);

    const inferno = field(g, 'Living Inferno');
    const blaze = activate(g, inferno, /divided/, { targets: [[obj(all.Plain!), obj(all.Kite!)]], divide: [4, 4] });
    expect([hurt(blaze).Plain, hurt(blaze).Kite, zone(blaze, inferno)]).toEqual([4, 4, 'graveyard']);
  });

  it('Moratorium Stone, Perilous Predicament, Phosphorescent Feast, Planar Overlay', () => {
    const g = game(['Moratorium Stone', 'Perilous Predicament', 'Phosphorescent Feast', 'Planar Overlay', free('Servo', 'Artifact Creature — Servo', '', { power: '1', toughness: '1' })]);
    mana(g);
    const [stone, dead, twin, live, ogre] = [field(g, 'Moratorium Stone'), yard(g, 'Bear', 'bob'), yard(g, 'Bear'), field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob')];
    const s = activate(g, stone, /nonland/, aim(dead));
    expect(zones(s, dead, twin, live, ogre)).toEqual(['exile', 'exile', 'exile', 'battlefield']);

    const servo = field(g, 'Servo', 'bob');
    const p = say(g, 'Perilous Predicament', {}, { sacrifice: (x) => ({ kind: 'sacrifice', objects: [(x as unknown as { candidates: string[] }).candidates[0]] }) as never }).g;
    expect([zone(p, servo), [live, ogre].filter((x) => zone(p, x) === 'graveyard').length]).toEqual(['graveyard', 1]);

    g.zones.hand.alice = [];
    const a = give(g, 'alice', 'Bear', 'hand');
    give(g, 'alice', 'Shock', 'hand');
    expect(life(say(g, 'Phosphorescent Feast', {}, these(a)).g, 'alice')).toEqual([22]);

    const h = game(['Planar Overlay', free('Dual', 'Land — Island Swamp')]);
    mana(h);
    const [f1, f2] = lands(h, 'alice', 2);
    const [dual, his] = [field(h, 'Dual'), lands(h, 'bob', 1, 'Mountain')[0]!];
    const over = say(h, 'Planar Overlay', {}, first).g;
    expect([[f1!, f2!].filter((x) => zone(over, x) === 'hand').length, zones(over, dual, his)]).toEqual([1, ['hand', 'hand']]);
  });

  it('Feint, Guard Dogs, Kitsune Palliator, Hour of Glory', () => {
    const g = game(['Feint', 'Guard Dogs', 'Kitsune Palliator', 'Hour of Glory', free('Sun King', 'Legendary Creature — God', '', { power: '3', toughness: '3' })]);
    mana(g);
    const [giant, bear, cat] = [field(g, 'Giant'), field(g, 'Bear', 'bob'), field(g, 'Cat', 'bob')];
    const met = blocking(g, [giant], [[bear, giant], [cat, giant]]);
    mana(met);
    const calm_ = until(say(met, 'Feint', aim(giant)).g, 'alice', 'main2', SHARE);
    expect([zones(calm_, giant, bear, cat), calm_.objects[bear]!.tapped, calm_.objects[giant]!.damage]).toEqual([['battlefield', 'battlefield', 'battlefield'], true, 0]);

    const dogs = field(g, 'Guard Dogs');
    const [red, white] = [field(g, 'Ogre'), field(g, 'Cat')];
    const theirs = field(g, 'Giant', 'bob');
    const guarded = (x: string) => {
      const s = pass(attacking(until(g, 'bob', 'main1'), [theirs], {}, alice));
      mana(s);
      return life(until(activate(s, dogs, /Prevent/, aim(theirs), these(x)), 'bob', 'main2'), 'alice');
    };
    expect([guarded(red), guarded(white)]).toEqual([[20], [15]]);

    const fox = field(g, 'Kitsune Palliator');
    const soft = activate(g, fox, /Prevent/);
    const pained = say(say(soft, 'Pain', at('bob')).g, 'Pain', at('bob')).g;
    expect([life(pained, 'bob'), say(soft, 'Pain', aim(giant)).g.objects[giant]!.damage]).toEqual([[15], 2]);

    const [king, same] = [field(g, 'Sun King', 'bob'), give(g, 'bob', 'Sun King', 'hand')];
    expect(zones(say(g, 'Hour of Glory', aim(king), none).g, king, same)).toEqual(['exile', 'exile']);
    const held = give(g, 'bob', 'Bear', 'hand');
    expect(zones(say(g, 'Hour of Glory', aim(bear), none).g, bear, held)).toEqual(['exile', 'hand']);
  });
});

describe('what stands, and what sets it off', () => {
  it('Howling Galefang, Warden of the Beyond, Hundred-Battle Veteran, Mutagen Connoisseur, Oculus Whelp', () => {
    const g = game(['Howling Galefang', 'Warden of the Beyond', 'Hundred-Battle Veteran', 'Mutagen Connoisseur', 'Oculus Whelp', 'Brazen Borrower // Petty Theft', 'Delver of Secrets // Insectile Aberration']);
    mana(g);
    const [fang, warden, vet, mutant, whelp] = ['Howling Galefang', 'Warden of the Beyond', 'Hundred-Battle Veteran', 'Mutagen Connoisseur', 'Oculus Whelp'].map((n) => field(g, n));
    expect([has(g, fang!, 'haste'), size(g, warden!), size(g, vet!), size(g, mutant!)]).toEqual([false, [2, 2], [4, 2], [0, 5]]);
    give(g, 'alice', 'Bear', 'exile');
    expect(has(g, fang!, 'haste')).toBe(false);
    give(g, 'alice', 'Brazen Borrower // Petty Theft', 'exile');
    expect([has(g, fang!, 'haste'), size(g, warden!)]).toEqual([true, [2, 2]]);
    give(g, 'bob', 'Bear', 'exile');
    expect(size(g, warden!)).toEqual([4, 4]);
    plus(g, fang!, 1, 'shield');
    plus(g, warden!, 2, 'flying');
    expect(size(g, vet!)).toEqual([4, 2]);
    plus(g, fang!, 1, 'stun');
    expect(size(g, vet!)).toEqual([6, 6]);

    const cards = hand(g);
    expect(hand(dies(structuredClone(g), whelp!))).toBe(cards);
    const bug = field(g, 'Delver of Secrets // Insectile Aberration');
    Object.assign(g.objects[bug]!, { face: 1 });
    expect(size(g, mutant!)).toEqual([1, 5]);
    expect(hand(dies(structuredClone(g), whelp!))).toBe(cards + 1);
  });

  it('Justice, Lava Runner, Retromancer: back at whoever did it', () => {
    const g = game(['Justice', 'Lava Runner', 'Retromancer']);
    mana(g);
    field(g, 'Justice');
    const [ogre, bear] = [field(g, 'Ogre', 'bob'), field(g, 'Bear', 'bob')];
    const s = attack(until(g, 'bob', 'main1', pay(true)), [[ogre, alice], [bear, alice]]);
    expect(life(s, 'alice', 'bob')).toEqual([15, 17]);
    expect(life(say(g, 'Red Card', at('bob')).g, 'alice', 'bob')).toEqual([18, 18]);
    expect(life(say(g, 'Pain', at('bob')).g, 'alice', 'bob')).toEqual([20, 17]);

    const h = game(['Lava Runner', 'Retromancer']);
    mana(h, 'bob');
    const [runner, mancer, land] = [field(h, 'Lava Runner'), field(h, 'Retromancer'), lands(h, 'bob', 1)[0]!];
    const [a, b] = [say(pass(h), 'Shock', aim(runner), firsts, 'hand', 'bob').g, say(pass(h), 'Shock', aim(mancer), firsts, 'hand', 'bob').g];
    expect([zone(a, land), zone(b, land), life(b, 'bob')]).toEqual(['graveyard', 'battlefield', [17]]);
  });

  it('Joven’s Ferrets, Mtenda Lion, Kemba’s Legion: in combat', () => {
    const g = game(["Joven's Ferrets", 'Mtenda Lion', "Kemba's Legion"]);
    const [ferrets, lion, legion] = [field(g, "Joven's Ferrets"), field(g, 'Mtenda Lion'), field(g, "Kemba's Legion")];
    const [bear, ogre] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob')];
    const s = attack(g, [[ferrets, bob]], [[bear, ferrets]]);
    expect([s.objects[bear]!.tapped, s.objects[ogre]!.tapped]).toEqual([true, false]);
    const next = later(s);
    expect([next.objects[bear]!.tapped, until(until(next, 'alice', 'main1'), 'bob', 'main1').objects[bear]!.tapped]).toEqual([true, false]);

    expect(life(attack(g, [[lion, bob]], [], pay(false)), 'bob')).toEqual([18]);
    const paid = structuredClone(g);
    lands(paid, 'bob', 1, 'Island');
    expect(life(attack(paid, [[lion, bob]], [], pay(true)), 'bob')).toEqual([20]);

    const both = (x: GameState) => blocking(until(x, 'bob', 'main1'), [bear, ogre], [[legion, bear], [legion, ogre]], {}, alice);
    refused(() => both(g));
    const sword = field(g, 'Sword');
    refused(() => both(g));
    g.objects[sword]!.attachedTo = { id: legion, zcc: 0 };
    expect(both(g).combat).toBeTruthy();
  });

  it('Keldon Twilight, Killer Instinct, Paroxysm, Malignant Growth, Monsoon: turn by turn', () => {
    const g = game(['Keldon Twilight']);
    mana(g);
    field(g, 'Keldon Twilight');
    const [old, foe] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    const fresh = say(g, 'Cat');
    const idle = until(fresh.g, 'bob', 'upkeep', firsts);
    expect(zones(idle, old, fresh.id, foe)).toEqual(['graveyard', 'battlefield', 'battlefield']);
    expect(zone(until(attack(g, [[old, bob]]), 'bob', 'upkeep', firsts), old)).toBe('battlefield');
    expect(zone(until(g, 'alice', 'upkeep', firsts), foe)).toBe('graveyard');

    const h = game(['Killer Instinct', 'Paroxysm']);
    field(h, 'Killer Instinct');
    const top = onTop(h, 'alice', 'Giant')[0]!;
    const here = until(later(h), 'alice', 'draw');
    expect([zone(here, top), has(here, top, 'haste')]).toEqual(['battlefield', true]);
    expect(zone(until(here, 'bob', 'upkeep'), top)).toBe('graveyard');

    const ogre = field(h, 'Ogre', 'bob');
    wear(h, 'Paroxysm', ogre);
    onTop(h, 'bob', 'Forest');
    expect(zone(until(h, 'bob', 'draw'), ogre)).toBe('graveyard');
    onTop(h, 'bob', 'Shock');
    expect(size(until(h, 'bob', 'draw'), ogre)).toEqual([6, 6]);

    const m = game(['Malignant Growth', 'Monsoon']);
    const growth = field(m, 'Malignant Growth');
    plus(m, growth, 2, 'growth');
    const grown = until(m, 'bob', 'main1');
    expect([life(grown, 'bob', 'alice'), hand(grown, 'bob') - hand(m, 'bob')]).toEqual([[18, 20], 3]);

    const r = game(['Monsoon']);
    field(r, 'Monsoon');
    const [, sea] = lands(r, 'bob', 2, 'Island');
    lands(r, 'alice', 1, 'Island');
    const wet = until(until(r, 'bob', 'main1'), 'alice', 'upkeep');
    expect([life(wet, 'alice', 'bob'), wet.objects[sea!]!.tapped]).toEqual([[19, 18], true]);
  });

  it('Mist of Stagnation, Purgatory, Mangara’s Blessing, Pitchstone Wall', () => {
    const g = game(['Mist of Stagnation']);
    field(g, 'Mist of Stagnation');
    const own = lands(g, 'alice', 3);
    own.forEach((x) => (g.objects[x]!.tapped = true));
    yard(g, 'Bear');
    yard(g, 'Bear');
    const s = upkeep(g, picks((p) => own.filter((x) => p.candidates.includes(x)).slice(0, p.max)));
    expect(own.filter((x) => !s.objects[x]!.tapped).length).toBe(2);

    const h = game(['Purgatory', "Mangara's Blessing", 'Pitchstone Wall', free('Toss', 'Sorcery', 'Discard a card.')]);
    mana(h);
    field(h, 'Purgatory');
    const bear = field(h, 'Bear');
    const gone = dies(h, bear);
    expect(zone(gone, bear)).toBe('exile');
    const later_ = structuredClone(gone);
    lands(later_, 'alice', 4);
    const back = upkeep(later_, pay(true));
    expect([zone(back, bear), life(back, 'alice')]).toEqual(['battlefield', [18]]);

    h.zones.hand.alice = [];
    const bless = give(h, 'alice', "Mangara's Blessing", 'hand');
    const only = (id: string): Kinds => ({ discard: { kind: 'discard', objects: [id] } as never });
    const own_ = say(h, 'Toss', {}, only(bless)).g;
    expect([life(own_, 'alice'), zone(until(own_, 'bob', 'upkeep'), bless)]).toEqual([[20], 'graveyard']);

    h.zones.battlefield = h.zones.battlefield.filter((x) => h.objects[x]!.card !== 'Purgatory');
    const wall = field(h, 'Pitchstone Wall');
    const card_ = give(h, 'alice', 'Giant', 'hand');
    const kept = say(h, 'Toss', {}, { ...only(card_), ...yes }).g;
    expect(zones(kept, wall, card_)).toEqual(['graveyard', 'hand']);
    expect(zones(say(h, 'Toss', {}, { ...only(card_), ...no }).g, wall, card_)).toEqual(['battlefield', 'graveyard']);
  });

  it('Mangara’s Blessing: thrown away by an opponent', () => {
    const g = game(["Mangara's Blessing", free('Rot', 'Instant', 'Target player discards a card.')]);
    mana(g, 'bob');
    g.zones.hand.alice = [];
    const bless = give(g, 'alice', "Mangara's Blessing", 'hand');
    const s = say(pass(g), 'Rot', at('alice'), { discard: { kind: 'discard', objects: [bless] } as never }, 'hand', 'bob').g;
    expect([life(s, 'alice'), zone(s, bless)]).toEqual([[22], 'graveyard']);
    expect(zone(until(s, 'bob', 'upkeep'), bless)).toBe('hand');
  });

  it('Mount Velus Manticore, Muse Vessel, Ouphe Vandals, Giant Albatross', () => {
    const g = game(['Mount Velus Manticore', 'Muse Vessel', 'Ouphe Vandals', 'Giant Albatross', free('Servo', 'Artifact Creature — Servo', '', { power: '1', toughness: '1' }), free('Ping', 'Artifact', '{T}: Ping deals 1 damage to any target.')]);
    mana(g);
    field(g, 'Mount Velus Manticore');
    const servo = give(g, 'alice', 'Servo', 'hand');
    const s = until(settle(g, {}), 'alice', 'end', { ...yes, discard: { kind: 'discard', objects: [servo] } as never, trigger_targets: { kind: 'trigger_targets', targets: [[bob]] } as never });
    expect([zone(s, servo), life(s, 'bob')]).toEqual(['graveyard', [18]]);

    const vessel = field(g, 'Muse Vessel');
    const his = give(g, 'bob', 'Bear', 'hand');
    const taken = activate(g, vessel, /exiles/, at('bob'), these(his));
    const free_ = activate(taken, vessel, /Choose a card/, {}, first);
    mana(free_);
    expect([zone(taken, his), casts(taken, his).length, casts(free_, his).length > 0, casts(mine(free_, no), his).length]).toEqual(['exile', 0, true, 0]);

    const [vandal, ping] = [field(g, 'Ouphe Vandals'), field(g, 'Ping', 'bob')];
    const his2 = until(g, 'bob', 'main1', no);
    const shot = act(his2, { ...uses(his2, ping, 'bob')[0]!, targets: [[alice]] } as never);
    const ready = pass(shot, 'bob');
    mana(ready);
    const stopped = activate(ready, vandal, /Counter/, { targets: [[{ kind: 'ability', entry: (ready.stack[0] as { id: string }).id }]] });
    expect([life(stopped, 'alice'), zone(stopped, ping)]).toEqual([[20], 'graveyard']);

    const h = game(['Giant Albatross']);
    mana(h);
    const [bird, ogre, bear] = [field(h, 'Giant Albatross'), field(h, 'Ogre', 'bob'), field(h, 'Bear', 'bob')];
    const fight = (r: Kinds) => {
      const x = until(h, 'bob', 'main1');
      lands(x, 'alice', 2, 'Island');
      return attack(x, [[ogre, alice], [bear, alice]], [[bird, ogre]], r);
    };
    const answer = (theirs: boolean): Kinds => ({ pay: (p) => ({ kind: 'pay', pay: p.player === 'alice' || theirs }) as never });
    expect(zones(fight(answer(false)), bird, ogre, bear)).toEqual(['graveyard', 'graveyard', 'battlefield']);
    const kept = fight(answer(true));
    expect([zones(kept, ogre), life(kept, 'bob')]).toEqual([['battlefield'], [18]]);
  });

  it('Hedron Alignment, Giant Slug, Illusionary Presence, Barbarian Guides', () => {
    const g = game(['Hedron Alignment']);
    const N = 'Hedron Alignment';
    field(g, N);
    yard(g, N);
    give(g, 'alice', N, 'exile');
    expect(upkeep(g, { ...yes, ...none }).winner ?? null).toBe(null);
    give(g, 'alice', N, 'hand');
    expect(upkeep(g, { ...no, ...none }).players.bob!.lost).toBe(false);
    const won = settle(later(g), { ...calm, ...yes, ...none }, (x) => !!x.players.bob!.lost || (x.active === 'alice' && x.step === 'draw'));
    expect(won.players.bob!.lost).toBe(true);

    const h = game(['Giant Slug', 'Illusionary Presence', 'Barbarian Guides', free('Tundra Isle', 'Snow Land — Island'), free('Sands', 'Land — Desert')]);
    mana(h);
    const [slug, ghost, guides, bear, foe] = [field(h, 'Giant Slug'), field(h, 'Illusionary Presence'), field(h, 'Barbarian Guides'), field(h, 'Bear'), field(h, 'Ogre', 'bob')];
    lands(h, 'alice', 3, 'Island');
    const say_ = (word: RegExp): Kinds => ({ ...pay(true), ...option((p) => p.options.find((o) => word.test(o))!) });
    const open = (x: GameState, id: string) => {
      try {
        blocking(x, [id], [[foe, id]]);
        return true;
      } catch {
        return false;
      }
    };
    lands(h, 'bob', 1, 'Island');
    field(h, 'Sands', 'bob');
    const spent = act(h, { ...uses(h, slug)[0]!, autoTap: true } as never);
    const wet = until(later(settle(spent), say_(/Island/)), 'alice', 'main1', say_(/Island/));
    expect([open(wet, slug), open(wet, ghost), open(wet, bear)]).toEqual([false, false, true]);
    expect(open(mine(h, say_(/Forest/)), ghost)).toBe(true);
    expect(open(mine(h, say_(/Desert/)), ghost)).toBe(false);
    const led = (x: GameState) => activate(x, guides, /land type/, aim(bear), say_(/Island/));
    expect(open(led(h), bear)).toBe(true);
    field(h, 'Tundra Isle', 'bob');
    expect(open(led(h), bear)).toBe(false);
    expect(zone(until(led(h), 'bob', 'upkeep'), bear)).toBe('hand');
  });

  it('Storm Elemental, Phyrexian Devourer: only the card exiled for it counts', () => {
    const g = game(['Storm Elemental', 'Phyrexian Devourer', beast('Dray', 'Ox', '{3}'), free('Tundra Isle', 'Snow Land — Island'), free('Crow', 'Creature — Bird', 'Flying', { power: '1', toughness: '1' })]);
    mana(g);
    const [storm, bird] = [field(g, 'Storm Elemental'), field(g, 'Crow', 'bob')];
    onTop(g, 'alice', 'Tundra Isle', 'Forest', 'Bear');
    const once = activate(g, storm, /snow land/);
    expect([size(once, storm), size(activate(once, storm, /snow land/), storm)]).toEqual([[4, 5], [4, 5]]);
    const tapped = activate(g, storm, /Tap target/, aim(bird));
    expect([tapped.objects[bird]!.tapped, tapped.zones.exile.length]).toEqual([true, 1]);

    const eater = field(g, 'Phyrexian Devourer');
    onTop(g, 'alice', 'Dray', 'Forest');
    const fed = activate(g, eater, /counters/);
    expect([counters(fed, eater), counters(activate(fed, eater, /counters/), eater)]).toEqual([3, 3]);
  });
});
