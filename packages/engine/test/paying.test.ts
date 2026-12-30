import { describe, expect, it } from 'vitest';
import { legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle } from './cedh.js';
import { no, onTop, tap, tokens, use, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at, card, counters, dies, drew, game, has, obj, objects, owner, refused, say, zones, type P } from './saying.js';
import { calm, field, hand, life, mana, player, size, to, until, wear } from './scenes.js';

/** What abilities cost (grammar/paying.ts). */
const free = (name: string, type: string, text: string, more: object = {}) => card(name, type, '{0}', text, more);
const beast = (name: string, colors: string, type = 'Beast', more: object = {}) => card(name, `Creature — ${type}`, colors, '', { power: '2', toughness: '2', ...more });
const picks = (f: (p: P, g: GameState) => string[]): Kinds => objects((p, g) => (p.candidates.length ? f(p, g) : []));
/** What a search finds. */
const finds = (...ids: string[]): Kinds => ({ search: { kind: 'search', objects: ids } as never });
const uses = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a) => a.type === 'activate' && a.object === id) as (Action & { ability: number })[];
const upkeep = (g: GameState, who = 'alice') => until(until(g, who === 'alice' ? 'bob' : 'alice', 'main1'), who, 'upkeep');
const pool = (g: GameState, who = 'alice') => Object.values(g.players[who]!.pool).reduce((a, b) => a + (b as number), 0);

describe('Forecast (CR 702.57)', () => {
  it('from the hand, in its owner’s upkeep, once each turn; the card stays there', () => {
    const g = game(['Skyscribing', 'Pride of the Clouds']);
    const [sky, pride] = [give(g, 'alice', 'Skyscribing', 'hand'), give(g, 'alice', 'Pride of the Clouds', 'hand')];
    mana(g);
    expect([uses(g, sky).length, uses(g, pride).length]).toEqual([0, 0]);
    let u = upkeep(g);
    mana(u);
    const had = [hand(u), hand(u, 'bob')];
    u = activate(u, sky, /draws a card/);
    expect([hand(u) - had[0]!, hand(u, 'bob') - had[1]!, zone(u, sky), uses(u, sky).length]).toEqual([1, 1, 'hand', 0]);
    mana(u);
    u = activate(u, pride, /Bird/);
    expect([tokens(u, 'alice', 'Bird Token').length, zone(u, pride)]).toEqual([1, 'hand']);
    // Not in another player's upkeep.
    const theirs = upkeep(u, 'bob');
    mana(theirs);
    expect(uses(theirs, sky)).toEqual([]);
    const again = upkeep(theirs);
    mana(again);
    expect(uses(again, sky).length).toBe(1);
  });

  it('Sky Hussar taps two white or blue creatures; Paladin of Prahv, Govern the Guildless, Writ of Passage, Proclamation of Rebirth', () => {
    const g = game(['Sky Hussar', 'Paladin of Prahv', 'Govern the Guildless', 'Writ of Passage', 'Proclamation of Rebirth', beast('Owl', '{U}'), beast('Lamb', '{W}'), beast('Rat', '{B}', 'Rat', { power: '1' }), free('Bite', 'Instant', 'Target creature you control deals damage equal to its power to target player.')]);
    const ids = ['Sky Hussar', 'Paladin of Prahv', 'Govern the Guildless', 'Writ of Passage', 'Proclamation of Rebirth'].map((n) => give(g, 'alice', n, 'hand'));
    const [owl, rat] = [field(g, 'Owl'), field(g, 'Rat')];
    const dead = give(g, 'alice', 'Rat', 'graveyard');
    let u = upkeep(g);
    mana(u);
    expect(uses(u, ids[0]!)).toEqual([]);
    const lamb = field(u, 'Lamb');
    const had = hand(u);
    u = activate(u, ids[0]!, /Draw a card/);
    expect([hand(u) - had, u.objects[owl]!.tapped, u.objects[lamb]!.tapped, u.objects[rat]!.tapped]).toEqual([1, true, true, false]);
    u = activate(u, ids[4]!, /mana value 1 or less/, aim(dead));
    expect(zone(u, dead)).toBe('battlefield');
    refused(() => use(u, 'alice', ids[3]!, /power 2 or less/, aim(field(u, 'Giant'))));
    u = activate(u, ids[1]!, /that much life/, aim(rat));
    const was = life(u, 'alice')[0]!;
    u = say(u, 'Bite', { targets: [[obj(rat)], [player('bob')]] }).g;
    expect(life(u, 'alice')[0]! - was).toBe(1);
  });

  it('Tetzimoc: only during your turn, as often as you like', () => {
    const g = game(['Tetzimoc, Primal Death']);
    const t = give(g, 'alice', 'Tetzimoc, Primal Death', 'hand');
    const [a, b] = [field(g, 'Giant', 'bob'), field(g, 'Cat', 'bob')];
    mana(g);
    let s = activate(g, t, /prey counter/, aim(a));
    s = activate(s, t, /prey counter/, aim(a));
    expect([counters(s, a, 'prey'), zone(s, t)]).toEqual([2, 'hand']);
    s = say(s, 'Tetzimoc, Primal Death').g;
    expect(zones(s, a, b)).toEqual(['graveyard', 'battlefield']);
    expect(uses(until(g, 'bob', 'main1'), t)).toEqual([]);
  });
});

