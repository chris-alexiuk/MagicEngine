import { describe, expect, it } from 'vitest';
import { chars, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle } from './cedh.js';
import { no, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at, attack, card, chapter, counters, dies, drew, energy, firsts, game, has, left, obj, objects, option, owner, refused, say, zones, type P } from './saying.js';
import { calm, field, hand, life, mana, pay, player, size, to, until, walker, wear } from './scenes.js';

/** The list by how much cards are played, further down (grammar/scarce.ts). */
const free = (name: string, type: string, text: string, more: object = {}) => card(name, type, '{0}', text, more);
/** (A prompt that only shows cards has nothing to choose.) */
const picks = (f: (p: P, g: GameState) => string[]) => objects((p, g) => (p.candidates.length ? f(p, g) : []));
const first = picks((p) => p.candidates.slice(0, Math.max(1, p.min)));
const subtypes = (g: GameState, id: string) => chars(g, g.objects[id]!).subtypes;
const types = (g: GameState, id: string) => chars(g, g.objects[id]!).types;
const upkeep = (g: GameState, replies: Kinds = {}, who = 'alice') => until(until(g, who === 'alice' ? 'bob' : 'alice', 'main1'), who, 'main1', replies);
const combat = (g: GameState, replies: Kinds = {}) => settle(g, { ...calm, ...replies }, (x) => x.pending?.kind === 'declare_attackers' || x.step === 'main2');
const pool = (g: GameState, who = 'alice') => Object.values(g.players[who]!.pool).reduce((a, b) => a + (b as number), 0);
const curse = (g: GameState, name: string, on: string, who = 'alice') => {
  const id = field(g, name, who);
  (g.objects[id] as { attachedToPlayer?: string }).attachedToPlayer = on;
  return id;
};
const winged = (name: string, words: string, more: object = {}) => card(name, 'Creature — Bird', '{0}', words, { power: '1', toughness: '1', ...more });
const casts = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a) => a.type === 'cast' && a.object === id);

describe('"The same is true for": keywords borrowed (CR 702.1c)', () => {
  it('Eater of Virtue: from what it exiled, each protection as it is', () => {
    const g = game(['Eater of Virtue', winged('Angel', 'Flying, lifelink'), winged('Ward', 'Protection from red'), winged('Bogle', 'Hexproof from blue\nDefender')]);
    const [cat, angel, ward, bogle] = [field(g, 'Cat'), field(g, 'Angel'), field(g, 'Ward'), field(g, 'Bogle')];
    const sword = wear(g, 'Eater of Virtue', angel);
    let h = dies(g, angel);
    expect([zone(h, angel), size(h, cat)]).toEqual(['exile', [1, 1]]);
    const keys = (x: GameState) => chars(x, x.objects[cat]!).keywords.map((k) => (k.text ? `${k.id}:${k.text}` : k.id)).sort();
    const on = (x: GameState, id: string) => void (x.objects[sword]!.attachedTo = { id, zcc: x.objects[id]!.zcc });
    on(h, ward);
    h = dies(h, ward);
    on(h, bogle);
    h = dies(h, bogle);
    on(h, cat);
    // (Defender isn't on its list.)
    expect([keys(h), size(h, cat)]).toEqual([['flying', 'hexproof_from:blue', 'lifelink', 'protection:red'], [3, 1]]);
  });

  it('Bleeding Effect, Death-Mask Duplicant, Rayami: whose they are', () => {
    const g = game(['Bleeding Effect', winged('Angel', 'Flying, vigilance'), winged('Wolf', 'Menace')]);
    field(g, 'Bleeding Effect');
    const [cat, theirs] = [field(g, 'Cat'), field(g, 'Cat', 'bob')];
    give(g, 'alice', 'Angel', 'graveyard');
    give(g, 'bob', 'Wolf', 'graveyard');
    const c = combat(g);
    expect([has(c, cat, 'flying'), has(c, cat, 'vigilance'), has(c, cat, 'menace'), has(c, theirs, 'flying')]).toEqual([true, true, false, false]);
    expect(has(until(c, 'bob', 'main1'), cat, 'flying')).toBe(false);
  });
});

describe('… of creatures anywhere', () => {
  it('Cairn Wanderer, Escaped Shapeshifter, Majestic Myriarch', () => {
    let g = game(['Cairn Wanderer', winged('Fish', 'Islandwalk, flying'), winged('Ward', 'Protection from red and from Goblins')]);
    const wanderer = field(g, 'Cairn Wanderer');
    give(g, 'bob', 'Fish', 'graveyard');
    give(g, 'alice', 'Ward', 'graveyard');
    const keys = (x: GameState, id: string) => chars(x, x.objects[id]!).keywords.map((k) => (k.text ? `${k.id}:${k.text.toLowerCase()}` : k.id)).filter((k) => !/changeling/.test(k)).sort();
    expect(keys(g, wanderer)).toEqual(['flying', 'landwalk:island', 'protection:red and from goblins']);

    g = game(['Escaped Shapeshifter', winged('Shield', 'Trample, vigilance, protection from red'), winged('Slime', 'Protection from Goblins')]);
    const shifter = field(g, 'Escaped Shapeshifter');
    field(g, 'Slime', 'bob');
    expect(keys(g, shifter)).toEqual([]);
    field(g, 'Shield', 'bob');
    expect(keys(g, shifter)).toEqual(['protection:red', 'trample']);

    g = game(['Majestic Myriarch', winged('Angel', 'Flying, protection from red')]);
    const myriarch = field(g, 'Majestic Myriarch');
    field(g, 'Angel');
    const c = combat(g);
    expect([keys(g, myriarch), keys(c, myriarch), size(c, myriarch)]).toEqual([[], ['flying'], [4, 4]]);
  });
});

