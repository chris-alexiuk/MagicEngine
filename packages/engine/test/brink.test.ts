import { describe, expect, it } from 'vitest';
import { settle } from './cedh.js';
import { act, give } from './helpers.js';
import { lands, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at, attack, counters, dies, enters, firsts, game, has, named, obj, option, owner, refused, say, zones } from './saying.js';
import { attacking, beast, blocking, bob, casts, declare, ending, equip, every, first, free, later, mine, no, none, now, onto, pass, plus, these, upkeep, uses, useIts, yard } from './turns.js';
import { field, hand, life, mana, pay, player, size, until, wear } from './scenes.js';

const RUIN = free('Ruin', 'Instant', 'Destroy target enchantment.');

/** The list by how much cards are played, entries 1701 to 2288: the cards from A to G (grammar/brink.ts). */
describe('what a creature or a token becomes', () => {
  it('Ageless Sentinels: a Bird Giant without defender, for good', () => {
    const g = game(['Ageless Sentinels']);
    const [wall, foe] = [field(g, 'Ageless Sentinels'), field(g, 'Bear', 'bob')];
    const s = attack(until(g, 'bob', 'main1'), [[foe, player('alice')]], [[wall, foe]]);
    expect([now(s, wall).subtypes, has(s, wall, 'defender'), has(s, wall, 'flying')]).toEqual([['Bird', 'Giant'], false, true]);
    expect(has(until(s, 'alice', 'main1'), wall, 'defender')).toBe(false);
  });

  it('Broken Visage, Gemini Engine: a token of its power and its toughness', () => {
    const g = game(['Broken Visage', 'Gemini Engine', free('Crab', 'Creature — Crab', '', { power: '1', toughness: '5' })]);
    mana(g);
    const crab = field(g, 'Crab', 'bob');
    refused(() => say(g, 'Broken Visage', aim(crab)));
    const fightOn = pass(attacking(until(g, 'bob', 'main1'), [crab], {}, player('alice')));
    mana(fightOn);
    const s = say(fightOn, 'Broken Visage', aim(crab)).g;
    const [spirit] = tokens(s, 'alice', 'Spirit Token');
    expect([zone(s, crab), size(s, spirit!)]).toEqual(['graveyard', [1, 5]]);
    expect(zone(until(s, 'bob', 'cleanup'), spirit!)).not.toBe('battlefield');

    const engine = field(g, 'Gemini Engine');
    plus(g, engine, 1);
    const e = attacking(g, [engine]);
    const [twin] = tokens(e, 'alice', 'Twin');
    expect([size(e, twin!), now(e, twin!).types]).toEqual([[4, 5], ['Artifact', 'Creature']]);
    const done = until(e, 'alice', 'main2');
    expect([life(done, 'bob'), zone(done, twin!)]).toEqual([[12], undefined]);
  });

  it('Animate Artifact, Domineer, Emergent Haunting, Flowstone Sculpture', () => {
    const g = game(['Animate Artifact', 'Domineer', 'Emergent Haunting', 'Flowstone Sculpture']);
    mana(g);
    const rock = field(g, 'Rock', 'bob');
    wear(g, 'Animate Artifact', rock);
    expect([now(g, rock).types.includes('Creature'), size(g, rock)]).toEqual([true, [2, 2]]);
    const mineNow = say(g, 'Domineer', aim(rock)).g;
    expect(owner(mineNow, rock)).toEqual(['alice']);
    refused(() => say(g, 'Domineer', aim(field(g, 'Bear', 'bob'))));

    const haunt = field(g, 'Emergent Haunting');
    expect(size(ending(settle(g), {}), haunt)).toEqual([3, 3]);
    const quiet = ending(g);
    expect(now(settle(quiet, {}, (x) => !x.stack.length), haunt).types).toEqual(['Enchantment', 'Creature']);
    const spoken = ending(say(g, 'Bear').g);
    expect(now(settle(spoken, {}, (x) => !x.stack.length), haunt).types).toEqual(['Enchantment']);

    const shape = field(g, 'Flowstone Sculpture');
    give(g, 'alice', 'Bear', 'hand');
    const flies = activate(g, shape, /Discard/, {}, { ...firsts, ...option((p) => p.options.find((o) => /flying/i.test(o))!) });
    expect([has(flies, shape, 'flying'), has(later(flies), shape, 'flying'), size(flies, shape)]).toEqual([true, true, [4, 4]]);
    expect(size(activate(g, shape, /Discard/, {}, { ...firsts, ...option((p) => p.options.find((o) => /counter/i.test(o))!) }), shape)).toEqual([5, 5]);
  });

  it('Assembly-Worker, Bioplasm, Beast Mode, Common Cause', () => {
    const g = game(['Assembly-Worker', 'Bioplasm', 'Beast Mode', 'Common Cause']);
    mana(g);
    const [one, two, bear] = [field(g, 'Assembly-Worker'), field(g, 'Assembly-Worker'), field(g, 'Bear')];
    expect(size(activate(g, one, /gets/, aim(two)), two)).toEqual([3, 3]);
    refused(() => activate(g, one, /gets/, aim(bear)));
    onTop(g, 'alice', 'Giant');
    const ooze = field(g, 'Bioplasm');
    const s = attacking(g, [ooze]);
    expect([size(s, ooze), s.zones.exile.length]).toEqual([[9, 9], 1]);
    const plain = structuredClone(g);
    onTop(plain, 'alice', 'Forest');
    expect(size(attacking(plain, [ooze]), ooze)).toEqual([4, 4]);

    expect([counters(say(g, 'Beast Mode', aim(bear)).g, bear), size(say(g, 'Beast Mode', aim(bear)).g, bear)]).toEqual([0, [4, 4]]);
    const h = game(['Common Cause']);
    const green = field(h, 'Bear');
    field(h, 'Common Cause');
    field(h, 'Rock');
    expect(size(h, green)).toEqual([4, 4]);
    field(h, 'Giant', 'bob');
    expect(size(h, green)).toEqual([2, 2]);
  });

  it('Clockwork Avian and its kin: up to X counters, never past what it came with', () => {
    const g = game(['Clockwork Avian', 'Clockwork Beast', 'Clockwork Steed', 'Clockwork Swarm']);
    for (const [name, most] of [['Clockwork Avian', 4], ['Clockwork Beast', 7], ['Clockwork Steed', 4], ['Clockwork Swarm', 4]] as const) {
      const s = structuredClone(g);
      mana(s);
      const made = say(s, name);
      expect(counters(made.g, made.id, '+1/+0')).toBe(most);
      const spent = until(made.g, 'bob', 'main1');
      spent.objects[made.id]!.counters['+1/+0'] = most - 2;
      const at_ = until(spent, 'alice', 'upkeep');
      mana(at_);
      const asked: string[][] = [];
      const fill = (x: number) => activate(at_, made.id, /Put up to X/, { x }, option((p) => (asked.push(p.options), p.options.at(-1)!)));
      expect([counters(fill(1), made.id, '+1/+0'), counters(fill(5), made.id, '+1/+0'), asked.at(-1)]).toEqual([most - 1, most, ['0', '1', '2']]);
      expect(uses(s, made.id)).toEqual([]);
    }
  });

  it('Ana Battlemage: each kicker its own', () => {
    const g = game(['Ana Battlemage']);
    mana(g);
    const ogre = field(g, 'Ogre', 'bob');
    for (let i = 0; i < 4; i++) give(g, 'bob', 'Bear', 'hand');
    const none_ = say(g, 'Ana Battlemage').g;
    expect([hand(none_, 'bob'), life(none_, 'bob')]).toEqual([hand(g, 'bob'), [20]]);
    const both = say(g, 'Ana Battlemage', { kicked: [0, 1] }, { ...firsts, trigger_targets: (p) => ({ kind: 'trigger_targets', targets: [[/player discards/.test((p as { text: string }).text) ? bob : obj(ogre)]] }) as never });
    expect([hand(g, 'bob') - hand(both.g, 'bob'), life(both.g, 'bob'), both.g.objects[ogre]!.tapped]).toEqual([3, [17], true]);
  });
});