describe('cards put somewhere', () => {
  it('Penance, Leashling: a card from your hand on top of your library', () => {
    const g = game(['Penance', 'Leashling', 'Hidden Retreat', free('Ember', 'Instant', 'Ember deals 3 damage to any target.')]);
    const [penance, dog, retreat] = [field(g, 'Penance'), field(g, 'Leashling'), field(g, 'Hidden Retreat')];
    const [cat, giant] = [give(g, 'alice', 'Cat', 'hand'), give(g, 'alice', 'Giant', 'hand')];
    const n = hand(g);
    let s = activate(g, dog, /Return this creature/, { costs: { returned: [cat] } });
    expect([s.zones.library.alice![0], zone(s, dog), hand(s)]).toEqual([cat, 'hand', n]);
    s = activate(s, penance, /black or red source/, { costs: { returned: [giant] } }, picks((p) => p.candidates.slice(0, 1)));
    expect(s.zones.library.alice!.slice(0, 2)).toEqual([giant, cat]);
    // Hidden Retreat: that spell, for the turn.
    const ember = give(s, 'bob', 'Ember', 'hand');
    s = act(s, { type: 'pass', player: 'alice' });
    s = act(s, { type: 'cast', player: 'bob', object: ember, targets: [[player('alice')]] } as never);
    s = act(s, { type: 'pass', player: 'bob' });
    s = activate(s, retreat, /instant or sorcery spell/, aim(ember));
    expect([life(settle(s), 'alice'), zone(settle(s), ember)]).toEqual([[20], 'graveyard']);
  });

  it('Battlefield Scrounger, Void Maw, Timestream Navigator, Daniels', () => {
    let g = game(['Battlefield Scrounger']);
    const scrounger = field(g, 'Battlefield Scrounger');
    const yard = Array.from({ length: 6 }, () => give(g, 'alice', 'Cat', 'graveyard'));
    expect(uses(g, scrounger)).toEqual([]);
    yard.push(give(g, 'alice', 'Cat', 'graveyard'));
    let s = activate(g, scrounger, /bottom of your library/, { costs: { returned: yard.slice(2, 5) } });
    expect([s.zones.library.alice!.slice(-3), size(s, scrounger), uses(s, scrounger).length]).toEqual([yard.slice(2, 5), [6, 6], 0]);

    g = game(['Void Maw']);
    const maw = field(g, 'Void Maw');
    const [mine, theirs] = [field(g, 'Cat'), field(g, 'Giant', 'bob')];
    give(g, 'bob', 'Cat', 'exile');
    expect(uses(g, maw)).toEqual([]);
    s = dies(dies(g, mine), theirs);
    expect(zones(s, mine, theirs)).toEqual(['exile', 'exile']);
    s = activate(s, maw, /owner's graveyard/, { costs: { returned: [theirs] } });
    expect([zones(s, mine, theirs), s.zones.graveyard.bob!.includes(theirs), size(s, maw)]).toEqual([['exile', 'graveyard'], true, [6, 7]]);

    g = game(['Timestream Navigator', 'Daniels, Temporal Agent']);
    const nav = field(g, 'Timestream Navigator');
    mana(g);
    expect(uses(g, nav)).toEqual([]);
    for (let i = 0; i < 9; i++) field(g, 'Forest');
    s = settle(act(g, { type: 'pass', player: 'alice' }), calm, (x) => !x.pending && !x.stack.length);
    s = until(g, 'alice', 'main2');
    mana(s);
    s = activate(s, nav, /extra turn/);
    expect([s.zones.library.alice!.at(-1), until(s, 'alice', 'upkeep').turn - s.turn]).toEqual([nav, 1]);
    const daniels = give(s, 'alice', 'Daniels, Temporal Agent', 'graveyard');
    mana(s);
    s = activate(s, daniels, /gain 2 life/);
    expect([s.zones.library.alice!.at(-1), life(s, 'alice')]).toEqual([daniels, [22]]);
  });
});

describe('which things together', () => {
  it('Transmutation Font, Ormos: different names; Sphinx of the Chimes: the same name', () => {
    let g = game(['Transmutation Font', 'Ormos, Archive Keeper', 'Sphinx of the Chimes', free('Relic', 'Artifact', '')]);
    const font = field(g, 'Transmutation Font');
    mana(g);
    let s = g;
    const made: string[] = [];
    for (const kind of ['Blood', 'Blood', 'Clue', 'Food']) {
      const before = new Set(s.zones.battlefield);
      s.objects[font]!.tapped = false;
      s = activate(s, font, /your choice/, {}, { choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options.find((o) => o.includes(kind))! }) });
      made.push(s.zones.battlefield.find((x) => !before.has(x))!);
    }
    s.objects[font]!.tapped = false;
    refused(() => use(s, 'alice', font, /different names/, { costs: { sacrifice: made.slice(0, 3) } }));
    const relic = give(s, 'alice', 'Relic', 'library');
    const f = activate(s, font, /different names/, {}, finds(relic));
    expect([zone(f, relic), made.filter((x) => zone(f, x) === 'battlefield').length]).toEqual(['battlefield', 1]);

    g = game(['Ormos, Archive Keeper', 'Sphinx of the Chimes']);
    g.zones.hand.alice = [];
    const [ormos, sphinx] = [field(g, 'Ormos, Archive Keeper'), field(g, 'Sphinx of the Chimes')];
    mana(g);
    const [a, b] = [give(g, 'alice', 'Cat', 'hand'), give(g, 'alice', 'Cat', 'hand')];
    const giant = give(g, 'alice', 'Giant', 'hand');
    expect([uses(g, ormos).length, uses(g, sphinx).length]).toEqual([0, 1]);
    refused(() => use(g, 'alice', sphinx, /same name/, { costs: { discard: [a, giant] } }));
    expect(hand(activate(g, sphinx, /same name/, { costs: { discard: [a, b] } }))).toBe(5);
    const slay = give(g, 'alice', 'Slay', 'hand');
    expect(hand(activate(g, ormos, /different names/, { costs: { discard: [a, giant, slay] } }))).toBe(6);
  });

  it('Weight of Conscience, Illuminated Folio, Night Soil', () => {
    const g = game(['Weight of Conscience', 'Illuminated Folio', 'Night Soil', beast('Wolf', '{G}', 'Wolf'), beast('Bear', '{G}', 'Bear'), beast('Pup', '{W}', 'Wolf'), beast('Shape', '{U}', 'Shapeshifter', { oracle: 'Changeling' })]);
    g.zones.hand.alice = [];
    const theirs = field(g, 'Giant', 'bob');
    const [aura, folio, soil] = [wear(g, 'Weight of Conscience', theirs), field(g, 'Illuminated Folio'), field(g, 'Night Soil')];
    mana(g);
    const [wolf, bear] = [field(g, 'Wolf'), field(g, 'Bear')];
    expect(uses(g, aura)).toEqual([]);
    const pup = field(g, 'Pup');
    refused(() => use(g, 'alice', aura, /Exile enchanted/, { costs: { crew: [bear, pup] } }));
    const s = activate(g, aura, /Exile enchanted/);
    expect([zone(s, theirs), zone(s, aura), s.objects[wolf]!.tapped, s.objects[pup]!.tapped]).toEqual(['exile', 'graveyard', true, true]);
    // A color in common, cards revealed that stay in hand.
    const [x, y] = [give(g, 'alice', 'Wolf', 'hand'), give(g, 'alice', 'Pup', 'hand')];
    expect(uses(g, folio)).toEqual([]);
    const z = give(g, 'alice', 'Bear', 'hand');
    refused(() => use(g, 'alice', folio, /share a color/, { costs: { reveal: [x, y] } }));
    expect(hand(activate(g, folio, /share a color/, { costs: { reveal: [x, z] } }))).toBe(4);
    // Two from one graveyard, whoever's.
    const one = [give(g, 'alice', 'Cat', 'graveyard'), give(g, 'bob', 'Cat', 'graveyard')];
    expect(uses(g, soil)).toEqual([]);
    one.push(give(g, 'bob', 'Giant', 'graveyard'));
    refused(() => use(g, 'alice', soil, /Saproling/, { costs: { exile: one.slice(0, 2) } }));
    const n = activate(g, soil, /Saproling/);
    expect([zones(n, ...one), tokens(n, 'alice', 'Saproling Token').length]).toEqual([['graveyard', 'exile', 'exile'], 1]);
  });
});