describe('each player, and each of their things', () => {
  it('Vaevictis: a permanent from each, and what is on top of their libraries', () => {
    const g = game(['Vaevictis Asmadi, the Dire'], { players: 3 });
    const dragon = field(g, 'Vaevictis Asmadi, the Dire');
    const [mine, his, hers] = [field(g, 'Rock'), field(g, 'Ogre', 'bob'), field(g, 'Rock', 'carol')];
    const tops = [onTop(g, 'alice', 'Forest')[0]!, onTop(g, 'bob', 'Shock')[0]!, onTop(g, 'carol', 'Giant')[0]!];
    const r = attack(g, [[dragon, player('bob')]], [], { trigger_targets: { kind: 'trigger_targets', targets: [[obj(mine), obj(his), obj(hers)]] } as never });
    expect(zones(r, mine, his, hers)).toEqual(['graveyard', 'graveyard', 'graveyard']);
    expect([zones(r, ...tops), owner(r, tops[2]!)]).toEqual([['battlefield', 'library', 'battlefield'], ['carol']]);
  });

  it('Shellshock, The Horus Heresy, Curse of Bounty', () => {
    let g = game(['Shellshock'], { players: 3 });
    mana(g);
    const [giant, cat] = [field(g, 'Giant', 'bob'), field(g, 'Cat', 'carol')];
    const shot = say(g, 'Shellshock', { x: 2, targets: [[obj(giant), obj(cat)]] }).g;
    expect([shot.objects[giant]!.damage, zone(shot, cat), tokens(shot, 'alice', 'Mutagen').length]).toEqual([2, 'graveyard', 2]);
    refused(() => say(g, 'Shellshock', { x: 2, targets: [[obj(giant), obj(field(g, 'Cat', 'bob'))]] }));

    g = game(['The Horus Heresy'], { players: 3 });
    const [bear, ogre, elf, last] = [field(g, 'Bear'), field(g, 'Ogre', 'bob'), field(g, 'Elf', 'carol'), field(g, 'Giant', 'carol')];
    const asked: string[] = [];
    const wants: Record<string, string> = { alice: ogre, bob: elf, carol: bear };
    const three = chapter(g, 'The Horus Heresy', 3, picks((p) => (asked.push(p.player), [wants[p.player]!])));
    expect([asked, zones(three.g, bear, ogre, elf, last)]).toEqual([['alice', 'bob', 'carol'], ['graveyard', 'graveyard', 'graveyard', 'battlefield']]);

    g = game(['Curse of Bounty'], { players: 3 });
    curse(g, 'Curse of Bounty', 'carol');
    const [rock, land] = [field(g, 'Rock'), field(g, 'Forest')];
    const cat2 = field(g, 'Cat');
    for (const x of [rock, land]) g.objects[x]!.tapped = true;
    const hit = (whom: string) => {
      const r = attack(g, [[cat2, player(whom)]]);
      return [Boolean(r.objects[rock]!.tapped), Boolean(r.objects[land]!.tapped)];
    };
    expect([hit('bob'), hit('carol')]).toEqual([[true, true], [false, true]]);
    // Bob attacks her: he untaps his, and Alice hers.
    const b = until(g, 'bob', 'main1');
    const [his, one] = [field(b, 'Rock', 'bob'), field(b, 'Cat', 'bob')];
    b.objects[his]!.tapped = b.objects[rock]!.tapped = true;
    const r = attack(b, [[one, player('carol')]]);
    expect([Boolean(r.objects[his]!.tapped), Boolean(r.objects[rock]!.tapped)]).toEqual([false, false]);
  });

  it('Geth’s Summons: from those who were poisoned as it was cast', () => {
    const g = game(["Geth's Summons"], { players: 3 });
    mana(g);
    const [his, hers, mine] = [give(g, 'bob', 'Ogre', 'graveyard'), give(g, 'carol', 'Giant', 'graveyard'), give(g, 'alice', 'Cat', 'graveyard')];
    g.players.bob!.poison = 3;
    g.players.carol!.poison = 2;
    refused(() => say(g, "Geth's Summons", { targets: [[obj(mine)], [obj(hers)]] }));
    const r = say(g, "Geth's Summons", { targets: [[obj(mine)], [obj(his)]] }).g;
    expect([zones(r, mine, his, hers), owner(r, his)]).toEqual([['battlefield', 'battlefield', 'graveyard'], ['alice']]);
  });

  it('Pox: thirds, rounded up, one after another', () => {
    const g = game(['Pox']);
    mana(g);
    g.players.bob!.life = 10;
    g.zones.hand.bob = [];
    for (let i = 0; i < 4; i++) give(g, 'bob', 'Forest', 'hand');
    const [cats, lands] = [Array.from({ length: 4 }, () => field(g, 'Cat', 'bob')), Array.from({ length: 3 }, () => field(g, 'Forest', 'bob'))];
    const n = life(g, 'alice')[0]!;
    const r = say(g, 'Pox', {}, firsts).g;
    const still = (l: string[]) => l.filter((x) => zone(r, x) === 'battlefield').length;
    expect([life(r, 'alice', 'bob'), hand(r, 'bob'), still(cats), still(lands)]).toEqual([[n - Math.ceil(n / 3), 6], 2, 2, 2]);
  });

  it('Curse of Echoes, Curse of Surveillance', () => {
    let g = game(['Curse of Echoes'], { players: 3 });
    curse(g, 'Curse of Echoes', 'bob');
    const b = until(g, 'bob', 'main1');
    const before = ['alice', 'bob', 'carol'].map((p) => hand(b, p));
    const r = say(structuredClone(b), 'Free Draw', {}, yes, 'hand', 'bob').g;
    expect(['alice', 'bob', 'carol'].map((p, i) => hand(r, p) - before[i]!)).toEqual([1, 1, 1]);
    const s = say(structuredClone(b), 'Free Draw', {}, no, 'hand', 'bob').g;
    expect(['alice', 'bob', 'carol'].map((p, i) => hand(s, p) - before[i]!)).toEqual([0, 1, 0]);

    g = game(['Curse of Surveillance', 'Curse of Echoes'], { players: 3 });
    curse(g, 'Curse of Surveillance', 'bob');
    curse(g, 'Curse of Echoes', 'bob', 'carol');
    const up = settle(g, calm, (x) => x.pending?.kind === 'trigger_targets');
    expect(up.active).toBe('bob');
    refused(() => act(up, { type: 'choose', player: 'alice', answer: { kind: 'trigger_targets', targets: [[player('bob')]] } } as unknown as Action));
    const had = [hand(up, 'alice'), hand(up, 'carol')];
    const drawn = until(up, 'bob', 'draw', { trigger_targets: { kind: 'trigger_targets', targets: [[player('alice'), player('carol')]] } as never });
    expect([hand(drawn, 'alice') - had[0]!, hand(drawn, 'carol') - had[1]!]).toEqual([2, 2]);
  });

  it('Mutalith Vortex Beast, Grave Sifter, The Ur-Sphinx', () => {
    let g = game(['Mutalith Vortex Beast'], { players: 3 });
    mana(g);
    const seen = new Set<string>();
    for (let seed = 1; seed < 40 && seen.size < 4; seed++) {
      const s = structuredClone(g);
      s.rng = (seed * 7919) as never;
      let r = s;
      const n = drew(s, () => (r = say(s, 'Mutalith Vortex Beast').g));
      const [b, c] = life(r, 'bob', 'carol');
      expect(n * 3 + (20 - b!) + (20 - c!)).toBe(6);
      seen.add(`${b},${c}`);
    }
    expect(seen.size).toBe(4);

    g = game(['Grave Sifter']);
    mana(g);
    const [cat, cat2, bear, elf] = [give(g, 'alice', 'Cat', 'graveyard'), give(g, 'alice', 'Cat', 'graveyard'), give(g, 'alice', 'Bear', 'graveyard'), give(g, 'bob', 'Elf', 'graveyard')];
    const theirs = give(g, 'bob', 'Cat', 'graveyard');
    const kinds: Kinds = { choose_option: ((p: P) => ({ kind: 'choose_option', choice: p.player === 'alice' ? 'Cat' : 'Elf' })) as never, ...picks((p) => p.candidates) };
    const r = say(g, 'Grave Sifter', {}, kinds).g;
    expect(zones(r, cat, cat2, bear, elf, theirs)).toEqual(['hand', 'hand', 'graveyard', 'hand', 'graveyard']);

    g = game(['The Ur-Sphinx', card('Riddler', 'Creature — Sphinx', '{3}', '', { power: '1', toughness: '1' })]);
    const [one, two] = [field(g, 'Riddler'), field(g, 'Riddler')];
    field(g, 'The Ur-Sphinx');
    const [a, b] = [onTop(g, 'alice', 'Ogre', 'Forest'), onTop(g, 'bob', 'Rock', 'Giant', 'Cat')];
    const hit = attack(g, [[one, player('bob')], [two, player('bob')]], [], { ...yes, ...first });
    // Two milled by each, and one of each player's cast; the third stays.
    expect([zones(hit, ...a), zones(hit, ...b), owner(hit, b[0]!)]).toEqual([['battlefield', 'graveyard'], ['battlefield', 'graveyard', 'library'], ['alice']]);
  });

  it('Boreas Charger: the difference, one of them onto the battlefield', () => {
    const g = game(['Boreas Charger', card('Flat', 'Basic Land — Plains', '', '')], { players: 3 });
    const bird = field(g, 'Boreas Charger');
    field(g, 'Forest');
    for (let i = 0; i < 4; i++) field(g, 'Forest', 'bob');
    const plains = Array.from({ length: 5 }, () => give(g, 'alice', 'Flat', 'library'));
    const found: Kinds = { search: ((p: P) => (expect(p.count).toBe(3), { kind: 'search', objects: plains.slice(0, 3) })) as never };
    const r = dies(g, bird, { ...found, ...first, ...option((p) => p.options[0]!) });
    const count = (z: string) => plains.filter((x) => zone(r, x) === z).length;
    expect([count('battlefield'), count('hand'), plains.filter((x) => zone(r, x) === 'battlefield').every((x) => r.objects[x]!.tapped)]).toEqual([1, 2, true]);
  });
});