describe('libraries, hands and graveyards', () => {
  it('Agonizing Memories, Painful Memories, Discordant Dirge: your choice from their hand', () => {
    const g = game(['Agonizing Memories', 'Painful Memories', 'Discordant Dirge']);
    mana(g);
    g.zones.hand.bob = [];
    const [a, b, c] = ['Bear', 'Ogre', 'Giant'].map((n) => give(g, 'bob', n, 'hand'));
    const two = say(g, 'Agonizing Memories', at('bob'), these(a!, c!)).g;
    expect([two.zones.hand.bob, [...two.zones.library.bob!.slice(0, 2)].sort()]).toEqual([[b], [a, c].sort()]);
    const one = say(g, 'Painful Memories', at('bob'), these(b!)).g;
    expect([one.zones.library.bob![0], hand(one, 'bob')]).toEqual([b, 2]);
    refused(() => say(g, 'Painful Memories', at('alice')));

    const dirge = field(g, 'Discordant Dirge');
    plus(g, dirge, 2, 'verse');
    const all = activate(g, dirge, /Look/, at('bob'), these(a!, b!, c!));
    expect(zones(all, a!, b!, c!)).toEqual(['graveyard', 'graveyard', 'hand']);
    expect(hand(activate(g, dirge, /Look/, at('bob'), none), 'bob')).toBe(3);
  });

  it('Ashnod’s Cylix, Browse, Eye of Yawgmoth, Balshan Beguiler: the top cards', () => {
    const g = game(["Ashnod's Cylix", 'Browse', 'Eye of Yawgmoth', 'Balshan Beguiler']);
    mana(g);
    const cylix = field(g, "Ashnod's Cylix");
    const [x, y, z] = onTop(g, 'bob', 'Bear', 'Ogre', 'Giant');
    const asked: string[] = [];
    const s = activate(g, cylix, /looks/, at('bob'), { choose_objects: (p) => (asked.push(p.player as string), { kind: 'choose_objects', objects: [y!] }) as never });
    expect([asked, s.zones.library.bob![0], zones(s, x!, z!)]).toEqual([['bob'], y, ['exile', 'exile']]);

    const browse = field(g, 'Browse');
    const own = onTop(g, 'alice', 'Bear', 'Ogre', 'Giant', 'Cat', 'Rock');
    const b = activate(g, browse, /Look/, {}, these(own[2]!));
    expect(zones(b, ...own)).toEqual(['exile', 'exile', 'hand', 'exile', 'exile']);

    const [eye, ogre] = [field(g, 'Eye of Yawgmoth'), field(g, 'Ogre')];
    const e = activate(g, eye, /Reveal/, { costs: { sacrifice: [ogre] } }, these(own[0]!));
    expect(zones(e, ...own)).toEqual(['hand', 'exile', 'exile', 'library', 'library']);

    const thief = field(g, 'Balshan Beguiler');
    const t = attack(g, [[thief, bob]], [], these(y!));
    expect([zone(t, y!), t.zones.library.bob![0]]).toEqual(['graveyard', x]);
  });

  it('Assembly Hall, Candles of Leng, Aven Windreader, Archaic’s Agony', () => {
    const g = game(['Assembly Hall', 'Candles of Leng', 'Aven Windreader', "Archaic's Agony"]);
    mana(g);
    g.zones.hand.alice = [];
    const [bear, twin] = [give(g, 'alice', 'Bear', 'hand'), onTop(g, 'alice', 'Bear')[0]!];
    give(g, 'alice', 'Shock', 'hand');
    const hall = field(g, 'Assembly Hall');
    const found = activate(g, hall, /Reveal/, {}, { ...these(bear), search: { kind: 'search', objects: [twin] } as never });
    expect(zone(found, twin)).toBe('hand');

    const candles = field(g, 'Candles of Leng');
    expect(zone(activate(g, candles, /Reveal/), twin)).toBe('hand');
    yard(g, 'Bear');
    expect(zone(activate(g, candles, /Reveal/), twin)).toBe('graveyard');
    expect(hand(activate(g, field(g, 'Aven Windreader'), /reveals/, at('bob')))).toBe(2);

    const h = game(["Archaic's Agony"]);
    Object.assign(h.players.alice!.pool, { W: 1, U: 1, B: 1, R: 1, G: 1 });
    const [cat, tops] = [field(h, 'Cat', 'bob'), onTop(h, 'alice', 'Bear', 'Ogre', 'Giant', 'Cat', 'Rock')];
    const five = say(h, "Archaic's Agony", aim(cat)).g;
    expect(zones(five, cat, ...tops)).toEqual(['graveyard', 'exile', 'exile', 'exile', 'exile', 'library']);
    const next = mine(five);
    mana(next);
    expect([casts(next, tops[0]!).length > 0, casts(mine(next), tops[0]!).length]).toEqual([true, 0]);
  });

  it('False Memories, First Contact, Azra Bladeseeker, Anthropede', () => {
    const g = game(['False Memories', 'First Contact', 'Azra Bladeseeker', 'Anthropede', free('Cellar', 'Enchantment — Room')]);
    mana(g);
    const kept = yard(g, 'Bear');
    const s = say(g, 'False Memories').g;
    expect(s.zones.graveyard.alice!.length).toBe(9);
    const gone = until(s, 'bob', 'upkeep', picksBut(kept));
    expect([gone.zones.graveyard.alice!.length, zone(gone, kept)]).toEqual([2, 'graveyard']);

    onTop(g, 'alice', 'Bear', 'Shock', 'Shock', 'Shock');
    expect(life(say(g, 'First Contact', {}, first).g, 'alice')).toEqual([22]);
    expect(life(say(say(g, 'Insight').g, 'First Contact', {}, first).g, 'alice')).toEqual([20]);

    const blade = say(g, 'Azra Bladeseeker', {}, { ...yes, ...firsts });
    expect(blade.g.zones.graveyard.alice!.length).toBe(g.zones.graveyard.alice!.length + 1);
    expect(hand(blade.g)).toBe(hand(g) - 1);

    const room = field(g, 'Cellar', 'bob');
    const paid = say(g, 'Anthropede', {}, { ...no, ...pay(true), ...onto(room) }).g;
    expect([zone(paid, room), hand(paid)]).toEqual(['graveyard', hand(g) - 1]);
    const dropped = say(g, 'Anthropede', {}, { ...yes, ...firsts, ...onto(room) }).g;
    expect([zone(dropped, room), hand(dropped)]).toEqual(['graveyard', hand(g) - 2]);
    expect(zone(say(g, 'Anthropede', {}, { ...no, ...pay(false) }).g, room)).toBe('battlefield');
  });

  it('Desecrator Hag, Deicide, Guiding Spirit, Barrow Ghoul, Gravegouger', () => {
    const g = game(['Desecrator Hag', 'Deicide', 'Guiding Spirit', 'Barrow Ghoul', 'Gravegouger', free('Sun God', 'Legendary Enchantment — God')]);
    mana(g);
    const [bear, giant, twin] = [yard(g, 'Bear'), yard(g, 'Giant'), yard(g, 'Giant')];
    expect(zones(say(g, 'Desecrator Hag', {}, these(twin)).g, bear, giant, twin)).toEqual(['graveyard', 'graveyard', 'hand']);

    const [god, other, third] = [field(g, 'Sun God', 'bob'), give(g, 'bob', 'Sun God', 'hand'), onTop(g, 'bob', 'Sun God')[0]!];
    expect(zones(say(g, 'Deicide', aim(god), every).g, god, other, third)).toEqual(['exile', 'exile', 'exile']);
    const shrine = field(g, 'Shrine', 'bob');
    const same = give(g, 'bob', 'Shrine', 'hand');
    expect(zones(say(g, 'Deicide', aim(shrine), every).g, shrine, same)).toEqual(['exile', 'hand']);

    const spirit = field(g, 'Guiding Spirit');
    expect(activate(g, spirit, /top/, at('alice')).zones.library.alice![0]).toBe(twin);
    const noncreature = structuredClone(g);
    const shock = yard(noncreature, 'Shock');
    expect(zone(activate(noncreature, spirit, /top/, at('alice')), shock)).toBe('graveyard');

    const ghoul = field(g, 'Barrow Ghoul');
    expect(zones(upkeep(g, pay(true)), ghoul, twin, giant)).toEqual(['battlefield', 'exile', 'graveyard']);
    expect(zones(upkeep(g, pay(false)), ghoul, twin)).toEqual(['graveyard', 'graveyard']);

    const eats = say(g, 'Gravegouger', {}, onto2(bear, giant));
    expect(zones(eats.g, bear, giant)).toEqual(['exile', 'exile']);
    expect(zones(dies(eats.g, eats.id), bear, giant)).toEqual(['graveyard', 'graveyard']);
  });

  it('Bazaar of Wonders, Parallax Nexus, Delif’s Cube, Ashen Ghoul', () => {
    const g = game(['Bazaar of Wonders', 'Parallax Nexus', "Delif's Cube", 'Ashen Ghoul', RUIN]);
    mana(g);
    const old = yard(g, 'Bear', 'bob');
    const made = say(g, 'Bazaar of Wonders').g;
    expect(zone(made, old)).toBe('exile');
    const one = say(made, 'Bear');
    expect(zone(one.g, one.id)).toBe('battlefield');
    const two = say(one.g, 'Bear');
    expect(zone(two.g, two.id)).toBe('graveyard');

    const nexus = say(g, 'Parallax Nexus');
    const held = give(nexus.g, 'bob', 'Giant', 'hand');
    const taken = activate(nexus.g, nexus.id, /exiles/, at('bob'), these(held));
    expect([zone(taken, held), counters(taken, nexus.id, 'fade')]).toEqual(['exile', 4]);
    const gone = say(taken, 'Ruin', aim(nexus.id)).g;
    expect([zone(gone, nexus.id), zone(gone, held)]).toEqual(['graveyard', 'hand']);

    const [cube, bear] = [field(g, "Delif's Cube"), field(g, 'Bear')];
    const set = activate(g, cube, /This turn/, aim(bear));
    const free_ = attack(set, [[bear, bob]]);
    expect([counters(free_, cube, 'cube'), life(free_, 'bob')]).toEqual([1, [20]]);
    const foe = field(set, 'Ogre', 'bob');
    expect(counters(attack(set, [[bear, bob]], [[foe, bear]]), cube, 'cube')).toBe(0);
    expect(uses(g, cube).length).toBe(1);

    const h = game(['Ashen Ghoul']);
    const ghoul = yard(h, 'Ashen Ghoul');
    for (let i = 0; i < 2; i++) yard(h, 'Bear');
    const at2 = until(later(h), 'alice', 'upkeep');
    mana(at2);
    expect(uses(at2, ghoul)).toEqual([]);
    yard(h, 'Bear');
    const at3 = until(later(h), 'alice', 'upkeep');
    mana(at3);
    expect(zone(activate(at3, ghoul, /Return/), ghoul)).toBe('battlefield');
  });
});