describe('one of each', () => {
  it('a Herald finds a way however colors overlap (CR 118.3)', () => {
    const g = game(["Behemoth's Herald", 'Urborg Panther', beast('Gold', '{R}{G}'), beast('Reds', '{R}'), beast('Whites', '{W}'), beast('Godsire', '{R}{G}{W}'), beast('Feral Shadow', '{B}'), beast('Breathstealer', '{B}'), beast('Spirit of the Night', '{B}')]);
    const herald = field(g, "Behemoth's Herald");
    mana(g);
    const [gold, white] = [field(g, 'Gold'), field(g, 'Whites')];
    // The Herald is green itself.
    expect(uses(g, herald).length).toBe(1);
    const red = field(g, 'Reds');
    const god = give(g, 'alice', 'Godsire', 'library');
    refused(() => use(g, 'alice', herald, /Godsire/, { costs: { sacrifice: [gold, gold, white] } }));
    const s = activate(g, herald, /Godsire/, { costs: { sacrifice: [red, gold, white] } }, finds(god));
    expect([zone(s, god), zones(s, red, gold, white, herald)]).toEqual(['battlefield', ['graveyard', 'graveyard', 'graveyard', 'battlefield']]);
    const panther = field(g, 'Urborg Panther');
    field(g, 'Feral Shadow');
    expect(uses(g, panther).filter((a) => a.ability === 1)).toEqual([]);
    const breath = field(g, 'Breathstealer');
    const night = give(g, 'alice', 'Spirit of the Night', 'library');
    const p = activate(g, panther, /Spirit of the Night/, {}, finds(night));
    expect(zones(p, night, panther, breath)).toEqual(['battlefield', 'graveyard', 'graveyard']);
  });

  it('Magus of the Order, Emrakul’s Evangel, Zombie Assassin, The Filigree Sylex', () => {
    const g = game(['Magus of the Order', "Emrakul's Evangel", 'Zombie Assassin', 'The Filigree Sylex', beast('Ape', '{G}'), beast('Titan', '{0}', 'Eldrazi')]);
    mana(g);
    const magus = field(g, 'Magus of the Order');
    expect(uses(g, magus)).toEqual([]);
    const ape = field(g, 'Ape');
    const big = give(g, 'alice', 'Ape', 'library');
    const m = activate(g, magus, /green creature card/, {}, finds(big));
    expect(zones(m, magus, ape, big)).toEqual(['graveyard', 'graveyard', 'battlefield']);
    const evangel = field(g, "Emrakul's Evangel");
    const [cat, titan] = [field(g, 'Cat'), field(g, 'Titan')];
    refused(() => use(g, 'alice', evangel, /Eldrazi Horror/, { x: 1, costs: { sacrifice: [titan] } }));
    const e = activate(g, evangel, /Eldrazi Horror/, { x: 2, costs: { sacrifice: [cat, ape] } });
    expect([tokens(e, 'alice', 'Eldrazi Horror Token').length, zones(e, evangel, cat, ape, titan)]).toEqual([3, ['graveyard', 'graveyard', 'graveyard', 'battlefield']]);
    expect(tokens(activate(g, evangel, /Eldrazi Horror/, { x: 0, costs: {} }), 'alice', 'Eldrazi Horror Token').length).toBe(1);
    const assassin = field(g, 'Zombie Assassin');
    const theirs = field(g, 'Giant', 'bob');
    give(g, 'alice', 'Cat', 'graveyard');
    expect(uses(g, assassin)).toEqual([]);
    give(g, 'alice', 'Cat', 'graveyard');
    const z = activate(g, assassin, /can't be regenerated/, aim(theirs));
    expect(zones(z, assassin, theirs)).toEqual(['exile', 'graveyard']);
    const sylex = field(g, 'The Filigree Sylex');
    g.objects[cat]!.counters.oil = 4;
    g.objects[sylex]!.counters.oil = 5;
    expect(uses(g, sylex).filter((a) => a.ability === 2)).toEqual([]);
    g.objects[ape]!.counters.oil = 2;
    const f = activate(g, sylex, /10 damage/, at('bob'));
    expect([life(f, 'bob'), zone(f, sylex), counters(f, cat, 'oil') + counters(f, ape, 'oil')]).toEqual([[10], 'graveyard', 0]);
  });
});

describe('X as it is announced (CR 107.3a)', () => {
  it('Painbringer, Taigam, Necropolis Fiend, Winter: cards of your graveyard', () => {
    const g = game(['Painbringer', "Taigam, Sidisi's Hand", 'Necropolis Fiend', 'Winter, Cursed Rider', free('Relic', 'Artifact', '')]);
    const theirs = field(g, 'Giant', 'bob');
    const yard = [give(g, 'alice', 'Cat', 'graveyard'), give(g, 'alice', 'Cat', 'graveyard'), give(g, 'alice', 'Relic', 'graveyard')];
    mana(g, 'alice', 0);
    const pain = activate(g, field(g, 'Painbringer'), /exiled this way/, { x: 2, costs: { exile: yard.slice(0, 2) }, ...aim(theirs) });
    expect([size(pain, theirs), zones(pain, ...yard)]).toEqual([[3, 3], ['exile', 'exile', 'graveyard']]);
    const taigam = field(g, "Taigam, Sidisi's Hand");
    g.players.alice!.pool.B = 1;
    refused(() => use(g, 'alice', taigam, /-X\/-X/, { x: 4, ...aim(theirs) }));
    expect(size(activate(g, taigam, /-X\/-X/, { x: 3, costs: { exile: yard }, ...aim(theirs) }), theirs)).toEqual([2, 2]);
    const fiend = field(g, 'Necropolis Fiend');
    refused(() => use(g, 'alice', fiend, /-X\/-X/, { x: 2, costs: { exile: yard.slice(0, 2) }, ...aim(theirs) }));
    expect(size(activate(g, fiend, /-X\/-X/, { x: 1, costs: { exile: [yard[0]!] }, ...aim(theirs) }), theirs)).toEqual([4, 4]);
    mana(g);
    const winter = field(g, 'Winter, Cursed Rider');
    refused(() => use(g, 'alice', winter, /nonartifact/, { x: 1, costs: { exile: [yard[0]!] } }));
    const w = activate(g, winter, /nonartifact/, { x: 1, costs: { exile: [yard[2]!] } });
    expect([size(w, theirs), size(w, winter), uses(w, winter).length]).toEqual([[4, 4], [3, 2], 0]);
  });

  it('Corpseweft, Ooze Flux, Simic Manipulator: one or more', () => {
    const g = game(['Corpseweft', 'Ooze Flux', 'Simic Manipulator']);
    mana(g);
    const weft = field(g, 'Corpseweft');
    expect(uses(g, weft)).toEqual([]);
    const yard = [give(g, 'alice', 'Cat', 'graveyard'), give(g, 'alice', 'Giant', 'graveyard')];
    refused(() => use(g, 'alice', weft, /Zombie Horror/, { x: 0, costs: {} }));
    const c = activate(g, weft, /Zombie Horror/, { x: 2, costs: { exile: yard } });
    const horror = tokens(c, 'alice', 'Zombie Horror Token')[0]!;
    expect([size(c, horror), c.objects[horror]!.tapped]).toEqual([[4, 4], true]);
    const flux = field(g, 'Ooze Flux');
    expect(uses(g, flux)).toEqual([]);
    const [cat, sim] = [field(g, 'Cat'), field(g, 'Simic Manipulator')];
    g.objects[cat]!.counters['+1/+1'] = 2;
    g.objects[sim]!.counters['+1/+1'] = 3;
    // (And the Manipulator evolves.)
    const f = activate(g, flux, /X\/X green Ooze/, { x: 3, costs: { removed: [{ object: cat, counter: '+1/+1', n: 2 }, { object: sim, counter: '+1/+1', n: 1 }] } });
    expect([size(f, tokens(f, 'alice', 'Ooze Token')[0]!), counters(f, cat), counters(f, sim)]).toEqual([[3, 3], 0, 3]);
    const giant = field(g, 'Giant', 'bob');
    refused(() => use(g, 'alice', sim, /Gain control/, { x: 2, costs: { counters: 2 }, ...aim(giant) }));
    g.objects[sim]!.counters['+1/+1'] = 5;
    const s = activate(g, sim, /Gain control/, { x: 5, costs: { counters: 5 }, ...aim(giant) });
    expect([owner(s, giant), counters(s, sim)]).toEqual([['alice'], 0]);
  });

  it('Champion of Stray Souls, Krumar Initiate, Fabrication Foundry', () => {
    const g = game(['Champion of Stray Souls', 'Krumar Initiate', 'Fabrication Foundry', card('Engine', 'Artifact', '{3}', ''), card('Cog', 'Artifact', '{1}', ''), card('Vault', 'Artifact', '{4}', '')]);
    const champion = field(g, 'Champion of Stray Souls');
    const [a, b] = [field(g, 'Cat'), field(g, 'Cat')];
    const dead = [give(g, 'alice', 'Giant', 'graveyard'), give(g, 'alice', 'Giant', 'graveyard')];
    mana(g);
    refused(() => use(g, 'alice', champion, /Return X/, { x: 1, costs: { sacrifice: [champion] }, targets: [[obj(dead[0]!)]] }));
    const s = activate(g, champion, /Return X/, { x: 2, costs: { sacrifice: [a, b] }, targets: [dead.map(obj)] });
    expect([zones(s, ...dead), zones(s, a, b)]).toEqual([['battlefield', 'battlefield'], ['graveyard', 'graveyard']]);
    const krumar = field(g, 'Krumar Initiate');
    const k = activate(g, krumar, /endures X/, { x: 3 }, yes);
    expect([size(k, krumar), life(k, 'alice')]).toEqual([[5, 5], [17]]);
    const foundry = field(g, 'Fabrication Foundry');
    const [engine, cog] = [field(g, 'Engine'), field(g, 'Cog')];
    const vault = give(g, 'alice', 'Vault', 'graveyard');
    const xs = uses(g, foundry).map((x) => (x as { x?: number }).x);
    expect(xs).toEqual([4]);
    refused(() => use(g, 'alice', foundry, /total mana value X/, { x: 4, costs: { exile: [engine] }, ...aim(vault) }));
    const f = activate(g, foundry, /total mana value X/, { x: 4, costs: { exile: [engine, cog] }, ...aim(vault) });
    expect(zones(f, vault, engine, cog, foundry)).toEqual(['battlefield', 'exile', 'exile', 'battlefield']);
  });

  it('Baba Lysaga: up to three, and what types they were', () => {
    const g = game(['Baba Lysaga, Night Witch', free('Golem', 'Artifact Creature — Golem', '', { power: '1', toughness: '1' }), free('Dryad Arbor', 'Land Creature — Forest Dryad', '', { power: '1', toughness: '1' })]);
    const baba = field(g, 'Baba Lysaga, Night Witch');
    const [golem, arbor, cat] = [field(g, 'Golem'), field(g, 'Dryad Arbor'), field(g, 'Cat')];
    const two = drew(g, () => activate(structuredClone(g), baba, /up to three/, { costs: { sacrifice: [golem, arbor] } }));
    expect(two).toBe(3);
    const s = activate(g, baba, /up to three/, { costs: { sacrifice: [golem, cat] } });
    expect([life(s, 'alice', 'bob'), zones(s, golem, cat, arbor)]).toEqual([[20, 20], ['graveyard', 'graveyard', 'battlefield']]);
    refused(() => use(g, 'alice', baba, /up to three/, { costs: { sacrifice: [golem, arbor, cat, baba] } }));
  });
});

describe('one or the other', () => {
  it('Bullseye, Ion Storm, Tidal Control', () => {
    const g = game(['Bullseye, Death Dealer', 'Ion Storm', 'Tidal Control', free('Relic', 'Artifact', ''), beast('Ape', '{G}')]);
    const bull = field(g, 'Bullseye, Death Dealer');
    mana(g);
    g.zones.hand.alice = [];
    const forest = give(g, 'alice', 'Forest', 'hand');
    expect(uses(g, bull)).toEqual([]);
    const relic = field(g, 'Relic');
    const cat = give(g, 'alice', 'Cat', 'hand');
    expect(uses(g, bull).map((a) => a.ability)).toEqual([0, 1]);
    const go = (ability: number, costs: object) => settle(act(g, { type: 'activate', player: 'alice', object: bull, ability, costs, autoTap: true, targets: [[player('bob')]] } as never));
    expect(zones(go(0, { sacrifice: [relic] }), relic, cat)).toEqual(['graveyard', 'hand']);
    refused(() => go(1, { discard: [forest] }));
    expect([zones(go(1, { discard: [cat] }), relic, cat), life(go(1, { discard: [cat] }), 'bob')]).toEqual([['battlefield', 'graveyard'], [18]]);
    const storm = field(g, 'Ion Storm');
    expect(uses(g, storm)).toEqual([]);
    g.objects[relic]!.counters.charge = 1;
    expect(uses(g, storm).map((a) => a.ability)).toEqual([1]);
    expect(life(activate(g, storm, /2 damage/, at('bob')), 'bob')).toEqual([18]);
    // Any player may use Tidal Control, for 2 life or {2}.
    const tidal = field(g, 'Tidal Control');
    const ape = give(g, 'alice', 'Ape', 'hand');
    let s = act(g, { type: 'cast', player: 'alice', object: ape } as never);
    s = act(s, { type: 'pass', player: 'alice' });
    expect(uses(s, tidal, 'bob').map((a) => a.ability)).toEqual([0]);
    s = settle(use(s, 'bob', tidal, /red or green spell/, aim(ape)));
    expect([zone(s, ape), life(s, 'bob')]).toEqual(['graveyard', [18]]);
  });

  it('Phyrexian Splicer: an ability taken from one, given to another', () => {
    const g = game(['Phyrexian Splicer', free('Angel', 'Creature — Angel', 'Flying, trample', { power: '1', toughness: '1' })]);
    const splicer = field(g, 'Phyrexian Splicer');
    const [angel, cat] = [field(g, 'Angel', 'bob'), field(g, 'Cat')];
    mana(g);
    expect(uses(g, splicer).map((a) => a.ability)).toEqual([0, 2]);
    const go = (ability: number, ...ids: string[]) => settle(act(g, { type: 'activate', player: 'alice', object: splicer, ability, autoTap: true, ...aim(...ids) } as never));
    refused(() => go(0, angel, angel));
    const s = go(0, angel, cat);
    expect([has(s, angel, 'flying'), has(s, angel, 'trample'), has(s, cat, 'flying'), has(until(s, 'bob', 'main1'), cat, 'flying')]).toEqual([false, true, true, false]);
  });

  it('the Mana Batteries: one, and one more for each', () => {
    const g = game(['Blue Mana Battery']);
    const battery = field(g, 'Blue Mana Battery');
    g.objects[battery]!.counters.charge = 3;
    const two = tap(g, 'alice', battery, { costs: { counters: 2 } });
    expect([two.players.alice!.pool.U, counters(two, battery, 'charge')]).toEqual([3, 1]);
    const none = tap(g, 'alice', battery, { costs: { counters: 0 } });
    expect([none.players.alice!.pool.U, pool(none)]).toEqual([1, 1]);
  });
});

describe('life', () => {
  it('Murderous Betrayal, Lurking Evil: half of it, rounded up; Tornado: for each counter', () => {
    const g = game(['Murderous Betrayal', 'Lurking Evil', 'Tornado']);
    const [theirs, evil] = [field(g, 'Giant', 'bob'), field(g, 'Lurking Evil')];
    mana(g);
    g.players.alice!.life = 15;
    const s = activate(g, field(g, 'Murderous Betrayal'), /nonblack creature/, aim(theirs));
    expect([life(s, 'alice'), zone(s, theirs)]).toEqual([[7], 'graveyard']);
    const e = activate(s, evil, /Phyrexian Horror/);
    expect([life(e, 'alice'), size(e, evil), has(e, evil, 'flying')]).toEqual([[3], [4, 4], true]);
    const tornado = field(g, 'Tornado');
    const t = activate(g, tornado, /velocity/, aim(theirs));
    expect([life(t, 'alice'), counters(t, tornado, 'velocity'), uses(t, tornado).length]).toEqual([[15], 1, 0]);
    g.objects[tornado]!.counters.velocity = 2;
    expect(life(activate(g, tornado, /velocity/, aim(theirs)), 'alice')).toEqual([9]);
    g.objects[tornado]!.counters.velocity = 6;
    expect(uses(g, tornado)).toEqual([]);
  });
});

describe('what is given up, from anywhere', () => {
  it('Nivmagus Elemental: a spell of yours', () => {
    const g = game(['Nivmagus Elemental', free('Ember', 'Instant', 'Ember deals 3 damage to any target.')]);
    const nivmagus = field(g, 'Nivmagus Elemental');
    expect(uses(g, nivmagus)).toEqual([]);
    const ember = give(g, 'alice', 'Ember', 'hand');
    let s = act(g, { type: 'cast', player: 'alice', object: ember, targets: [[player('bob')]] } as never);
    s = activate(s, nivmagus, /instant or sorcery spell/);
    expect([zone(s, ember), life(s, 'bob'), counters(s, nivmagus), s.stack.length]).toEqual(['exile', [20], 2, 0]);
  });

  it('Araumi: as many cards as opponents, and encore for the card’s mana cost', () => {
    const g = game(['Araumi of the Dead Tide', beast('Ape', '{G}')], { players: 3 });
    const araumi = field(g, 'Araumi of the Dead Tide');
    const ape = give(g, 'alice', 'Ape', 'graveyard');
    expect(uses(g, araumi)).toEqual([]);
    const [one, two] = [give(g, 'alice', 'Cat', 'graveyard'), give(g, 'alice', 'Cat', 'graveyard')];
    let s = activate(g, araumi, /encore/, { costs: { exile: [one, two] }, ...aim(ape) });
    expect(zones(s, one, two, ape)).toEqual(['exile', 'exile', 'graveyard']);
    expect(uses(s, ape)).toEqual([]);
    s.players.alice!.pool.G = 1;
    s = settle(act(s, uses(s, ape)[0]!));
    expect([zone(s, ape), tokens(s, 'alice', 'Ape').length]).toEqual(['exile', 2]);
  });

  it('Thelon, Key to the Side-Door, Say Its Name, Rift Elemental, Tomb of Urami', () => {
    let g = game(['Thelon of Havenwood', beast('Shroom', '{G}', 'Fungus')]);
    mana(g);
    const thelon = field(g, 'Thelon of Havenwood');
    const shroom = field(g, 'Shroom');
    expect(uses(g, thelon)).toEqual([]);
    const theirs = give(g, 'bob', 'Shroom', 'graveyard');
    let s = activate(g, thelon, /spore counter/);
    expect([zone(s, theirs), size(s, shroom)]).toEqual(['exile', [3, 3]]);

    g = game(['Key to the Side-Door', card('Hero', 'Legendary Creature — Human', '{1}', '', { power: '1', toughness: '1' }), card('Rival', 'Legendary Creature — Human', '{1}', '', { power: '1', toughness: '1' })]);
    mana(g);
    const key = field(g, 'Key to the Side-Door');
    field(g, 'Hero');
    field(g, 'Rival', 'bob');
    const rival = give(g, 'alice', 'Rival', 'hand');
    const side = () => uses(g, key).filter((a) => a.ability === 1);
    expect(side()).toEqual([]);
    const hero = give(g, 'alice', 'Hero', 'hand');
    expect(side().length).toBe(1);
    refused(() => use(g, 'alice', key, /same name/, { costs: { discard: [rival] } }));
    expect(zone(activate(g, key, /same name/), hero)).toBe('graveyard');

    g = game(['Say Its Name', beast('Altanak, the Thrice-Called', '{G}')]);
    const three = [1, 2, 3].map(() => give(g, 'alice', 'Say Its Name', 'graveyard'));
    const altanak = give(g, 'alice', 'Altanak, the Thrice-Called', 'hand');
    s = activate(g, three[1]!, /Altanak/, {}, finds(altanak));
    expect([zone(s, altanak), zones(s, ...three)]).toEqual(['battlefield', ['exile', 'exile', 'exile']]);

    g = game(['Rift Elemental', beast('Traveler', '{G}')]);
    mana(g);
    const rift = field(g, 'Rift Elemental');
    const traveler = give(g, 'alice', 'Traveler', 'exile');
    g.objects[traveler]!.counters.time = 2;
    expect(uses(g, rift)).toEqual([]);
    (g.objects[traveler] as { suspended?: true }).suspended = true;
    s = activate(g, rift, /time counter/);
    expect([counters(s, traveler, 'time'), size(s, rift)]).toEqual([1, [3, 1]]);

    g = game(['Tomb of Urami']);
    mana(g);
    const [tomb, a, theirsLand] = [field(g, 'Tomb of Urami'), field(g, 'Forest'), field(g, 'Forest', 'bob')];
    s = activate(g, tomb, /Urami/);
    expect([zones(s, tomb, a, theirsLand), tokens(s, 'alice', 'Urami').length]).toEqual([['graveyard', 'graveyard', 'battlefield'], 1]);
  });

  it('the top card of your graveyard: Alms, Nature’s Kiss, Necratog, Zombie Scavengers', () => {
    const g = game(['Alms', "Nature's Kiss", 'Necratog', 'Zombie Scavengers']);
    mana(g);
    const [atog, scavengers] = [field(g, 'Necratog'), field(g, 'Zombie Scavengers')];
    const yard = [give(g, 'alice', 'Cat', 'graveyard'), give(g, 'alice', 'Giant', 'graveyard'), give(g, 'alice', 'Forest', 'graveyard')];
    refused(() => use(g, 'alice', atog, /top creature card/, { costs: { exile: [yard[0]!] } }));
    let s = activate(g, atog, /top creature card/);
    expect([zones(s, ...yard), size(s, atog)]).toEqual([['graveyard', 'exile', 'graveyard'], [3, 4]]);
    s = activate(s, scavengers, /Regenerate/);
    expect([zone(dies(s, scavengers), scavengers), zone(s, yard[0]!)]).toEqual(['battlefield', 'exile']);
    expect(uses(s, atog)).toEqual([]);
    const kiss = wear(g, "Nature's Kiss", atog);
    s = activate(g, kiss, /top card/);
    expect([zones(s, ...yard), size(s, atog)]).toEqual([['graveyard', 'graveyard', 'exile'], [2, 3]]);
  });

  it('what is enchanted: Betrothed of Fire, Bloodfire Infusion; Earthlore, Tourach’s Gate', () => {
    const g = game(['Betrothed of Fire', 'Bloodfire Infusion', 'Earthlore', "Tourach's Gate"]);
    mana(g);
    const [cat, giant, theirs] = [field(g, 'Cat'), field(g, 'Giant'), field(g, 'Giant', 'bob')];
    const fire = wear(g, 'Betrothed of Fire', giant);
    let s = activate(g, fire, /Creatures you control get/);
    expect([zones(s, giant, fire), size(s, cat)]).toEqual([['graveyard', 'graveyard'], [3, 1]]);
    const bad = wear(g, 'Betrothed of Fire', theirs);
    expect(uses(g, bad).map((a) => a.ability)).toEqual([0]);
    const infusion = wear(g, 'Bloodfire Infusion', giant);
    s = activate(g, infusion, /sacrificed creature's power/);
    expect(zones(s, giant, cat, theirs)).toEqual(['graveyard', 'graveyard', 'graveyard']);
    const forest = field(g, 'Forest');
    const gate = wear(g, "Tourach's Gate", forest);
    s = activate(g, gate, /Attacking creatures/);
    expect([s.objects[forest]!.tapped, uses(s, gate).filter((a) => a.ability === 1)]).toEqual([true, []]);
  });
});

describe('others, by what they cost', () => {
  it('back from the graveyard: Scrapheap Scrounger, Rot Farm Skeleton, Gallia, Despoiler of Souls', () => {
    const g = game(['Scrapheap Scrounger', 'Rot Farm Skeleton', 'Gallia, Tragic Host', 'Despoiler of Souls']);
    mana(g);
    const scrounger = give(g, 'alice', 'Scrapheap Scrounger', 'graveyard');
    expect(uses(g, scrounger)).toEqual([]);
    const cat = give(g, 'alice', 'Cat', 'graveyard');
    let s = activate(g, scrounger, /another creature card/);
    expect(zones(s, scrounger, cat)).toEqual(['battlefield', 'exile']);
    const skeleton = give(g, 'alice', 'Rot Farm Skeleton', 'graveyard');
    const top = g.zones.library.alice!.slice(0, 4);
    s = activate(g, skeleton, /Mill four/);
    expect([zone(s, skeleton), zones(s, ...top)]).toEqual(['battlefield', ['graveyard', 'graveyard', 'graveyard', 'graveyard']]);
    const gallia = give(g, 'alice', 'Gallia, Tragic Host', 'graveyard');
    s = activate(g, gallia, /another creature card/);
    expect([zone(s, gallia), s.objects[gallia]!.tapped, size(s, gallia)]).toEqual(['battlefield', true, [3, 2]]);
    const despoiler = give(g, 'alice', 'Despoiler of Souls', 'graveyard');
    refused(() => use(g, 'alice', despoiler, /two other/, { costs: { exile: [despoiler, cat] } }));
    s = activate(g, despoiler, /two other/, { costs: { exile: [cat, gallia] } });
    expect(zones(s, despoiler, cat, gallia)).toEqual(['battlefield', 'exile', 'exile']);
  });

  it('Picard, The Archimandrite, Malevolent Noble', () => {
    // (Picard's, with Elves: Officers are a creature type newer than the rules, which only the whole pool brings.)
    const words = 'Tap seven untapped Elves you control: Search your library for a Spacecraft card, put it onto the battlefield with seven charge counters on it, then shuffle.';
    const g = game([free('Captain', 'Creature — Human', words, { power: '2', toughness: '3' }), 'The Archimandrite', 'Malevolent Noble', free('Shuttle', 'Artifact — Spacecraft', ''), beast('Ensign', '{R}', 'Elf'), beast('Sage', '{U}', 'Advisor'), beast('Smith', '{R}', 'Artificer'), beast('Friar', '{W}', 'Monk')]);
    const picard = field(g, 'Captain');
    mana(g);
    for (let i = 0; i < 6; i++) field(g, 'Ensign');
    expect(uses(g, picard)).toEqual([]);
    field(g, 'Ensign');
    const shuttle = give(g, 'alice', 'Shuttle', 'library');
    let s = activate(g, picard, /Spacecraft/, {}, finds(shuttle));
    expect([zone(s, shuttle), counters(s, shuttle, 'charge')]).toEqual(['battlefield', 7]);
    const [arch, sage, smith] = [field(g, 'The Archimandrite'), field(g, 'Sage'), field(g, 'Smith')];
    // (It is an Advisor, but the one tapped isn't "another".)
    const friar = field(g, 'Friar');
    const n = hand(g);
    s = activate(g, arch, /Draw a card/, { costs: { crew: [sage, smith, friar] } });
    expect([hand(s) - n, s.objects[friar]!.tapped]).toEqual([1, true]);
    const noble = field(g, 'Malevolent Noble');
    refused(() => use(g, 'alice', noble, /artifact or another creature/, { costs: { sacrifice: [noble] } }));
    s = activate(g, noble, /artifact or another creature/, { costs: { sacrifice: [sage] } });
    expect([counters(s, noble), zone(s, sage)]).toEqual([1, 'graveyard']);
  });
});
void [no, onTop, to];

describe('additional costs of spells', () => {
  it('X of them, announced as it is cast: Aether Tide, Scorched Earth, Chill Haunting, Haunting Misery, Infernal Harvest', () => {
    const g = game(['Aether Tide', 'Scorched Earth', 'Chill Haunting', 'Haunting Misery', 'Infernal Harvest', card('Swamp', 'Basic Land — Swamp', '', '({T}: Add {B}.)')]);
    mana(g);
    const theirs = [field(g, 'Giant', 'bob'), field(g, 'Cat', 'bob')];
    const [cat, land, land2] = [give(g, 'alice', 'Cat', 'hand'), give(g, 'alice', 'Forest', 'hand'), give(g, 'alice', 'Forest', 'hand')];
    refused(() => say(g, 'Aether Tide', { x: 1, costs: { discard: [land] }, ...aim(theirs[0]!) }));
    let s = say(g, 'Aether Tide', { x: 1, costs: { discard: [cat] }, ...aim(theirs[0]!) }).g;
    expect([zones(s, ...theirs), zone(s, cat)]).toEqual([['hand', 'battlefield'], 'graveyard']);
    const lands = [field(g, 'Forest', 'bob'), field(g, 'Forest', 'bob')];
    s = say(g, 'Scorched Earth', { x: 2, costs: { discard: [land, land2] }, targets: [lands.map(obj)] }).g;
    expect(zones(s, ...lands, land, land2)).toEqual(['graveyard', 'graveyard', 'graveyard', 'graveyard']);
    const yard = [give(g, 'alice', 'Cat', 'graveyard'), give(g, 'alice', 'Giant', 'graveyard')];
    s = say(g, 'Chill Haunting', { x: 2, costs: { exile: yard }, ...aim(theirs[0]!) }).g;
    expect([size(s, theirs[0]!), zones(s, ...yard)]).toEqual([[3, 3], ['exile', 'exile']]);
    expect(life(say(g, 'Haunting Misery', { x: 2, costs: { exile: yard }, ...at('bob') }).g, 'bob')).toEqual([18]);
    const swamps = [field(g, 'Swamp'), field(g, 'Swamp'), field(g, 'Swamp')];
    s = say(g, 'Infernal Harvest', { x: 3, costs: { returned: swamps }, targets: [theirs.map(obj)], divide: [2, 1] }).g;
    expect([zones(s, ...swamps), s.objects[theirs[0]!]!.damage, zone(s, theirs[1]!)]).toEqual([['hand', 'hand', 'hand'], 2, 'graveyard']);
  });

  it('Burn at the Stake, Devouring Rage, Tormented Thoughts, Nahiri’s Sacrifice, Kaervek’s Spite, Ultimate Nullification', () => {
    const g = game(['Burn at the Stake', 'Devouring Rage', 'Tormented Thoughts', "Nahiri's Sacrifice", "Kaervek's Spite", 'Ultimate Nullification', beast('Ghost', '{W}', 'Spirit'), card('Hero', 'Legendary Creature — Human', '{1}', '', { power: '1', toughness: '1' })]);
    mana(g);
    const [cat, giant, one, two] = [field(g, 'Cat'), field(g, 'Giant'), field(g, 'Ghost'), field(g, 'Ghost')];
    const theirs = field(g, 'Giant', 'bob');
    let s = say(g, 'Burn at the Stake', { costs: { crew: [cat, one, two] }, ...at('bob') }).g;
    expect([life(s, 'bob'), s.objects[cat]!.tapped, s.objects[giant]!.tapped]).toEqual([[11], true, false]);
    expect(life(say(g, 'Burn at the Stake', { costs: {}, ...at('bob') }).g, 'bob')).toEqual([20]);
    s = say(g, 'Devouring Rage', { costs: { sacrifice: [one, two] }, ...aim(cat) }).g;
    expect([size(s, cat), zones(s, one, two)]).toEqual([[10, 1], ['graveyard', 'graveyard']]);
    expect(size(say(g, 'Devouring Rage', { costs: {}, ...aim(cat) }).g, cat)).toEqual([4, 1]);
    const n = hand(g, 'bob');
    s = say(g, 'Tormented Thoughts', { costs: { sacrifice: [giant] }, ...at('bob') }, { discard: ((p: { count: number }, x: GameState) => ({ kind: 'discard', objects: x.zones.hand.bob!.slice(0, p.count) })) as never }).g;
    expect(n - hand(s, 'bob')).toBe(Math.min(5, n));
    refused(() => say(g, "Nahiri's Sacrifice", { x: 2, costs: { sacrifice: [cat] }, targets: [[obj(theirs)]] }));
    s = say(g, "Nahiri's Sacrifice", { x: 5, costs: { sacrifice: [giant] }, targets: [[obj(theirs)]], divide: [5] }).g;
    expect(zones(s, giant, theirs)).toEqual(['graveyard', 'graveyard']);
    s = say(g, "Kaervek's Spite", at('bob')).g;
    expect([life(s, 'bob'), hand(s), zones(s, cat, giant, one, two, theirs)]).toEqual([[15], 0, ['graveyard', 'graveyard', 'graveyard', 'graveyard', 'battlefield']]);
    const dead = give(g, 'bob', 'Cat', 'graveyard');
    refused(() => say(g, 'Ultimate Nullification'));
    const hero = field(g, 'Hero');
    const said = say(g, 'Ultimate Nullification', { costs: { sacrifice: [hero] } });
    expect([zones(said.g, hero, cat, theirs, dead), said.g.zones.library.alice!.at(-1)]).toEqual([['exile', 'exile', 'exile', 'exile'], said.id]);
  });

  it('Nethergoyf: escapes for cards of four types, as many as that takes', () => {
    const g = game(['Nethergoyf', free('Rune', 'Enchantment', ''), free('Relic', 'Artifact', ''), free('Golem', 'Artifact Creature — Golem', '', { power: '1', toughness: '1' })]);
    mana(g);
    const goyf = give(g, 'alice', 'Nethergoyf', 'graveyard');
    const yard = ['Cat', 'Forest', 'Rune', 'Cat'].map((n) => give(g, 'alice', n, 'graveyard'));
    const ways = () => legalActions(g, 'alice').filter((a) => a.type === 'cast' && a.object === goyf);
    expect(ways()).toEqual([]);
    const relic = give(g, 'alice', 'Relic', 'graveyard');
    expect(ways().length).toBe(1);
    const cast = (...exile: string[]) => settle(act(g, { type: 'cast', player: 'alice', object: goyf, alt: 'escape', autoTap: true, costs: { exile } } as never));
    refused(() => cast(...yard));
    const s = cast(yard[0]!, yard[1]!, yard[2]!, relic, yard[3]!);
    expect([zone(s, goyf), zones(s, ...yard, relic)]).toEqual(['battlefield', ['exile', 'exile', 'exile', 'exile', 'exile']]);
    // (With nothing said of what to exile, no more than it takes.)
    const auto = settle(act(g, ways()[0]!));
    expect([...yard, relic].filter((x) => zone(auto, x) === 'exile').length).toBe(4);
  });
});