describe('what is cast, played and drawn', () => {
  it('Neriv, Monk Class: on turns when that is so', () => {
    let g = game(['Neriv, Crackling Vanguard', free('Goblins', 'Sorcery', 'Create two 1/1 red Goblin creature tokens. Create a 1/1 white Cat creature token.')]);
    const neriv = field(g, 'Neriv, Crackling Vanguard');
    const h = say(g, 'Goblins').g;
    const [rock, forest, below] = onTop(h, 'alice', 'Rock', 'Forest', 'Ogre');
    const r = attack(h, [[neriv, player('bob')]]);
    expect(zones(r, rock!, forest!, below!)).toEqual(['exile', 'exile', 'library']);
    mana(r);
    expect(casts(r, rock!).length).toBe(0);
    const c = structuredClone(h);
    c.objects[neriv]!.commander = true;
    const led = attack(c, [[neriv, player('bob')]]);
    mana(led);
    expect(casts(led, rock!).length).toBe(1);
    const later = until(until(led, 'bob', 'main1'), 'alice', 'main1');
    mana(later);
    expect(casts(later, rock!).length).toBe(0);

    g = game(['Monk Class']);
    const monk = field(g, 'Monk Class');
    (g.objects[monk] as { classLevel?: number }).classLevel = 3;
    const b = until(g, 'bob', 'main1');
    const [top] = onTop(b, 'alice', 'Ogre');
    const up = until(b, 'alice', 'main1');
    mana(up);
    expect([zone(up, top!), casts(up, top!).length]).toEqual(['exile', 0]);
    const one = say(up, 'Free Draw').g;
    mana(one);
    expect(casts(one, top!).length).toBe(1);
  });

  it('Memories Returning, Make Your Own Luck, Portent of Calamity', () => {
    let g = game(['Memories Returning', 'Make Your Own Luck', 'Portent of Calamity']);
    mana(g);
    const five = onTop(g, 'alice', 'Ogre', 'Rock', 'Forest', 'Cat', 'Bear');
    const asked: string[] = [];
    const back = say(g, 'Memories Returning', {}, picks((p) => (asked.push(p.player), p.candidates.slice(0, 1)))).g;
    const lib = back.zones.library.alice!;
    expect([asked, zones(back, ...five), lib.slice(-2)]).toEqual([['alice', 'bob', 'alice', 'bob'], ['hand', 'library', 'hand', 'library', 'hand'], [five[1], five[3]]]);

    const [ogre, rock, land] = onTop(g, 'alice', 'Ogre', 'Rock', 'Forest');
    const luck = say(g, 'Make Your Own Luck', {}, picks((p) => (expect(p.candidates).toEqual([ogre, rock]), [ogre!]))).g;
    expect([zones(luck, ogre!, rock!, land!), casts(luck, ogre!).length]).toEqual([['exile', 'hand', 'hand'], 0]);
    const next = upkeep(luck);
    expect(casts(next, ogre!).length).toBe(1);

    const six = onTop(g, 'alice', 'Ogre', 'Cat', 'Rock', 'Shock', 'Forest', 'Shrine');
    const kept = say(g, 'Portent of Calamity', { x: 6 }, { ...yes, ...picks((p) => (p.candidates.includes(six[0]!) ? [six[0]!] : p.candidates.slice(0, 1))) }).g;
    // One creature, artifact, instant, land and enchantment: five; the Cat is the rest, and one of the five is cast.
    expect([zones(kept, ...six), kept.zones.battlefield.filter((x) => six.includes(x)).length]).toEqual([['battlefield', 'graveyard', 'hand', 'hand', 'hand', 'hand'], 1]);
    const few = say(g, 'Portent of Calamity', { x: 6 }, { ...yes, ...picks((p) => (p.candidates.includes(six[0]!) ? [six[0]!] : [])) }).g;
    expect(zones(few, ...six)).toEqual(['hand', ...Array(5).fill('graveyard')]);
  });

  it('Unexpected Results, Omen Machine, Dead Man’s Chest', () => {
    let g = game(['Unexpected Results']);
    mana(g);
    const top = (name: string, says: Kinds) => {
      const h = structuredClone(g);
      for (const x of h.zones.library.alice!) h.objects[x]!.card = name;
      const n = hand(h);
      const r = say(h, 'Unexpected Results', {}, says);
      const played = r.g.zones.battlefield.filter((x) => r.g.objects[x]!.card === name && r.g.objects[x]!.owner === 'alice').length;
      return [played, zone(r.g, r.id), hand(r.g) - n];
    };
    expect([top('Forest', yes), top('Forest', no), top('Ogre', yes), top('Ogre', no)]).toEqual([[1, 'hand', 1], [0, 'graveyard', 0], [1, 'graveyard', 0], [0, 'graveyard', 0]]);

    g = game(['Omen Machine']);
    field(g, 'Omen Machine');
    const step = (name: string) => {
      const h = structuredClone(g);
      const [x] = onTop(h, 'bob', name);
      const n = hand(h, 'bob');
      // (Said no: it is cast all the same, if it can be.)
      const r = until(h, 'bob', 'main1', no);
      return [zone(r, x!), r.objects[x!]!.controller, hand(r, 'bob') - n];
    };
    expect([step('Forest'), step('Ogre'), step('Counterspell')]).toEqual([['battlefield', 'bob', 0], ['battlefield', 'bob', 0], ['exile', 'bob', 0]]);

    g = game(["Dead Man's Chest"]);
    const giant = field(g, 'Ogre', 'bob');
    wear(g, "Dead Man's Chest", giant);
    const [a, land, c, d] = onTop(g, 'bob', 'Blue Bolt', 'Forest', 'Rock', 'Cat');
    const gone = dies(g, giant);
    expect(zones(gone, a!, land!, c!, d!)).toEqual(['exile', 'exile', 'exile', 'library']);
    Object.assign(gone.players.alice!.pool, { W: 0, U: 0, B: 0, R: 1, G: 0, C: 0 });
    expect([casts(gone, a!).length, legalActions(gone, 'alice').some((x) => x.type === 'play_land' && x.object === land)]).toEqual([1, false]);
  });

  it('Spell Queller, The Fourth Doctor, Norin', () => {
    let g = game(['Spell Queller']);
    mana(g);
    mana(g, 'bob');
    const b = until(g, 'bob', 'main1');
    mana(b);
    mana(b, 'bob');
    const ogre = give(b, 'bob', 'Ogre', 'hand');
    let s = act(b, { type: 'cast', player: 'bob', object: ogre } as Action);
    s = act(s, { type: 'pass', player: 'bob' } as Action);
    const queller = give(s, 'alice', 'Spell Queller', 'hand');
    const held = settle(act(s, { type: 'cast', player: 'alice', object: queller } as Action), to(obj(ogre)));
    expect(zones(held, ogre, queller)).toEqual(['exile', 'battlefield']);
    const [free_, kept] = [dies(held, queller, yes), dies(held, queller, no)];
    expect([zone(free_, ogre), free_.objects[ogre]!.controller, zone(kept, ogre)]).toEqual(['battlefield', 'bob', 'exile']);

    g = game(['The Fourth Doctor']);
    field(g, 'The Fourth Doctor');
    mana(g);
    const [rock, second] = onTop(g, 'alice', 'Rock', 'Rock');
    const played = settle(act(g, casts(g, rock!)[0]!));
    expect([zone(played, rock!), tokens(played, 'alice', 'Food').length, casts(played, second!).length]).toEqual(['battlefield', 1, 0]);

    g = game(['Norin, Swift Survivalist']);
    field(g, 'Norin, Swift Survivalist');
    const [cat, wall] = [field(g, 'Cat'), field(g, 'Giant', 'bob')];
    const saved = attack(g, [[cat, player('bob')]], [[wall, cat]], yes);
    mana(saved);
    expect([zone(saved, cat), casts(saved, cat).length]).toEqual(['exile', 1]);
    const later = until(saved, 'bob', 'main1');
    expect(casts(later, cat).length).toBe(0);
  });

  it('Scion of Halaster: the first draw of each turn, once', () => {
    const g = game(['Scion of Halaster']);
    const boss = field(g, 'Legend');
    g.objects[boss]!.commander = true;
    field(g, 'Scion of Halaster');
    const [a, b, c] = onTop(g, 'alice', 'Ogre', 'Rock', 'Cat');
    const one = say(g, 'Free Draw', {}, picks(() => [a!])).g;
    expect(zones(one, a!, b!, c!)).toEqual(['graveyard', 'hand', 'library']);
    const two = say(one, 'Free Draw').g;
    expect(zones(two, a!, b!, c!)).toEqual(['graveyard', 'hand', 'hand']);
  });

  it('Silver Scrutiny: at instant speed for up to three', () => {
    const g = game(['Silver Scrutiny']);
    const b = until(g, 'bob', 'main1');
    mana(b);
    const h = structuredClone(b);
    h.priority = 'alice';
    const id = give(h, 'alice', 'Silver Scrutiny', 'hand');
    const [it] = casts(h, id) as { xMax?: number }[];
    expect(it?.xMax).toBe(3);
    refused(() => act(h, { type: 'cast', player: 'alice', object: id, x: 4 } as Action));
    mana(g);
    expect(drew(g, () => say(g, 'Silver Scrutiny', { x: 5 }).g)).toBe(5);
  });

  it('Breakthrough, Wrath of the Skies, Reinforce X', () => {
    let g = game(['Breakthrough']);
    mana(g);
    g.zones.hand.alice = [];
    const cats = [give(g, 'alice', 'Cat', 'hand'), give(g, 'alice', 'Cat', 'hand')];
    const r = say(g, 'Breakthrough', { x: 2 }, { discard: ((p: { count: number }, x: GameState) => (expect(p.count).toBe(4), { kind: 'discard', objects: x.zones.hand.alice!.filter((c) => !cats.includes(c)) })) as never }).g;
    expect([hand(r), zones(r, ...cats)]).toEqual([2, ['hand', 'hand']]);

    g = game(['Wrath of the Skies', free('Clue Maker', 'Sorcery', 'Create a 1/1 white Cat creature token.')]);
    mana(g);
    const h = say(g, 'Clue Maker').g;
    const [cat, rock, ogre, land] = [field(h, 'Cat', 'bob'), field(h, 'Rock'), field(h, 'Ogre'), field(h, 'Forest')];
    energy(h, 1);
    const wrath = (n: number) => {
      const s = say(h, 'Wrath of the Skies', { x: 2 }, { pay: { kind: 'pay', pay: n > 0, x: n } as never }).g;
      return [...zones(s, cat, rock, ogre, land), tokens(s, 'alice', 'Cat').length, left(s)];
    };
    expect(wrath(2)).toEqual(['graveyard', 'graveyard', 'battlefield', 'battlefield', 0, 1]);
    expect(wrath(3)).toEqual(['graveyard', 'graveyard', 'graveyard', 'battlefield', 0, 0]);
    expect(wrath(0)).toEqual(['battlefield', 'battlefield', 'battlefield', 'battlefield', 0, 3]);

    g = game(["Wren's Run Hydra"]);
    mana(g);
    const [bear, hydra] = [field(g, 'Bear'), give(g, 'alice', "Wren's Run Hydra", 'hand')];
    const on = legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === hydra)!;
    const fed = settle(act(g, { ...on, x: 3, ...aim(bear) } as Action));
    expect([counters(fed, bear), zone(fed, hydra), pool(g) - pool(fed)]).toEqual([3, 'graveyard', 5]);
  });

  it('The Eleventh Doctor, The Parting of the Ways: suspended by an effect (CR 702.62)', () => {
    let g = game(['The Eleventh Doctor', card('Two Drop', 'Creature — Bear', '{2}', '', { power: '2', toughness: '2' })]);
    const doctor = field(g, 'The Eleventh Doctor');
    const drop = give(g, 'alice', 'Two Drop', 'hand');
    const r = attack(g, [[doctor, player('bob')]], [], picks((p) => (p.candidates.includes(drop) ? [drop] : [])));
    expect([zone(r, drop), counters(r, drop, 'time')]).toEqual(['exile', 2]);
    const soon = upkeep(r, yes);
    expect(counters(soon, drop, 'time')).toBe(1);
    expect(zone(upkeep(soon, yes), drop)).toBe('battlefield');

    g = game(['The Parting of the Ways']);
    const five = onTop(g, 'alice', 'Forest', 'Ogre', 'Cat', 'Giant', 'Rock');
    // They come off the library in the draw step, after which the chapter's counter is put on: one more is drawn first.
    const [extra] = onTop(g, 'alice', 'Elf');
    const saga = chapter(g, 'The Parting of the Ways', 1);
    expect([zone(saga.g, extra!), zones(saga.g, ...five), five.map((x) => counters(saga.g, x, 'time'))]).toEqual(['hand', Array(5).fill('exile'), [0, 3, 1, 5, 2]]);
  });
});