/** Any but this one. */
const picksBut = (kept: string): Kinds => ({ choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as unknown as { candidates: string[]; min: number }).candidates.filter((x) => x !== kept).slice(0, (p as unknown as { min: number }).min) }) as never });
/** One trigger with these targets. */
const onto2 = (...ids: string[]): Kinds => ({ trigger_targets: { kind: 'trigger_targets', targets: [ids.map(obj)] } as never });

describe('damage, and what it takes with it', () => {
  it('Banshee, Eternal Flame, Coalborn Entity, Fiery Bombardment, Farrel’s Mantle', () => {
    const g = game(['Banshee', 'Eternal Flame', 'Coalborn Entity', 'Fiery Bombardment', "Farrel's Mantle", free('Rats', 'Sorcery', 'Create a 1/1 black Rat creature token.')]);
    mana(g);
    const banshee = field(g, 'Banshee');
    expect(life(activate(g, banshee, /half/, { x: 5, ...at('bob') }), 'bob', 'alice')).toEqual([18, 17]);
    lands(g, 'alice', 5, 'Mountain');
    expect(life(say(g, 'Eternal Flame', at('bob')).g, 'bob', 'alice')).toEqual([15, 17]);
    refused(() => say(g, 'Eternal Flame', at('alice')));

    const coal = field(g, 'Coalborn Entity');
    const bear = field(g, 'Bear', 'bob');
    const rats = say(g, 'Rats').g;
    const [rat] = tokens(rats, 'alice', 'Rat Token');
    expect(zone(activate(rats, coal, /deals 1 damage/, aim(rat!)), rat!)).toBeUndefined();
    refused(() => activate(rats, coal, /deals 1 damage/, aim(bear)));
    expect(life(activate(rats, coal, /deals 1 damage/, at('bob')), 'bob')).toEqual([19]);

    const [fire, legend, ogre] = [field(g, 'Fiery Bombardment'), field(g, 'Legend'), field(g, 'Ogre')];
    expect(life(activate(g, fire, /mana symbols/, { costs: { sacrifice: [legend] }, ...at('bob') }), 'bob')).toEqual([19]);

    wear(g, "Farrel's Mantle", ogre);
    const big = field(g, 'Giant', 'bob');
    const s = attack(g, [[ogre, bob]], [], { ...yes, ...onto(big) });
    expect([zone(s, big), life(s, 'bob')]).toEqual(['graveyard', [20]]);
    expect(life(attack(g, [[ogre, bob]], [], { ...no, ...onto(big) }), 'bob')).toEqual([17]);
    refused(() => attack(g, [[ogre, bob]], [], { ...yes, ...onto(ogre) }));
  });

  it('Builder’s Bane, Burning of Xinye, Cyclone: of everyone', () => {
    const g = game(["Builder's Bane", 'Burning of Xinye', 'Cyclone']);
    mana(g);
    const [a, b, c] = [field(g, 'Rock', 'bob'), field(g, 'Rock', 'bob'), field(g, 'Rock')];
    const s = say(g, "Builder's Bane", { x: 3, targets: [[obj(a), obj(b), obj(c)]] }).g;
    expect([zones(s, a, b, c), life(s, 'alice', 'bob')]).toEqual([['graveyard', 'graveyard', 'graveyard'], [19, 18]]);

    lands(g, 'alice', 5);
    lands(g, 'bob', 3);
    const bear = field(g, 'Bear', 'bob');
    const count = (x: typeof g, who: string) => x.zones.battlefield.filter((i) => x.objects[i]!.controller === who && now(x, i).types.includes('Land')).length;
    const burnt = say(g, 'Burning of Xinye', at('bob'), first).g;
    expect([count(burnt, 'alice'), count(burnt, 'bob'), zone(burnt, bear)]).toEqual([1, 0, 'graveyard']);

    const wind = field(g, 'Cyclone');
    plus(g, wind, 1, 'wind');
    const blown = upkeep(g, pay(true));
    expect([life(blown, 'alice', 'bob'), zones(blown, bear, wind)]).toEqual([[18, 18], ['graveyard', 'battlefield']]);
    const idle = upkeep(g, pay(false));
    expect([life(idle, 'alice', 'bob'), zone(idle, wind)]).toEqual([[20, 20], 'graveyard']);
  });

  it('Consuming Ferocity, Form of the Dinosaur, Beckett Mariner, Gremlin Infestation', () => {
    const g = game(['Consuming Ferocity', 'Form of the Dinosaur', 'Beckett Mariner, Impetuous Ensign', 'Gremlin Infestation']);
    const ogre = field(g, 'Ogre', 'bob');
    wear(g, 'Consuming Ferocity', ogre);
    const one = upkeep(g);
    expect([counters(one, ogre, '+1/+0'), size(one, ogre), life(one, 'bob')]).toEqual([1, [5, 3], [20]]);
    plus(g, ogre, 2, '+1/+0');
    const done = upkeep(g);
    expect([zone(done, ogre), life(done, 'bob')]).toEqual(['graveyard', [13]]);

    const h = game(['Form of the Dinosaur', 'Beckett Mariner, Impetuous Ensign', 'Gremlin Infestation']);
    mana(h);
    const made = say(h, 'Form of the Dinosaur').g;
    expect(life(made, 'alice')).toEqual([15]);
    const giant = field(made, 'Giant', 'bob');
    const roar = upkeep(made);
    expect([zone(roar, giant), life(roar, 'alice')]).toEqual(['graveyard', [10]]);

    const ensign = field(h, 'Beckett Mariner, Impetuous Ensign');
    plus(h, ensign, 1, 'promotion');
    expect([counters(attacking(h, [ensign]), ensign, 'promotion'), life(attacking(h, [ensign]), 'bob')]).toEqual([2, [20]]);
    plus(h, ensign, 2, 'promotion');
    expect([counters(attacking(h, [ensign]), ensign, 'promotion'), life(attacking(h, [ensign]), 'bob')]).toEqual([0, [18]]);

    const rock = field(h, 'Rock', 'bob');
    wear(h, 'Gremlin Infestation', rock);
    expect(life(until(h, 'bob', 'upkeep'), 'bob')).toEqual([18]);
    expect(tokens(say(h, 'Smash', aim(rock)).g, 'alice', 'Gremlin Token').length).toBe(1);
  });

  it('Elvish Healer, Gloom Surgeon, Crag Saurian, Gremlin Mine', () => {
    const g = game(['Elvish Healer', 'Gloom Surgeon', 'Crag Saurian', 'Gremlin Mine']);
    mana(g);
    const [healer, bear, ogre] = [field(g, 'Elvish Healer'), field(g, 'Bear'), field(g, 'Ogre')];
    const hurt = (id: string) => say(activate(g, healer, /Prevent/, aim(id)), 'Pain', aim(id)).g.objects[id]!;
    expect([hurt(bear).damage, hurt(bear).zone, hurt(ogre).damage]).toEqual([1, 'battlefield', 2]);

    const [surgeon, foe] = [field(g, 'Gloom Surgeon'), field(g, 'Giant', 'bob')];
    const s = attack(until(g, 'bob', 'main1'), [[foe, player('alice')]], [[surgeon, foe]]);
    expect([zone(s, surgeon), s.zones.exile.length]).toEqual(['battlefield', 5]);
    expect(zone(say(g, 'Pain', aim(surgeon)).g, surgeon)).toBe('graveyard');

    const saur = field(g, 'Crag Saurian');
    expect(owner(say(g, 'Pain', aim(saur), {}, 'hand', 'alice').g, saur)).toEqual(['alice']);
    const by = attack(until(g, 'bob', 'main1'), [[foe, player('alice')]], []);
    expect(owner(by, saur)).toEqual(['alice']);
    const cat = field(g, 'Cat', 'bob');
    expect(owner(attack(until(g, 'bob', 'main1'), [[cat, player('alice')]], [[saur, cat]]), saur)).toEqual(['bob']);

    const [mine_, rock] = [field(g, 'Gremlin Mine'), field(g, 'Rock', 'bob')];
    plus(g, rock, 3, 'charge');
    const asked: string[][] = [];
    const less = activate(g, mine_, /Remove up to/, aim(rock), option((p) => (asked.push(p.options), p.options.at(-1)!)));
    expect([counters(less, rock, 'charge'), asked]).toEqual([0, [['0', '1', '2', '3']]]);
  });
});