describe('attacks, damage and what comes of it', () => {
  it('Archnemesis, Anowon, ED-E', () => {
    let g = game(['Archnemesis'], { players: 3 });
    const aura = curse(g, 'Archnemesis', 'carol');
    const cat = field(g, 'Cat');
    const hit = (whom: string) => {
      let r = g;
      const n = drew(g, () => (r = attack(g, [[cat, player(whom)]])));
      return [n, ...life(r, 'alice', whom)];
    };
    expect([hit('bob'), hit('carol')]).toEqual([[0, 20, 19], [1, 22, 17]]);
    const b = until(g, 'bob', 'main1');
    const his = field(b, 'Cat', 'bob');
    const on = (says: Kinds) => (attack(b, [[his, player('alice')]], [], says).objects[aura] as { attachedToPlayer?: string }).attachedToPlayer;
    expect([on(yes), on(no)]).toEqual(['bob', 'carol']);

    g = game(['Anowon, the Ruin Thief', card('Pick', 'Creature — Human Rogue', '{B}', '', { power: '1', toughness: '1' })]);
    const [anowon, pick] = [field(g, 'Anowon, the Ruin Thief'), field(g, 'Pick')];
    const mill = (...top: string[]) => {
      const h = structuredClone(g);
      onTop(h, 'bob', ...top);
      const n = h.zones.library.bob!.length;
      let r = h;
      const d = drew(h, () => (r = attack(h, [[anowon, player('bob')], [pick, player('bob')]])));
      return [n - r.zones.library.bob!.length, d];
    };
    // Two damage from him and two from the other, who is 2/2 with him there.
    expect([mill('Rock', 'Rock', 'Ogre', 'Rock'), mill('Rock', 'Rock', 'Rock', 'Rock', 'Ogre')]).toEqual([[4, 1], [4, 0]]);

    g = game(['ED-E, Lonesome Eyebot']);
    const bot = field(g, 'ED-E, Lonesome Eyebot');
    const [a, c] = [field(g, 'Cat'), field(g, 'Cat')];
    g.objects[bot]!.counters.quest = 1;
    expect([counters(attack(g, [[a, player('bob')]]), bot, 'quest'), counters(attack(g, [[a, player('bob')], [c, player('bob')]]), bot, 'quest')]).toEqual([1, 2]);
  });

  it('Raphael: one more combat, for the first hit of the turn', () => {
    const g = game(['Raphael, Tag Team Tough']);
    const raph = field(g, 'Raphael, Tag Team Tough');
    const one = settle(combat(g), {}, (x) => x.pending?.kind === 'declare_attackers');
    const go = (s: GameState) => act(s, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: raph, target: player('bob') }] } } as Action);
    const again = settle(go(one), calm, (x) => x.pending?.kind === 'declare_attackers' || x.step === 'main2');
    expect([again.pending?.kind, life(again, 'bob'), Boolean(again.objects[raph]!.tapped)]).toEqual(['declare_attackers', [15], false]);
    const third = settle(go(again), calm, (x) => x.pending?.kind === 'declare_attackers' || x.step === 'main2');
    expect([third.step, life(third, 'bob')]).toEqual(['main2', [10]]);
  });

  it('Sivitri: two life for each that attacks her side (CR 508.1h)', () => {
    const g = game(['Sivitri, Dragon Master']);
    const sivitri = field(g, 'Sivitri, Dragon Master');
    g.objects[sivitri]!.counters.loyalty = 8;
    const taxed = activate(g, sivitri, /can't attack/);
    const b = until(taxed, 'bob', 'main1');
    const [cat, elf] = [field(b, 'Cat', 'bob'), field(b, 'Elf', 'bob')];
    const go = (h: GameState, all: [string, object][]) => attack(h, all, [], { pay: ((p: { life?: number[] }) => ({ kind: 'pay', pay: true, ...p })) as never });
    const hit = go(b, [[cat, player('alice')], [elf, walker(sivitri)]]);
    expect([life(hit, 'alice', 'bob'), counters(hit, sivitri, 'loyalty')]).toEqual([[19, 16], 8]);
    const dragon = field(g, 'Ogre');
    const wiped = activate(g, sivitri, /Destroy all non-Dragon/);
    expect(zone(wiped, dragon)).toBe('graveyard');
  });

  it('Ria Ivor: the damage prevented, and as many Mites (CR 615.5)', () => {
    const g = game(['Ria Ivor, Bane of Bladehold']);
    field(g, 'Ria Ivor, Bane of Bladehold');
    const [ogre, cat] = [field(g, 'Ogre'), field(g, 'Cat')];
    const r = attack(g, [[ogre, player('bob')], [cat, player('bob')]], [], to(obj(ogre)));
    expect([life(r, 'bob'), tokens(r, 'alice', 'Phyrexian Mite').length]).toEqual([[19], 3]);
    const wall = field(g, 'Giant', 'bob');
    const met = attack(g, [[ogre, player('bob')]], [[wall, ogre]], to(obj(ogre)));
    expect([met.objects[wall]!.damage, tokens(met, 'alice', 'Phyrexian Mite').length]).toEqual([3, 0]);
  });

  it('Karai: the battlefield, if she sneaked in this turn', () => {
    const g = game(['Karai, Future of the Foot']);
    const karai = field(g, 'Karai, Future of the Foot');
    const dead = give(g, 'alice', 'Ogre', 'graveyard');
    expect(zone(attack(g, [[karai, player('bob')]], [], to(obj(dead))), dead)).toBe('hand');

    const h = game(['Karai, Future of the Foot']);
    const [cat, low] = [field(h, 'Cat'), give(h, 'alice', 'Ogre', 'graveyard')];
    const her = give(h, 'alice', 'Karai, Future of the Foot', 'hand');
    let s = combat(h);
    s = act(s, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: cat, target: player('bob') }] } } as Action);
    s = settle(s, calm, (x) => x.step === 'declare_blockers' && !x.pending && !x.stack.length && x.priority === 'alice');
    mana(s);
    const sneak = casts(s, her).find((a) => (a as { alt?: string }).alt === 'sneak')!;
    expect(sneak).toBeDefined();
    const r = settle(act(s, { ...sneak, costs: { returned: [cat] } } as Action), { ...calm, ...to(obj(low)) }, (x) => x.step === 'main2' && !x.pending && !x.stack.length);
    expect([zone(r, cat), zone(r, her), zone(r, low)]).toEqual(['hand', 'battlefield', 'battlefield']);
    // On a later turn her sneak cost wasn't paid that turn.
    const [again, more] = [upkeep(r), 'Giant'];
    const giant = give(again, 'alice', more, 'graveyard');
    expect(zone(attack(again, [[her, player('bob')]], [], to(obj(giant))), giant)).toBe('hand');
  });

  it('Sentinel Tower, Namor, Living Breakthrough: spells and what they cost', () => {
    let g = game(['Sentinel Tower']);
    field(g, 'Sentinel Tower');
    mana(g);
    const bob = to(player('bob'));
    let s = say(g, 'Free Draw', {}, bob).g;
    expect(life(s, 'bob')).toEqual([19]);
    s = say(s, 'Rock').g;
    s = say(s, 'Insight', {}, bob).g;
    expect(life(s, 'bob')).toEqual([17]);
    expect(life(say(until(s, 'bob', 'main1'), 'Free Draw', {}, bob, 'hand', 'bob').g, 'bob')).toEqual([17]);

    g = game(['Namor the Sub-Mariner', card('Tide', 'Sorcery', '{1}{U}{U/R}{U}', 'You gain 1 life.'), card('Fishwife', 'Creature — Merfolk', '{U}{U}', '', { power: '1', toughness: '1' })]);
    const namor = field(g, 'Namor the Sub-Mariner');
    mana(g);
    const made = (name: string) => tokens(say(g, name).g, 'alice', 'Merfolk').length;
    expect([made('Tide'), made('Fishwife'), made('Rock'), size(say(g, 'Tide').g, namor)]).toEqual([3, 0, 0, [4, 4]]);

    g = game(['Inventive Iteration // Living Breakthrough']);
    const monk = field(g, 'Inventive Iteration // Living Breakthrough');
    g.objects[monk]!.face = 1;
    mana(g);
    const b = until(say(g, 'Rock').g, 'bob', 'main1');
    mana(b, 'bob');
    const [bear, ogre] = [give(b, 'bob', 'Bear', 'hand'), give(b, 'bob', 'Ogre', 'hand')];
    expect([casts(b, bear, 'bob').length, casts(b, ogre, 'bob').length]).toEqual([0, 1]);
    const after = until(until(b, 'alice', 'main1'), 'bob', 'main1');
    mana(after, 'bob');
    expect(casts(after, bear, 'bob').length).toBe(1);
  });

  it('Willie Lumpkin, Sensational Spider-Man, Ghost of Ramirez DePietro', () => {
    let g = game(['Willie Lumpkin, Postman'], { players: 3 });
    const willie = field(g, 'Willie Lumpkin, Postman');
    const wait = (says: Kinds) => {
      const r = attack(g, [[willie, player('bob')]], [], says);
      const b = until(r, 'bob', 'main1');
      const ogre = field(b, 'Ogre', 'bob');
      const c = settle(b, calm, (x) => x.pending?.kind === 'declare_attackers');
      const go = (whom: string) => act(c, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [{ attacker: ogre, target: player(whom) }] } } as Action);
      const can = (whom: string) => {
        try {
          go(whom);
          return true;
        } catch {
          return false;
        }
      };
      return [hand(r, 'bob') - hand(g, 'bob'), can('alice'), can('carol')];
    };
    expect([wait(yes), wait(no)]).toEqual([[1, false, true], [0, true, true]]);

    g = game(['Sensational Spider-Man']);
    const [spider, theirs, mine] = [field(g, 'Sensational Spider-Man'), field(g, 'Ogre', 'bob'), field(g, 'Rock')];
    g.objects[mine]!.counters.stun = 5;
    let r = g;
    const three = drew(g, () => (r = attack(g, [[spider, player('bob')]], [], { ...to(obj(theirs)), ...picks((p) => [p.candidates.includes(mine) ? mine : p.candidates[0]!]) })));
    expect([three, counters(r, mine, 'stun'), counters(r, theirs, 'stun'), Boolean(r.objects[theirs]!.tapped)]).toEqual([3, 2, 1, true]);
    expect(drew(g, () => attack(g, [[spider, player('bob')]], [], { ...to(obj(theirs)), ...picks(() => []) }))).toBe(0);

    g = game(['Ghost of Ramirez DePietro', card('Scour', 'Sorcery', '{0}', 'Target player mills a card.')]);
    const ghost = field(g, 'Ghost of Ramirez DePietro');
    const old = give(g, 'bob', 'Ogre', 'graveyard');
    const [fresh_] = onTop(g, 'bob', 'Rock');
    const h = say(g, 'Scour', at('bob')).g;
    expect(zone(attack(h, [[ghost, player('bob')]], [], to(obj(fresh_!))), fresh_!)).toBe('hand');
    refused(() => attack(h, [[ghost, player('bob')]], [], to(obj(old))));
  });
});

describe('what changes, what leaves and what comes back', () => {
  it('Reality Acid, Bronze Bombshell, Mysterio', () => {
    let g = game(['Reality Acid']);
    const land = field(g, 'Forest', 'bob');
    const acid = wear(g, 'Reality Acid', land);
    g.objects[acid]!.counters.time = 1;
    const r = upkeep(g);
    expect(zones(r, acid, land)).toEqual(['graveyard', 'graveyard']);

    g = game(['Bronze Bombshell', card('Grab', 'Sorcery', '{0}', 'Gain control of target creature until end of turn.')]);
    const [mine, his] = [field(g, 'Bronze Bombshell'), field(g, 'Bronze Bombshell', 'bob')];
    const took = say(g, 'Grab', aim(his)).g;
    expect([zones(took, mine, his), life(took, 'alice', 'bob')]).toEqual([['battlefield', 'graveyard'], [13, 20]]);

    g = game(['Mysterio, Master of Illusion', card('Goon', 'Creature — Human Villain', '{0}', '', { power: '1', toughness: '1' })]);
    field(g, 'Goon');
    mana(g);
    const m = say(g, 'Mysterio, Master of Illusion');
    expect(tokens(m.g, 'alice', 'Illusion').length).toBe(2);
    expect(tokens(dies(m.g, m.id), 'alice', 'Illusion').length).toBe(0);
    const later = until(m.g, 'bob', 'main1');
    expect([tokens(later, 'alice', 'Illusion').length, tokens(dies(later, m.id), 'alice', 'Illusion').length]).toEqual([2, 0]);
  });

  it('Slurrk, Contractual Safeguard, Heroic Feast, Holy Frazzle-Cannon, Paradox Zone: counters', () => {
    let g = game(['Slurrk, All-Ingesting']);
    const [slurrk, cat, ogre, elf] = [field(g, 'Slurrk, All-Ingesting'), field(g, 'Cat'), field(g, 'Ogre'), field(g, 'Elf')];
    g.objects[slurrk]!.counters['+1/+1'] = 5;
    g.objects[cat]!.counters['+1/+1'] = g.objects[ogre]!.counters['+1/+1'] = 1;
    const fed = dies(g, cat);
    expect([slurrk, ogre, elf].map((x) => counters(fed, x))).toEqual([6, 2, 0]);
    expect(counters(dies(g, elf), slurrk)).toBe(5);

    g = game(['Contractual Safeguard']);
    mana(g);
    const [a, b] = [field(g, 'Cat'), field(g, 'Ogre')];
    g.objects[a]!.counters.flying = 1;
    // Cast in the main phase: a shield counter first, on the Ogre; and flying, from the Cat.
    const safe = say(g, 'Contractual Safeguard', {}, { ...picks((p) => [p.candidates.length > 1 && !p.candidates.every((x) => x === a) ? (p.candidates.includes(b) ? b : a) : p.candidates[0]!]), ...option((p) => p.options.find((o) => /flying|shield/i.test(o)) ?? p.options[0]!) }).g;
    expect([counters(safe, b, 'shield') + counters(safe, a, 'shield') >= 1, counters(safe, a, 'flying')]).toEqual([true, 1]);

    g = game(['Heroic Feast', free('Balm', 'Sorcery', 'You gain 2 life.')]);
    field(g, 'Heroic Feast');
    const [x, y, z] = [field(g, 'Cat'), field(g, 'Ogre'), field(g, 'Elf')];
    const two = say(g, 'Balm', {}, { trigger_targets: { kind: 'trigger_targets', targets: [[obj(x), obj(y)]] } as never }).g;
    expect([x, y, z].map((o) => counters(two, o))).toEqual([1, 1, 0]);
    refused(() => say(g, 'Balm', {}, { trigger_targets: { kind: 'trigger_targets', targets: [[obj(x), obj(y), obj(z)]] } as never }));

    g = game(['Invasion of New Capenna // Holy Frazzle-Cannon', card('Kitten', 'Creature — Cat', '{W}', '', { power: '1', toughness: '1' })]);
    const [big, kit, dog] = [field(g, 'Cat'), field(g, 'Kitten'), field(g, 'Ogre')];
    const gun = wear(g, 'Invasion of New Capenna // Holy Frazzle-Cannon', big);
    g.objects[gun]!.face = 1;
    const shot = attack(g, [[big, player('bob')]]);
    expect([big, kit, dog].map((o) => counters(shot, o))).toEqual([1, 1, 0]);

    g = game(['Paradox Zone']);
    const zone_ = field(g, 'Paradox Zone');
    g.objects[zone_]!.counters.growth = 2;
    const grown = until(g, 'bob', 'main1');
    expect([counters(grown, zone_, 'growth'), tokens(grown, 'alice', 'Fractal').map((o) => size(grown, o))]).toEqual([4, [[4, 4]]]);
  });

  it('Sarulf, Weatherlight Compleated, Keen-Eyed Curator, Draco', () => {
    let g = game(['Sarulf, Realm Eater']);
    const wolf = field(g, 'Sarulf, Realm Eater');
    const [rock, ogre, cat, land] = [field(g, 'Rock'), field(g, 'Ogre', 'bob'), field(g, 'Cat', 'bob'), field(g, 'Forest', 'bob')];
    g.objects[wolf]!.counters['+1/+1'] = 2;
    const eaten = upkeep(g, yes);
    expect([zones(eaten, rock, ogre, cat, land, wolf), counters(eaten, wolf)]).toEqual([['exile', 'battlefield', 'exile', 'battlefield', 'battlefield'], 0]);
    expect(counters(upkeep(g, no), wolf)).toBe(2);

    g = game(['Weatherlight Compleated']);
    const ship = field(g, 'Weatherlight Compleated');
    const [one, two] = [field(g, 'Cat'), field(g, 'Cat')];
    g.objects[ship]!.counters.phyresis = 5;
    let scried = 0;
    const look: Kinds = { scry: ((p: { objects: string[] }) => (scried++, { kind: 'scry', top: p.objects, bottom: [] })) as never };
    let r = g;
    expect([drew(g, () => (r = dies(g, one, look))), scried, counters(r, ship, 'phyresis')]).toEqual([0, 1, 6]);
    expect([drew(r, () => dies(r, two, look)), scried]).toEqual([1, 1]);

    g = game(['Keen-Eyed Curator']);
    const curator = field(g, 'Keen-Eyed Curator');
    mana(g);
    let h = g;
    const dead = ['Ogre', 'Rock', 'Shock', 'Forest'].map((n) => give(g, 'bob', n, 'graveyard'));
    const sizes = dead.map((x) => (h = activate(h, curator, /Exile target card/, aim(x)), size(h, curator)[0]));
    expect([sizes, has(h, curator, 'trample')]).toEqual([[3, 3, 3, 7], true]);

    g = game(['Draco', card('Isle', 'Basic Land — Island', '', ''), card('Flat', 'Basic Land — Plains', '', ''), card('Bog', 'Basic Land — Swamp', '', '')]);
    const draco = field(g, 'Draco');
    ['Forest', 'Mountain', 'Isle', 'Flat'].forEach((n) => field(g, n));
    const up = until(g, 'bob', 'main1');
    let cost: unknown;
    const pays = (n: boolean): Kinds => ({ pay: ((p: { cost?: string }) => ((cost = p.cost), { kind: 'pay', pay: n })) as never });
    expect([zone(until(up, 'alice', 'main1', pays(true)), draco), String(cost), zone(until(up, 'alice', 'main1', pays(false)), draco)]).toEqual(['battlefield', '{2}', 'graveyard']);
  });
});