describe('kept or given up', () => {
  it('Cosmic Horror, Elder Spawn, Drake Familiar, Demonic Hordes: unless you pay', () => {
    const g = game(['Cosmic Horror', 'Drake Familiar', 'Elder Spawn']);
    mana(g);
    const horror = field(g, 'Cosmic Horror');
    const lost = upkeep(g, pay(false));
    expect([zone(lost, horror), life(lost, 'alice')]).toEqual(['graveyard', [13]]);
    const shrine = field(g, 'Shrine', 'bob');
    const back = say(g, 'Drake Familiar', {}, { ...pay(true), ...these(shrine) });
    expect(zones(back.g, back.id, shrine)).toEqual(['battlefield', 'hand']);
    const stays = say(g, 'Drake Familiar', {}, pay(false));
    expect(zones(stays.g, stays.id, shrine)).toEqual(['graveyard', 'battlefield']);

    const e = game(['Elder Spawn']);
    const [spawn, sea] = [field(e, 'Elder Spawn'), lands(e, 'alice', 1, 'Island')[0]!];
    const fed = upkeep(e, { ...pay(true), ...firsts, ...first });
    expect([zones(fed, spawn, sea), life(fed, 'alice')]).toEqual([['battlefield', 'graveyard'], [20]]);
    const starved = upkeep(e, pay(false));
    expect([zones(starved, spawn, sea), life(starved, 'alice')]).toEqual([['graveyard', 'battlefield'], [14]]);

    const h = game(['Demonic Hordes']);
    const [hordes, one, two] = [field(h, 'Demonic Hordes'), ...lands(h, 'alice', 2, 'Forest')];
    const asked: string[] = [];
    const s = upkeep(h, { ...pay(false), choose_objects: (p) => (asked.push(p.player as string), { kind: 'choose_objects', objects: [two!] }) as never });
    expect([asked, zones(s, one!, two!), s.objects[hordes]!.tapped]).toEqual([['bob'], ['battlefield', 'graveyard'], true]);
  });

  it('Disruption Aura, Pendrell Flux: its mana cost each upkeep', () => {
    const g = game(['Disruption Aura', 'Pendrell Flux']);
    const [rock, ogre] = [field(g, 'Rock', 'bob'), field(g, 'Ogre', 'bob')];
    wear(g, 'Disruption Aura', rock);
    wear(g, 'Pendrell Flux', ogre);
    lands(g, 'bob', 3, 'Mountain');
    const costs: string[] = [];
    const s = until(g, 'bob', 'draw', { pay: (p) => (costs.push(String((p as { cost: string }).cost)), { kind: 'pay', pay: /R/.test(String((p as { cost: string }).cost)) }) as never });
    expect([costs.sort(), zones(s, rock, ogre)]).toEqual([['{2}', '{2}{R}'], ['graveyard', 'battlefield']]);
  });

  it('Essence Vortex, Erosion, Emberwilde Djinn', () => {
    const g = game(['Essence Vortex', 'Erosion', 'Emberwilde Djinn']);
    mana(g);
    const ogre = field(g, 'Ogre', 'bob');
    const paid = say(g, 'Essence Vortex', aim(ogre), pay(true)).g;
    expect([zone(paid, ogre), life(paid, 'bob')]).toEqual(['battlefield', [17]]);
    expect(zone(say(g, 'Essence Vortex', aim(ogre), pay(false)).g, ogre)).toBe('graveyard');

    const [land] = lands(g, 'bob', 1);
    wear(g, 'Erosion', land!);
    const gone = until(g, 'bob', 'draw', pay(false));
    expect(zone(gone, land!)).toBe('graveyard');
    const kept = until(g, 'bob', 'draw', pay(true));
    expect(zone(kept, land!)).toBe('battlefield');

    const h = game(['Emberwilde Djinn']);
    const djinn = field(h, 'Emberwilde Djinn');
    const s = until(h, 'bob', 'draw', { pay: (p) => ({ kind: 'pay', pay: !/R/.test(String((p as { cost: string }).cost)) }) as never });
    expect([owner(s, djinn), life(s, 'bob')]).toEqual([['bob'], [18]]);
    expect(owner(until(h, 'bob', 'draw', pay(false)), djinn)).toEqual(['alice']);
  });

  it('Erg Raiders, Mad Dog, Goblin Ski Patrol, Even the Odds', () => {
    const g = game(['Erg Raiders', 'Mad Dog', 'Goblin Ski Patrol', 'Even the Odds']);
    const [raiders, dog] = [field(g, 'Erg Raiders'), field(g, 'Mad Dog')];
    const idle = until(g, 'bob', 'upkeep');
    expect([life(idle, 'alice'), zone(idle, dog)]).toEqual([[18], 'graveyard']);
    const fought = until(attack(g, [[raiders, bob], [dog, bob]]), 'bob', 'upkeep');
    expect([life(fought, 'alice'), zone(fought, dog)]).toEqual([[20], 'battlefield']);
    const h = game(['Erg Raiders', 'Mad Dog']);
    mana(h);
    const fresh = say(h, 'Mad Dog');
    const eve = until(say(fresh.g, 'Erg Raiders').g, 'bob', 'upkeep');
    expect([life(eve, 'alice'), zone(eve, fresh.id)]).toEqual([[20], 'battlefield']);

    mana(h);
    refused(() => say(structuredClone(g), 'Even the Odds'));
    const few = game(['Even the Odds']);
    mana(few);
    refused(() => say(few, 'Even the Odds'));
    field(few, 'Bear', 'bob');
    expect(tokens(say(few, 'Even the Odds').g, 'alice', 'Soldier Token').length).toBe(3);
    const three = game(['Even the Odds'], { players: 3 });
    mana(three);
    field(three, 'Bear', 'bob');
    refused(() => say(three, 'Even the Odds'));
  });
});

describe('combat', () => {
  it('Basalt Golem, Contempt, Disappear, Dream Fighter: what they fought', () => {
    const g = game(['Basalt Golem', 'Contempt', 'Disappear', 'Dream Fighter']);
    mana(g);
    const [golem, bear] = [field(g, 'Basalt Golem'), field(g, 'Ogre', 'bob')];
    const s = attack(g, [[golem, bob]], [[bear, golem]], firsts);
    const [wall] = tokens(s, 'bob', 'Wall Token');
    expect([zone(s, bear), size(s, wall!), has(s, wall!, 'defender')]).toEqual(['graveyard', [0, 2], true]);

    const h = game(['Contempt', 'Disappear', 'Dream Fighter']);
    mana(h);
    const [ogre, foe] = [field(h, 'Ogre'), field(h, 'Bear', 'bob')];
    const aura = wear(h, 'Contempt', ogre, 'bob');
    const back = attack(h, [[ogre, bob]]);
    expect([zones(back, ogre, aura), life(back, 'bob')]).toEqual([['hand', 'hand'], [17]]);
    const [cat, veil] = [field(h, 'Cat', 'bob'), 'Disappear'];
    const on = wear(h, veil, cat);
    expect(zones(activate(h, on, /Return enchanted/), cat, on)).toEqual(['hand', 'hand']);

    const dream = field(h, 'Dream Fighter');
    const met = attack(h, [[dream, bob]], [[foe, dream]]);
    expect([met.objects[dream]!.phasedOut, met.objects[foe]!.phasedOut]).toEqual(['directly', 'directly']);
  });

  it('Crashing Boars, Cinder Crawler, Grizzled Wolverine, Arctic Foxes', () => {
    const g = game(['Crashing Boars', 'Cinder Crawler', 'Grizzled Wolverine', 'Arctic Foxes', free('Snowfield', 'Snow Land')]);
    mana(g);
    const [boars, cat, bear] = [field(g, 'Crashing Boars'), field(g, 'Cat', 'bob'), field(g, 'Bear', 'bob')];
    refused(() => attack(g, [[boars, bob]], [], these(cat)));
    expect(zone(attack(g, [[boars, bob]], [[cat, boars]], these(cat)), cat)).toBe('graveyard');
    refused(() => attack(g, [[boars, bob]], [[bear, boars]], these(cat)));

    const [crawler, wolf] = [field(g, 'Cinder Crawler'), field(g, 'Grizzled Wolverine')];
    expect([uses(g, crawler).length, uses(g, wolf).length]).toEqual([0, 0]);
    const met = blocking(g, [crawler, wolf], [[cat, crawler], [bear, wolf]]);
    mana(met);
    const more = activate(met, wolf, /gets/);
    expect([size(activate(met, crawler, /gets/), crawler), size(more, wolf), uses(more, wolf).length]).toEqual([[2, 2], [4, 2], 0]);
    const free_ = blocking(g, [crawler, wolf], []);
    mana(free_);
    expect([uses(free_, crawler).length, uses(free_, wolf).length]).toEqual([0, 0]);

    const foxes = field(g, 'Arctic Foxes');
    expect(life(attack(g, [[foxes, bob]], [[bear, foxes]]), 'bob')).toEqual([20]);
    field(g, 'Snowfield', 'bob');
    refused(() => blocking(g, [foxes], [[bear, foxes]]));
    expect(life(attack(g, [[foxes, bob]], [[cat, foxes]]), 'bob')).toEqual([20]);
  });

  it('Arcum’s Sleigh, Kjeldoran Guard: only if the defending player has snow, or none', () => {
    const g = game(["Arcum's Sleigh", 'Kjeldoran Guard', free('Snowfield', 'Snow Land')]);
    mana(g);
    const [sleigh, guard, bear] = [field(g, "Arcum's Sleigh"), field(g, 'Kjeldoran Guard'), field(g, 'Bear')];
    expect([uses(g, sleigh).length, uses(g, guard).length]).toEqual([0, 0]);
    const fight1 = attacking(g, [bear]);
    mana(fight1);
    expect([uses(fight1, sleigh).length, uses(fight1, guard).length > 0]).toEqual([0, true]);
    const helped = activate(fight1, guard, /gets/, aim(bear));
    expect(size(helped, bear)).toEqual([3, 3]);
    expect(zone(dies(helped, bear), guard)).toBe('graveyard');
    expect(zone(until(helped, 'bob', 'main1'), guard)).toBe('battlefield');
    field(g, 'Snowfield', 'bob');
    const fight2 = attacking(g, [bear]);
    mana(fight2);
    expect([uses(fight2, sleigh).length > 0, uses(fight2, guard).length]).toEqual([true, 0]);
    expect(has(activate(fight2, sleigh, /vigilance/, aim(bear)), bear, 'vigilance')).toBe(true);
  });

  it('Akron Legionnaire, Giant Turtle, Goblin Rock Sled, Goblin Sappers', () => {
    const g = game(['Akron Legionnaire', 'Giant Turtle', 'Goblin Rock Sled', 'Goblin Sappers', free('Servo', 'Artifact Creature — Servo', '', { power: '1', toughness: '1' })]);
    mana(g);
    const [akron, bear, servo] = [field(g, 'Akron Legionnaire'), field(g, 'Bear'), field(g, 'Servo')];
    refused(() => declare(g, [bear]));
    expect(declare(g, [akron, servo]).combat).toBeTruthy();

    const h = game(['Giant Turtle', 'Goblin Rock Sled', 'Goblin Sappers']);
    mana(h);
    lands(h, 'bob', 1, 'Mountain');
    const [turtle, sled] = [field(h, 'Giant Turtle'), field(h, 'Goblin Rock Sled')];
    const once = attack(h, [[turtle, bob], [sled, bob]]);
    const next = mine(once);
    expect([next.objects[turtle]!.tapped, next.objects[sled]!.tapped]).toEqual([false, true]);
    refused(() => declare(next, [turtle]));
    const third = mine(next);
    expect([third.objects[sled]!.tapped, declare(third, [turtle, sled]).combat !== undefined]).toEqual([false, true]);

    const sappers = field(h, 'Goblin Sappers');
    const wall = field(h, 'Bear', 'bob');
    const both = activate(h, sappers, /Destroy it and/, aim(turtle));
    refused(() => blocking(both, [turtle], [[wall, turtle]]));
    expect(zones(until(both, 'alice', 'main2'), turtle, sappers)).toEqual(['graveyard', 'graveyard']);
    const one = until(activate(h, sappers, /Destroy it at/, aim(turtle)), 'alice', 'main2');
    expect(zones(one, turtle, sappers)).toEqual(['graveyard', 'battlefield']);
  });

  it('Glyph of Doom, Dwarven Sea Clan, Erithizon, Coffin Queen', () => {
    const g = game(['Glyph of Doom', 'Dwarven Sea Clan', 'Erithizon', free('Fort', 'Creature — Wall', 'Defender', { power: '0', toughness: '9' })]);
    mana(g);
    const [fort, foe, idle] = [field(g, 'Fort'), field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob')];
    const met = blocking(until(g, 'bob', 'main1'), [foe, idle], [[fort, foe]], {}, player('alice'));
    mana(met);
    const doomed = until(say(met.priority === 'alice' ? met : pass(met), 'Glyph of Doom', aim(fort)).g, 'bob', 'main2');
    expect(zones(doomed, foe, idle, fort)).toEqual(['graveyard', 'battlefield', 'battlefield']);

    const clan = field(g, 'Dwarven Sea Clan');
    const mine_ = field(g, 'Giant');
    const other = attacking(g, [mine_]);
    refused(() => activate(other, clan, /deals 2/, aim(mine_)));
    const sea = structuredClone(g);
    lands(sea, 'bob', 1, 'Island');
    const theirs_ = attacking(until(sea, 'bob', 'main1'), [foe], {}, player('alice'));
    const hit = activate(theirs_.priority === 'alice' ? theirs_ : pass(theirs_), clan, /deals 2/, aim(foe));
    expect([zone(hit, foe), zone(until(hit, 'bob', 'main2'), foe)]).toEqual(['battlefield', 'graveyard']);

    const h = game(['Erithizon']);
    const [erith, own, his] = [field(h, 'Erithizon'), field(h, 'Bear'), field(h, 'Bear', 'bob')];
    const asked: string[] = [];
    const s = attacking(h, [erith], { trigger_targets: (p) => (asked.push(p.player as string), { kind: 'trigger_targets', targets: [[obj(his)]] }) as never });
    expect([asked, counters(s, his), counters(s, own)]).toEqual([['bob'], 1, 0]);
  });
});

describe('what stands while it does', () => {
  it('Anti-Magic Aura, Consecrate Land, Goblin Brawler: not by others', () => {
    const g = game(['Anti-Magic Aura', 'Consecrate Land', 'Goblin Brawler', free('Shawl', 'Enchantment — Aura', 'Enchant creature\nEnchanted creature gets +1/+1.'), free('Moss', 'Enchantment — Aura', 'Enchant land\nEnchanted land has shroud.')]);
    mana(g);
    const bear = field(g, 'Bear', 'bob');
    const shawl = wear(g, 'Shawl', bear);
    const s = say(g, 'Anti-Magic Aura', aim(bear));
    expect([zones(s.g, shawl, s.id), size(s.g, bear)]).toEqual([['graveyard', 'battlefield'], [2, 2]]);
    refused(() => say(s.g, 'Shock', aim(bear)));

    const [land] = lands(g, 'alice', 1);
    const holy = say(g, 'Consecrate Land', aim(land!));
    expect(zone(holy.g, holy.id)).toBe('battlefield');
    // (It can be cast at it, CR 303.4a, and has nowhere to go.)
    const moss = say(holy.g, 'Moss', aim(land!));
    expect([zone(moss.g, moss.id), has(moss.g, land!, 'shroud')]).toEqual(['graveyard', false]);
    expect(has(holy.g, land!, 'indestructible')).toBe(true);

    const [brawler, sword] = [field(g, 'Goblin Brawler'), field(g, 'Sword')];
    const own = field(g, 'Cat');
    expect(equip(g, sword, brawler).objects[sword]!.attachedTo).toBeUndefined();
    expect(equip(g, sword, own).objects[sword]!.attachedTo!.id).toBe(own);
  });

  it('Gaea’s Liege, Flaring Flame-Kin, Druid of Horns, Elephant Resurgence', () => {
    const g = game(["Gaea's Liege", 'Flaring Flame-Kin', 'Druid of Horns', 'Elephant Resurgence', free('Shawl', 'Enchantment — Aura', 'Enchant creature\nEnchanted creature gets +1/+1.')]);
    mana(g);
    lands(g, 'alice', 5);
    lands(g, 'bob', 2);
    const liege = field(g, "Gaea's Liege");
    expect([size(g, liege), size(attacking(g, [liege]), liege)]).toEqual([[5, 5], [2, 2]]);
    const [sea] = lands(g, 'bob', 1, 'Island');
    const grown = activate(g, liege, /becomes a Forest/, aim(sea!));
    expect([now(grown, sea!).subtypes, now(dies(grown, liege), sea!).subtypes]).toEqual([['Forest'], ['Island']]);

    const kin = field(g, 'Flaring Flame-Kin');
    expect([size(g, kin), uses(g, kin).length]).toEqual([[2, 2], 0]);
    wear(g, 'Shawl', kin, 'bob');
    expect([size(g, kin), has(g, kin, 'trample'), size(useIts(g, kin), kin)]).toEqual([[5, 5], true, [6, 5]]);

    const druid = field(g, 'Druid of Horns');
    expect(tokens(say(g, 'Shawl', aim(druid)).g, 'alice', 'Beast Token').length).toBe(1);
    expect(tokens(say(g, 'Shawl', aim(kin)).g, 'alice', 'Beast Token').length).toBe(0);

    yard(g, 'Bear');
    yard(g, 'Ogre');
    yard(g, 'Bear', 'bob');
    const herd = say(g, 'Elephant Resurgence').g;
    expect([size(herd, tokens(herd, 'alice', 'Elephant Token')[0]!), size(herd, tokens(herd, 'bob', 'Elephant Token')[0]!)]).toEqual([[2, 2], [1, 1]]);
  });

  it('Heroic Defiance, Barrin’s Unmaking, Culling Scales, Blazing Hope: as things stand', () => {
    const g = game(['Heroic Defiance', "Barrin's Unmaking", 'Culling Scales', 'Blazing Hope']);
    mana(g);
    const [bear, ogre] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob')];
    wear(g, 'Heroic Defiance', bear);
    expect(size(g, bear)).toEqual([2, 2]);
    field(g, 'Ogre');
    expect(size(g, bear)).toEqual([5, 5]);
    expect(zones(say(g, "Barrin's Unmaking", aim(ogre)).g, ogre)).toEqual(['hand']);
    expect(zones(say(g, "Barrin's Unmaking", aim(bear)).g, bear)).toEqual(['battlefield']);

    const h = game(['Culling Scales', 'Blazing Hope']);
    mana(h);
    const [cat, giant] = [field(h, 'Cat', 'bob'), field(h, 'Giant', 'bob')];
    field(h, 'Culling Scales');
    // (The Scales have a higher one: only the Cat can be chosen, and nobody is asked.)
    expect(zone(upkeep(h), cat)).toBe('graveyard');
    refused(() => say(h, 'Blazing Hope', aim(giant)));
    h.players.alice!.life = 5;
    expect(zone(say(h, 'Blazing Hope', aim(giant)).g, giant)).toBe('exile');
  });

  it('as it enters: Arsenal Thresher, Canker Abomination, the volvers', () => {
    const g = game(['Arsenal Thresher', 'Canker Abomination', 'Anavolver', 'Degavolver', 'Necravolver', 'Rakavolver', 'Prison Barricade']);
    mana(g);
    const rocks = ['Rock', 'Rock', 'Bear'].map((n) => give(g, 'alice', n, 'hand'));
    const offered: string[][] = [];
    const show: Kinds = { as_enters: (p) => (offered.push((p as unknown as { candidates: string[] }).candidates), { kind: 'as_enters', cards: rocks.slice(0, 2) }) as never };
    const thresher = say(g, 'Arsenal Thresher', {}, show);
    expect([offered[0]!.filter((x) => rocks.includes(x)), counters(thresher.g, thresher.id)]).toEqual([rocks.slice(0, 2), 2]);
    field(g, 'Bear', 'bob');
    field(g, 'Bear', 'bob');
    const canker = say(g, 'Canker Abomination');
    expect(counters(canker.g, canker.id, '-1/-1')).toBe(2);

    const [plain, both] = [say(g, 'Anavolver'), say(g, 'Anavolver', { kicked: [0, 1] })];
    expect([size(plain.g, plain.id), size(both.g, both.id), has(both.g, both.id, 'flying'), uses(both.g, both.id).length, uses(plain.g, plain.id).length]).toEqual([[3, 3], [6, 6], true, 1, 0]);
    const second = say(g, 'Degavolver', { kicked: [1] });
    expect([size(second.g, second.id), has(second.g, second.id, 'first_strike'), uses(second.g, second.id).length]).toEqual([[2, 2], true, 0]);
    for (const [name, which] of [['Necravolver', 1], ['Rakavolver', 0]] as const) {
      const v = say(g, name, { kicked: [which] });
      const s = v.g;
      s.objects[v.id]!.sick = false;
      const n = size(s, v.id)[0]!;
      expect(life(attack(s, [[v.id, bob]]), 'alice', 'bob')).toEqual([20 + n, 20 - n]);
    }
    const [bars, wall] = [say(g, 'Prison Barricade', { kicked: true }), say(g, 'Prison Barricade')];
    for (const x of [bars, wall]) x.g.objects[x.id]!.sick = false;
    expect(life(attack(bars.g, [[bars.id, bob]]), 'bob')).toEqual([18]);
    refused(() => attack(wall.g, [[wall.id, bob]]));
  });

  it('Aven Warcraft, Chlorophant: with seven cards in the graveyard', () => {
    const g = game(['Aven Warcraft', 'Chlorophant']);
    mana(g);
    const [bear, plant] = [field(g, 'Bear'), field(g, 'Chlorophant')];
    const less = say(g, 'Aven Warcraft', {}, enters({ choice: 'R' })).g;
    expect([size(less, bear), has(less, bear, 'protection')]).toEqual([[2, 4], false]);
    expect(counters(upkeep(g, yes), plant)).toBe(1);
    for (let i = 0; i < 7; i++) yard(g, 'Bear');
    const more = say(g, 'Aven Warcraft', {}, option((p) => p.options.find((o) => /red|^R$/i.test(o))!)).g;
    expect([size(more, bear), has(more, bear, 'protection')]).toEqual([[2, 4], true]);
    expect(counters(upkeep(g, yes), plant)).toBe(2);
  });

  it('Deepwood Elder, Grim Repriser, Goblin Ski Patrol, Grind // Dust, Emergent things', () => {
    const g = game(['Deepwood Elder', 'Grim Repriser', 'Goblin Ski Patrol', 'Grind // Dust', free('Peak', 'Snow Land — Mountain')]);
    mana(g);
    const [elder, a, b] = [field(g, 'Deepwood Elder'), ...lands(g, 'alice', 2, 'Island')];
    give(g, 'alice', 'Bear', 'hand');
    const s = activate(g, elder, /become/, { x: 2, targets: [[obj(a!), obj(b!)]] }, firsts);
    expect([now(s, a!).subtypes, now(s, b!).subtypes, now(later(s), a!).subtypes]).toEqual([['Forest'], ['Forest'], ['Island']]);

    const zombie = yard(g, 'Grim Repriser');
    expect(uses(g, zombie)).toEqual([]);
    const hurt = say(g, 'Pain', at('bob')).g;
    const back = activate(hurt, zombie, /Return/);
    expect([zone(back, zombie), counters(back, zombie, 'finality')]).toEqual(['battlefield', 1]);

    const patrol = field(g, 'Goblin Ski Patrol');
    expect(uses(g, patrol)).toEqual([]);
    field(g, 'Peak');
    const flew = activate(g, patrol, /gets/);
    expect([size(flew, patrol), has(flew, patrol, 'flying'), uses(flew, patrol).length, zone(until(flew, 'bob', 'upkeep'), patrol)]).toEqual([[3, 1], true, 0, 'graveyard']);

    const [ogre, cat, giant] = [field(g, 'Ogre', 'bob'), field(g, 'Giant', 'bob'), field(g, 'Bear', 'bob')];
    const ground = say(g, 'Grind // Dust', { targets: [[obj(ogre), obj(cat)]] });
    expect([counters(ground.g, ogre, '-1/-1'), counters(ground.g, cat, '-1/-1')]).toEqual([1, 1]);
    const dust = settle(actOn(ground.g, ground.id, 1, [[obj(ogre), obj(cat)]]));
    expect(zones(dust, ogre, cat, giant)).toEqual(['exile', 'exile', 'battlefield']);
    refused(() => actOn(ground.g, ground.id, 1, [[obj(giant)]]));
  });

  it('Coffin Queen: gone once she untaps, or is no longer yours', () => {
    const g = game(['Coffin Queen']);
    mana(g);
    const [queen, giant] = [field(g, 'Coffin Queen'), yard(g, 'Giant', 'bob')];
    const s = activate(g, queen, /Put target/, aim(giant));
    expect(owner(s, giant)).toEqual(['alice']);
    expect(zone(dies(s, queen), giant)).toBe('exile');
    const kept: Kinds = { keep_tapped: { kind: 'keep_tapped', objects: [queen] } as never };
    const long = mine(s, kept);
    expect(zone(long, giant)).toBe('battlefield');
    expect(zone(mine(s, { keep_tapped: { kind: 'keep_tapped', objects: [] } as never }), giant)).toBe('exile');
  });
});

/** The other half of a card, from the graveyard. */
const actOn = (g: ReturnType<typeof game>, object: string, face: number, targets: object[][]) => act(g, { type: 'cast', player: 'alice', object, face, targets, autoTap: true } as never);