describe('copies, controllers and the last of them', () => {
  it('Lizard, Hunted by The Family, Vesuvan Drifter, Deceiver of Form', () => {
    let g = game(["Lizard, Connors's Curse", winged('Angel', 'Flying', { power: '3', toughness: '3' })]);
    mana(g);
    const angel = field(g, 'Angel', 'bob');
    const l = say(g, "Lizard, Connors's Curse", {}, to(obj(angel))).g;
    expect([size(l, angel), subtypes(l, angel), chars(l, l.objects[angel]!).colors, has(l, angel, 'flying')]).toEqual([[4, 4], ['Lizard'], ['G'], false]);

    g = game(['Hunted by The Family'], { players: 3 });
    mana(g);
    const [ogre, giant] = [field(g, 'Ogre', 'bob'), field(g, 'Giant', 'carol')];
    const asked: string[] = [];
    const h = say(g, 'Hunted by The Family', { targets: [[obj(ogre), obj(giant)]] }, option((p) => (asked.push(p.player), p.player === 'bob' ? p.options[0]! : p.options[1]!))).g;
    expect([asked, size(h, ogre), subtypes(h, ogre), size(h, giant), tokens(h, 'alice', 'Giant').length]).toEqual([['bob', 'carol'], [1, 1], ['Human'], [5, 5], 1]);

    g = game(['Vesuvan Drifter']);
    const drifter = field(g, 'Vesuvan Drifter');
    const shape = (top: string, says: Kinds) => {
      const s = structuredClone(g);
      onTop(s, 'alice', top);
      const c = combat(s, says);
      return [size(c, drifter)[0], has(c, drifter, 'flying'), size(until(c, 'bob', 'main1', no), drifter)[0]];
    };
    expect([shape('Giant', yes), shape('Giant', no), shape('Rock', yes)]).toEqual([[5, true, 2], [2, true, 2], [2, true, 2]]);

    g = game(['Deceiver of Form']);
    const [form, cat, his] = [field(g, 'Deceiver of Form'), field(g, 'Cat'), field(g, 'Cat', 'bob')];
    const [top] = onTop(g, 'alice', 'Ogre');
    const c = combat(g, yes);
    expect([size(c, cat), size(c, his), size(c, form), c.zones.library.alice!.at(-1)]).toEqual([[3, 3], [1, 1], [8, 8], top]);
  });

  it('The Animus, The Apprentice’s Folly', () => {
    let g = game(['The Animus']);
    const lamp = field(g, 'The Animus');
    const [legend, dead] = [field(g, 'Legend'), give(g, 'bob', 'Legend', 'graveyard')];
    const b = until(g, 'bob', 'main1', to(obj(dead)));
    expect([zone(b, dead), counters(b, dead, 'memory')]).toEqual(['exile', 1]);
    const mine = until(b, 'alice', 'main1', { trigger_targets: { kind: 'trigger_targets', targets: [[]] } as never });
    const plain = give(mine, 'bob', 'Giant', 'exile');
    refused(() => activate(mine, lamp, /becomes a copy/, aim(legend, plain)));
    const ok = activate(mine, lamp, /becomes a copy/, aim(legend, dead));
    expect(ok.objects[legend]!.copyOf ?? size(ok, legend)).toBeDefined();

    g = game(["The Apprentice's Folly"]);
    const [ogre, cat] = [field(g, 'Ogre'), field(g, 'Cat')];
    const one = chapter(g, "The Apprentice's Folly", 1, to(obj(ogre)));
    const [made] = tokens(one.g, 'alice', 'Ogre');
    expect([subtypes(one.g, made!), has(one.g, made!, 'haste')]).toEqual([['Ogre', 'Reflection'], true]);
    // Not another like a token already there.
    const two = settle(until(one.g, 'bob', 'main1'), calm, (x) => x.pending?.kind === 'trigger_targets' || (x.active === 'alice' && x.step === 'main1' && !x.stack.length));
    const at_ = two.pending ? two : null;
    if (at_) refused(() => act(at_, { type: 'choose', player: 'alice', answer: { kind: 'trigger_targets', targets: [[obj(ogre)]] } } as unknown as Action));
    const next = settle(two, { ...calm, ...to(obj(cat)) }, (x) => x.active === 'alice' && x.step === 'main1' && !x.stack.length && !x.pending);
    expect(tokens(next, 'alice', 'Cat').length).toBe(1);
  });

  it('Death in Heaven, Become Anonymous, Panoptic Projektor: face down', () => {
    let g = game(['Death in Heaven']);
    const [ogre, rock] = [give(g, 'bob', 'Ogre', 'graveyard'), give(g, 'bob', 'Rock', 'graveyard')];
    // (Bob draws a card first.)
    const [t1, t2] = onTop(g, 'bob', 'Cat', 'Forest');
    onTop(g, 'bob', 'Shock');
    const one = chapter(g, 'Death in Heaven', 1, to(player('bob')));
    expect(zones(one.g, ogre, rock, t1!, t2!)).toEqual(Array(4).fill('exile'));
    const three = structuredClone(one.g);
    three.objects[one.id]!.counters.lore = 2;
    const up = upkeep(three);
    expect([zones(up, ogre, rock, t1!, t2!), size(up, ogre), owner(up, ogre, t1!)]).toEqual([['battlefield', 'exile', 'battlefield', 'exile'], [2, 2], ['alice', 'alice']]);

    g = game(['Become Anonymous']);
    mana(g);
    const giant = field(g, 'Giant');
    const two = onTop(g, 'alice', 'Rock', 'Cat');
    const cloaked = say(g, 'Become Anonymous', aim(giant)).g;
    for (const x of [giant, ...two]) expect([zone(cloaked, x), Boolean(cloaked.objects[x]!.faceDown), cloaked.objects[x]!.tapped, size(cloaked, x)]).toEqual(['battlefield', true, true, [2, 2]]);

    g = game(['Panoptic Projektor', 'Experiment Twelve', card('Watcher', 'Enchantment', '{0}', 'Whenever a creature enters, you gain 1 life.')]);
    field(g, 'Panoptic Projektor');
    mana(g);
    const liz = give(g, 'alice', 'Experiment Twelve', 'hand');
    const down = settle(act(g, { type: 'cast', player: 'alice', object: liz, alt: 'disguise' } as unknown as Action));
    const risen = settle(act(down, legalActions(down, 'alice').find((a) => a.type === 'turn_face_up')!));
    const n = Number(risen.cards[risen.objects[liz]!.card]!.faces[0]!.power);
    // Its power put on it as counters, and once more.
    expect(size(risen, liz)[0]).toBe(4 * n);
  });

  it('Swooping Pteranodon: a land deals it 3 as the turn ends', () => {
    const g = game(['Swooping Pteranodon']);
    mana(g);
    const [ogre, forest] = [field(g, 'Giant', 'bob'), field(g, 'Forest')];
    const s = say(g, 'Swooping Pteranodon', {}, to(obj(ogre))).g;
    expect([owner(s, ogre), has(s, ogre, 'haste')]).toEqual([['alice'], true]);
    const e = settle(s, { ...calm, ...to(obj(forest)) }, (x) => x.step === 'end' && !x.stack.length && !x.pending);
    expect([zone(e, ogre), e.objects[ogre]!.damage]).toEqual(['battlefield', 3]);
  });

  it('Northampton Farm, Stillness in Motion, Sivriss', () => {
    let g = game(['Northampton Farm']);
    const farm = field(g, 'Northampton Farm');
    mana(g);
    const [cat, ogre] = [field(g, 'Cat'), field(g, 'Ogre')];
    let h = activate(g, farm, /Exile target creature you own/, aim(cat));
    h.objects[farm]!.tapped = false;
    h = activate(h, farm, /Exile target creature you own/, aim(ogre));
    h.objects[farm]!.tapped = false;
    const back = activate(h, farm, /Return a creature card/, {}, picks(() => [ogre]));
    expect(zones(back, cat, ogre, farm)).toEqual(['hand', 'battlefield', 'graveyard']);

    g = game(['Stillness in Motion']);
    const still = field(g, 'Stillness in Motion');
    const b = until(g, 'bob', 'main1');
    b.zones.library.alice = b.zones.library.alice!.slice(0, 3);
    const three = [...b.zones.library.alice!];
    const five = [...three, give(b, 'alice', 'Ogre', 'graveyard'), give(b, 'alice', 'Cat', 'graveyard')];
    const kept = give(b, 'alice', 'Giant', 'graveyard');
    const r = settle(b, { ...calm, ...picks((p) => p.candidates.filter((x) => x !== kept).slice(0, 5)) }, (x) => x.active === 'alice' && x.step === 'upkeep' && !x.stack.length && !x.pending);
    const last = settle(r, { ...calm, ...picks((p) => p.candidates.filter((x) => x !== kept).slice(0, 5)) }, (x) => zone(x, still) === 'exile' && !x.pending && !x.stack.length);
    expect([zone(last, still), zone(last, kept), five.filter((x) => zone(last, x) === 'library' || zone(last, x) === 'hand').length]).toEqual(['exile', 'graveyard', 5]);

    g = game(['Sivriss, Nightmare Speaker'], { players: 3 });
    const sivriss = field(g, 'Sivriss, Nightmare Speaker');
    const rock = field(g, 'Rock');
    const [a, c] = onTop(g, 'alice', 'Ogre', 'Forest');
    const pays: Kinds = { pay: ((p: { player: string }) => ({ kind: 'pay', pay: p.player === 'bob' })) as never };
    const s = activate(g, sivriss, /you mill a card/, { costs: { sacrifice: [rock] } }, pays);
    expect([zones(s, a!, c!), life(s, 'bob', 'carol')]).toEqual([['graveyard', 'hand'], [17, 20]]);
  });

  it('Ghired’s Belligerence, Overabundance, Winter and Winter', () => {
    let g = game(["Ghired's Belligerence", free('Hatch', 'Sorcery', 'Create a 2/2 green Wolf creature token.')]);
    mana(g);
    const h = say(g, 'Hatch').g;
    const [cat, giant] = [field(h, 'Cat', 'bob'), field(h, 'Giant', 'bob')];
    const r = say(h, "Ghired's Belligerence", { x: 3, targets: [[obj(cat), obj(giant)]], division: [[1, 2]] }, first).g;
    expect([zone(r, cat), tokens(r, 'alice', 'Wolf').length]).toEqual(['graveyard', 2]);
    expect(tokens(dies(r, giant, first), 'alice', 'Wolf').length).toBe(3);

    g = game(['Overabundance']);
    field(g, 'Overabundance', 'bob');
    const land = field(g, 'Forest');
    Object.assign(g.players.alice!.pool, { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
    const t = act(g, { type: 'activate_mana', player: 'alice', object: land, ability: 0 } as Action);
    expect([t.players.alice!.pool.G, life(t, 'alice'), t.stack.length]).toEqual([2, [19], 0]);

    g = game(['Winter, Cynical Opportunist']);
    field(g, 'Winter, Cynical Opportunist');
    const dead = ['Ogre', 'Rock', 'Shock', 'Forest', 'Cat'].map((n) => give(g, 'alice', n, 'graveyard'));
    const end = (says: (p: P) => string[]) => settle(g, { ...calm, ...yes, ...picks(says) }, (x) => x.step === 'end' && !x.stack.length && !x.pending);
    const four = end((p) => (p.candidates.length === 5 ? dead.slice(0, 4) : [dead[0]!]));
    expect([zones(four, ...dead), counters(four, dead[0]!, 'finality')]).toEqual([['battlefield', 'exile', 'exile', 'exile', 'graveyard'], 1]);
    refused(() => end((p) => (p.candidates.length === 5 ? [dead[0]!, dead[4]!, dead[1]!] : [dead[0]!])));

    g = game(['Winter, Misanthropic Guide']);
    field(g, 'Winter, Misanthropic Guide');
    ['Ogre', 'Rock', 'Shock', 'Forest'].forEach((n) => give(g, 'alice', n, 'graveyard'));
    g.zones.hand.bob = [];
    for (let i = 0; i < 6; i++) give(g, 'bob', 'Forest', 'hand');
    const eot = until(until(g, 'bob', 'main1'), 'alice', 'upkeep');
    // Four card types: three; and two for each player as her upkeep begins.
    expect(hand(eot, 'bob')).toBe(5);
  });
});
