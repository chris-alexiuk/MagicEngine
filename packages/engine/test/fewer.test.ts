import { describe, expect, it } from 'vitest';
import { chars, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle } from './cedh.js';
import { no, onTop, tokens, use, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at, attack, card, chapter, counters, dies, drew, energy, firsts, game, has, left, named, obj, objects, option, owner, refused, say, spellOn, zones, type P } from './saying.js';
import { calm, field, hand, life, mana, pay, pick, player, size, to, until, walker, wear } from './scenes.js';

/** The list by how much cards are played, once more from the top (grammar/fewer.ts). */
const free = (name: string, type: string, text: string, more: object = {}) => card(name, type, '{0}', text, more);
const picks = (f: (p: P) => string[]) => objects(f);
const first = picks((p) => p.candidates.slice(0, Math.max(1, p.min)));
const both = (...ids: string[]) => ({ targets: ids.map((id) => [obj(id)]) });
const list = (...ids: string[]) => ({ targets: [ids.map(obj)] });
const subtypes = (g: GameState, id: string) => chars(g, g.objects[id]!).subtypes;
const types = (g: GameState, id: string) => chars(g, g.objects[id]!).types;
const attackers = (g: GameState) => Object.keys(g.combat?.attackers ?? {}).length;
const crew = (g: GameState, ship: string, ...crew: string[]) => settle(act(g, { type: 'activate', player: 'alice', object: ship, ability: 0, costs: { crew } } as unknown as Action));
const upkeep = (g: GameState, replies: Kinds = {}, who = 'alice') => until(until(g, who === 'alice' ? 'bob' : 'alice', 'main1'), who, 'main1', replies);
const combat = (g: GameState, replies: Kinds = {}) => settle(g, { ...calm, ...replies }, (x) => x.pending?.kind === 'declare_attackers' || x.step === 'main2');

/** An ability of a card in hand. */
const cycle = (g: GameState, id: string, more: object = {}, replies: Kinds = {}) => settle(act(g, { ...legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === id)!, ...more } as Action), replies);
const armies = (g: GameState, who: string) => g.zones.battlefield.filter((x) => g.objects[x]!.controller === who && subtypes(g, x).includes('Army'));

describe('attacks and what may make them', () => {
  it('Frenzied Saddlebrute: any creature may attack your opponents as though it had haste, not you (CR 508.1a)', () => {
    const g = game(['Frenzied Saddlebrute'], { players: 3 });
    const bear = field(g, 'Bear');
    g.objects[bear]!.sick = true;
    expect(combat(g).step).toBe('main2');
    field(g, 'Frenzied Saddlebrute', 'bob');
    // Bob's: only Carol is his opponent among those Alice may attack.
    const c = combat(g);
    const go = (who: string) => act(c, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: bear, target: player(who) }] } } as Action);
    refused(() => go('bob'));
    expect(attackers(go('carol'))).toBe(1);
  });

  it('Instill Energy: as though it had haste, but no {T} abilities', () => {
    const g = game(['Instill Energy']);
    const elf = field(g, 'Elf');
    g.objects[elf]!.sick = true;
    const aura = wear(g, 'Instill Energy', elf);
    expect(legalActions(g, 'alice').some((a) => a.type === 'activate_mana' && a.object === elf)).toBe(false);
    const hit = attack(g, [[elf, player('bob')]]);
    expect(life(hit, 'bob')).toEqual([19]);
    expect(activate(hit, aura, /Untap/).objects[elf]!.tapped).toBe(false);
  });

  it('Last Night Together, Bumi: only those can attack in the added combat phase', () => {
    let g = game(['Last Night Together', 'Bumi, Unleashed']);
    const [a, b, c] = [field(g, 'Bear'), field(g, 'Cat'), field(g, 'Ogre')];
    mana(g);
    const s = say(g, 'Last Night Together', list(a, b));
    const next = combat(s.g);
    expect(next.pending).toMatchObject({ kind: 'declare_attackers', attackers: [a, b] });
    // The combat phase of the turn itself is open to all.
    const none = act(next, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [] } } as Action);
    expect(combat(none).pending).toMatchObject({ kind: 'declare_attackers', attackers: [a, b, c] });

    g = game(['Bumi, Unleashed', card('Grove', 'Land Creature — Forest Dryad', '', '', { power: '1', toughness: '1' })]);
    const bumi = field(g, 'Bumi, Unleashed');
    const grove = field(g, 'Grove');
    const after = act(combat(g), { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: bumi, target: player('bob') }] } } as Action);
    expect(settle(after, calm, (x) => x.pending?.kind === 'declare_attackers').pending).toMatchObject({ attackers: [grove] });
  });

  it('Savor the Moment: the untap step of that turn is skipped (CR 500.7)', () => {
    const g = game(['Savor the Moment']);
    const rock = field(g, 'Rock');
    g.objects[rock]!.tapped = true;
    mana(g);
    const extra = until(say(g, 'Savor the Moment').g, 'alice', 'upkeep');
    expect([extra.turn - g.turn, extra.objects[rock]!.tapped]).toEqual([1, true]);
    expect(until(until(extra, 'bob', 'main1'), 'alice', 'upkeep').objects[rock]!.tapped).toBe(false);
  });

  it('Zilortha: lethal damage goes by power (CR 704.5g)', () => {
    const wall = card('Rampart', 'Creature — Wall', '{1}', '', { power: '1', toughness: '6' });
    const brute = card('Brute', 'Creature — Ogre', '{1}', '', { power: '6', toughness: '1' });
    const g = game(['Zilortha, Strength Incarnate', wall, brute]);
    const [w, b] = [field(g, 'Rampart'), field(g, 'Brute')];
    const burn = (s: GameState, id: string) => zone(say(s, 'Pain', aim(id)).g, id);
    expect([burn(g, w), burn(g, b)]).toEqual(['battlefield', 'graveyard']);
    field(g, 'Zilortha, Strength Incarnate');
    expect([burn(g, w), burn(g, b)]).toEqual(['graveyard', 'battlefield']);
    // One damage to nothing at all isn't lethal: a creature with no power stays until it's dealt some.
    const zero = card('Egg', 'Creature — Bird Egg', '{1}', '', { power: '0', toughness: '4' });
    const h = game(['Zilortha, Strength Incarnate', zero]);
    const egg = field(h, 'Egg');
    field(h, 'Zilortha, Strength Incarnate');
    expect([zone(say(h, 'Free Draw').g, egg), burn(h, egg)]).toEqual(['battlefield', 'graveyard']);
  });

  it('Ratonhnhaké꞉ton, Palladia-Mors: until it has dealt damage', () => {
    const g = game(['Ratonhnhaké꞉ton', 'Palladia-Mors, the Ruiner']);
    const [him, dragon] = [field(g, 'Ratonhnhaké꞉ton'), field(g, 'Palladia-Mors, the Ruiner')];
    expect([has(g, him, 'hexproof'), has(g, dragon, 'hexproof')]).toEqual([true, true]);
    const r = attack(g, [[him, player('bob')]]);
    expect([has(r, him, 'hexproof'), has(r, dragon, 'hexproof'), tokens(r, 'alice', 'Assassin').length]).toEqual([false, true, 1]);
    // For the rest of the game, not of the turn.
    expect(has(until(r, 'bob', 'main1'), him, 'hexproof')).toBe(false);
  });

  it('Senu: from exile, attacking, when a legendary creature isn’t blocked', () => {
    const g = game(['Senu, Keen-Eyed Protector']);
    const senu = give(g, 'alice', 'Senu, Keen-Eyed Protector', 'exile');
    const [legend, bear, foe] = [field(g, 'Legend'), field(g, 'Bear'), field(g, 'Cat', 'bob')];
    expect(zone(attack(g, [[bear, player('bob')]]), senu)).toBe('exile');
    expect(zone(attack(g, [[legend, player('bob')]], [[foe, legend]]), senu)).toBe('exile');
    const r = attack(g, [[legend, player('bob')]]);
    expect([zone(r, senu), life(r, 'bob')[0], zone(r, legend)]).toEqual(['battlefield', 20 - 2 - 2, 'battlefield']);
  });

  it('Conqueror’s Galleon, Tom, Bert, and William; The Flood of Mars', () => {
    let g = game(['Conqueror’s Galleon // Conqueror’s Foothold'.replace(/’/g, "'"), 'Tom, Bert, and William', 'The Flood of Mars']);
    const ship = field(g, "Conqueror's Galleon // Conqueror's Foothold");
    const pilot = field(g, 'Giant');
    const land = attack(crew(g, ship, pilot), [[ship, player('bob')]]);
    expect([types(land, ship), life(land, 'bob')]).toEqual([['Land'], [18]]);

    const trolls = field(g, 'Tom, Bert, and William');
    const back = dies(g, trolls);
    expect([zone(back, trolls), types(back, trolls)]).toEqual(['battlefield', ['Artifact']]);
    expect(zone(say(back, 'Smash', aim(trolls)).g, trolls)).toBe('graveyard');

    const flood = field(g, 'The Flood of Mars');
    const [ogre, forest] = [field(g, 'Ogre', 'bob'), field(g, 'Forest', 'bob')];
    const copy = attack(g, [[flood, player('bob')]], [], to(obj(ogre)));
    expect([counters(copy, ogre, 'flood'), subtypes(copy, ogre)]).toEqual([1, ['Alien', 'Zombie', 'Horror']]);
    const isle = attack(g, [[flood, player('bob')]], [], to(obj(forest)));
    expect([counters(isle, forest, 'flood'), subtypes(isle, forest)]).toEqual([1, ['Forest', 'Island']]);
  });
});

describe('counters', () => {
  it('Animation Module, Clockspinning, Aven Courier: of a kind that is there (CR 122.1)', () => {
    const g = game(['Animation Module', 'Clockspinning', 'Aven Courier']);
    const [module, rock, bird, cat] = [field(g, 'Animation Module'), field(g, 'Rock'), field(g, 'Aven Courier'), field(g, 'Cat')];
    g.objects[rock]!.counters.charge = 2;
    g.players.bob!.poison = 3;
    mana(g);
    expect(counters(activate(g, module, /Choose a counter/, aim(rock)), rock, 'charge')).toBe(3);
    expect(activate(g, module, /Choose a counter/, at('bob')).players.bob!.poison).toBe(4);
    expect(counters(say(g, 'Clockspinning', aim(rock), pick(/Remove/)).g, rock, 'charge')).toBe(1);
    expect(counters(say(g, 'Clockspinning', aim(rock), pick(/another/)).g, rock, 'charge')).toBe(3);
    const flew = attack(g, [[bird, player('bob')]], [], { ...to(obj(cat)), ...first });
    expect(counters(flew, cat, 'charge')).toBe(1);
    // It has one of that kind already.
    g.objects[cat]!.counters.charge = 1;
    const same = attack(g, [[bird, player('bob')]], [], { ...to(obj(cat)), ...picks(() => [rock]) });
    expect(counters(same, cat, 'charge')).toBe(1);
  });

  it('Black Panther, Scrounging Bandar, Garnet: moved, or taken away', () => {
    const g = game(['Black Panther, Wakandan King', 'Scrounging Bandar', 'Garnet, Princess of Alexandria', card('Tale', 'Enchantment — Saga', '{1}', '')]);
    const [panther, forest, cat] = [field(g, 'Black Panther, Wakandan King'), field(g, 'Forest'), field(g, 'Cat')];
    g.objects[forest]!.counters['+1/+1'] = 3;
    mana(g);
    const n = hand(g);
    const r = activate(g, panther, /Move all/, both(forest, cat));
    expect([counters(r, forest), counters(r, cat), life(r, 'alice')[0], hand(r) - n]).toEqual([0, 3, 23, 1]);
    g.objects[forest]!.counters = {};
    const none = activate(g, panther, /Move all/, both(forest, cat));
    expect([life(none, 'alice')[0], hand(none) - n]).toEqual([20, 0]);

    const bandar = field(g, 'Scrounging Bandar');
    g.objects[bandar]!.counters['+1/+1'] = 2;
    let asked = 0;
    const moved = upkeep(g, { ...yes, ...to(obj(cat)), ...option((p) => (asked++ ? 'done' : p.options[0]!)) });
    expect([counters(moved, bandar), counters(moved, cat)]).toEqual([1, 1]);

    const [garnet, tale] = [field(g, 'Garnet, Princess of Alexandria'), field(g, 'Tale')];
    g.objects[tale]!.counters.lore = 2;
    const sang = attack(g, [[garnet, player('bob')]], [], { ...yes, ...picks(() => [tale]) });
    expect([counters(sang, tale, 'lore'), counters(sang, garnet)]).toEqual([1, 1]);
  });

  it('Call the Spirit Dragons: a counter for each color; on five Dragons, you win', () => {
    const wyrm = (color: string) => card(`${color} Wyrm`, 'Creature — Dragon', `{${color}}`, '');
    const g = game(['Call the Spirit Dragons', ...['W', 'U', 'B', 'R', 'G'].map(wyrm)]);
    field(g, 'Call the Spirit Dragons');
    const all = ['W', 'U', 'B', 'R'].map((c) => field(g, `${c} Wyrm`));
    const r = upkeep(g);
    expect([all.map((x) => counters(r, x)), r.winner ?? null]).toEqual([[1, 1, 1, 1], null]);
    field(g, 'G Wyrm');
    expect(settle(until(g, 'bob', 'main1'), calm, (x) => Boolean(x.winner)).winner).toBe('alice');
  });

  it('Localized Destruction, Dyadrine, Experiment Twelve, Celeborn', () => {
    const g = game(['Localized Destruction', 'Dyadrine, Synthesis Amalgam', 'Experiment Twelve', 'Celeborn the Wise', free('Peek', 'Sorcery', 'Scry 3.')]);
    const [ogre, cat] = [field(g, 'Ogre', 'bob'), field(g, 'Cat')];
    energy(g, 0);
    mana(g);
    const one = say(g, 'Localized Destruction', {}, { pay: { kind: 'pay', pay: true, x: 1 } as never });
    expect([...zones(one.g, ogre, cat), left(one.g)]).toEqual(['graveyard', 'battlefield', 0]);

    const amalgam = field(g, 'Dyadrine, Synthesis Amalgam');
    const go = (s: GameState) => attack(s, [[cat, player('bob')]], [], { ...yes, ...first });
    g.objects[amalgam]!.counters['+1/+1'] = 2;
    // From each of two: one isn't enough.
    expect(tokens(go(g), 'alice', 'Robot').length).toBe(0);
    g.objects[cat]!.counters['+1/+1'] = 1;
    const made = go(g);
    expect([tokens(made, 'alice', 'Robot').length, counters(made, amalgam), counters(made, cat)]).toEqual([1, 1, 0]);

    const elf = field(g, 'Celeborn the Wise');
    expect(size(say(g, 'Peek', {}, { scry: (p) => ({ kind: 'scry', top: (p as unknown as { objects: string[] }).objects, bottom: [] }) as never }).g, elf)).toEqual([6, 6]);
  });

  it('Call of the Death-Dweller, Wicked Slumber: on either of them, or both on one', () => {
    const g = game(['Call of the Death-Dweller', 'Wicked Slumber']);
    const [a, b] = [give(g, 'alice', 'Cat', 'graveyard'), give(g, 'alice', 'Bear', 'graveyard')];
    mana(g);
    let n = 0;
    const r = say(g, 'Call of the Death-Dweller', list(a, b), picks(() => [n++ ? b : a])).g;
    expect([counters(r, a, 'deathtouch'), counters(r, b, 'menace'), counters(r, a, 'menace')]).toEqual([1, 1, 0]);
    const [x, y] = [field(g, 'Ogre', 'bob'), field(g, 'Giant', 'bob')];
    const slept = say(g, 'Wicked Slumber', list(x, y), picks(() => [y])).g;
    expect([x, y].map((z) => [slept.objects[z]!.tapped, counters(slept, z, 'stun')])).toEqual([[true, 0], [true, 2]]);
  });

  it('Jhoira’s Timebug, Pawpatch Recruit, Slumbering Trudge', () => {
    const g = game(["Jhoira's Timebug", 'Pawpatch Recruit', 'Slumbering Trudge', card('Late', 'Sorcery', '{9}', 'You gain 3 life.\nSuspend 4—{1}')]);
    const [bug, rock] = [field(g, "Jhoira's Timebug"), field(g, 'Rock')];
    const late = give(g, 'alice', 'Late', 'exile');
    Object.assign(g.objects[late]!, { suspended: true, counters: { time: 1 } });
    // Nothing happens to one without a time counter.
    expect(counters(activate(g, bug, /Choose target/, aim(rock), yes), rock, 'time')).toBe(0);
    expect(counters(activate(g, bug, /Choose target/, aim(late), { ...yes, ...pick(/another/) }), late, 'time')).toBe(2);
    expect(life(activate(g, bug, /Choose target/, aim(late), { ...yes, ...pick(/Remove/) }), 'alice')).toEqual([23]);

    const [rabbit, cat] = [field(g, 'Pawpatch Recruit'), field(g, 'Cat')];
    const ogre = field(g, 'Ogre');
    let offered: string[] = [];
    const theirs = until(g, 'bob', 'main1');
    mana(theirs, 'bob');
    const shocked = say(theirs, 'Red Card', aim(rabbit), { trigger_targets: (p) => ((offered = JSON.stringify(p).match(/o\d+/g) ?? []), { kind: 'trigger_targets', targets: [[obj(cat)]] }) as never }, 'hand', 'bob').g;
    expect([counters(shocked, cat), offered.includes(ogre)]).toEqual([1, true]);

    mana(g);
    const small = say(g, 'Slumbering Trudge', { x: 1 });
    expect([counters(small.g, small.id, 'stun'), small.g.objects[small.id]!.tapped]).toEqual([2, true]);
    const big = say(g, 'Slumbering Trudge', { x: 5 });
    expect([counters(big.g, big.id, 'stun'), Boolean(big.g.objects[big.id]!.tapped)]).toEqual([0, false]);
  });
});

describe('spells', () => {
  it('Duneblast, V.A.T.S., Harsh Mercy, Everything Comes to Dust: all but some', () => {
    const elder = card('Elder', 'Creature — Ogre Cat', '{1}', '', { power: '1', toughness: '1' });
    const g = game(['Duneblast', 'V.A.T.S.', 'Harsh Mercy', 'Everything Comes to Dust', elder]);
    const [ogre, cat, giant, bear] = [field(g, 'Ogre'), field(g, 'Cat', 'bob'), field(g, 'Giant', 'bob'), field(g, 'Bear', 'bob')];
    mana(g);
    const four = [ogre, cat, giant, bear];
    expect(zones(say(g, 'Duneblast', {}, picks(() => [giant])).g, ...four)).toEqual(['graveyard', 'graveyard', 'battlefield', 'graveyard']);
    expect(zones(say(g, 'Duneblast', {}, picks(() => [])).g, ...four)).toEqual(Array(4).fill('graveyard'));
    const twin = field(g, 'Cat');
    refused(() => say(g, 'V.A.T.S.', list(ogre, cat)));
    expect(zones(say(g, 'V.A.T.S.', list(twin, cat)).g, twin, cat, ogre)).toEqual(['graveyard', 'graveyard', 'battlefield']);
    let kinds = ['Ogre', 'Bear'];
    const mercy = say(g, 'Harsh Mercy', {}, option(() => kinds.shift()!)).g;
    expect(zones(mercy, ...four)).toEqual(['battlefield', 'graveyard', 'graveyard', 'battlefield']);
    // Convoked by an Ogre Cat: Ogres and Cats stay.
    const [old, rock] = [field(g, 'Elder'), field(g, 'Rock')];
    g.players.alice!.pool = { W: 9, U: 0, B: 0, R: 0, G: 0, C: 0 } as never;
    const dust = say(g, 'Everything Comes to Dust', { costs: { convoke: [old] } });
    expect(zones(dust.g, ...four, old, rock)).toEqual(['battlefield', 'battlefield', 'exile', 'exile', 'battlefield', 'exile']);
    kinds = [];
  });

  it('Bringer of the Last Gift: those sacrificed for it stay dead', () => {
    const g = game(['Bringer of the Last Gift']);
    const [ogre, cat] = [field(g, 'Ogre'), field(g, 'Cat', 'bob')];
    const [giant, bear] = [give(g, 'alice', 'Giant', 'graveyard'), give(g, 'bob', 'Bear', 'graveyard')];
    mana(g);
    const r = say(g, 'Bringer of the Last Gift');
    expect([zones(r.g, ogre, cat, giant, bear, r.id), owner(r.g, giant, bear)]).toEqual([['graveyard', 'graveyard', 'battlefield', 'battlefield', 'battlefield'], ['alice', 'bob']]);
  });

  it('Anchor to Reality, Tithe, Threats Undetected: searches', () => {
    const g = game(['Anchor to Reality', 'Tithe', 'Threats Undetected', card('Plains', 'Basic Land — Plains', '')]);
    const big = field(g, 'Big Rock');
    const [sword] = onTop(g, 'alice', 'Sword');
    mana(g);
    let scried = 0;
    const scry: Kinds = { scry: (p) => (scried++, { kind: 'scry', top: (p as unknown as { objects: string[] }).objects, bottom: [] }) as never };
    const found: Kinds = { search: (p) => ({ kind: 'search', objects: (p as unknown as P).candidates.slice(0, (p as unknown as P).count) }) as never };
    const r = say(g, 'Anchor to Reality', { costs: { sacrifice: [big] } }, { ...found, ...scry }).g;
    expect([zone(r, sword!), zone(r, big), scried]).toEqual(['battlefield', 'graveyard', 1]);
    const small = field(g, 'Sol Ring');
    say(g, 'Anchor to Reality', { costs: { sacrifice: [small] } }, { ...found, ...scry });
    expect(scried).toBe(1);

    onTop(g, 'alice', 'Plains', 'Plains', 'Plains');
    expect(drew(g, () => say(g, 'Tithe', at('bob'), found).g)).toBe(1);
    field(g, 'Forest', 'bob');
    expect(drew(g, () => say(g, 'Tithe', at('bob'), found).g)).toBe(2);

    const [cat, bear, ogre, giant, other] = onTop(g, 'alice', 'Cat', 'Bear', 'Ogre', 'Giant', 'Ogre');
    refused(() => say(g, 'Threats Undetected', {}, { search: { kind: 'search', objects: [ogre, other] } as never }));
    let shown: string[] = [];
    const threats = say(g, 'Threats Undetected', {}, { search: { kind: 'search', objects: [cat, bear, ogre, giant] } as never, ...picks((p) => ((shown = [p.player, ...p.candidates]), [ogre!, giant!])) }).g;
    expect([shown, zones(threats, cat!, bear!, ogre!, giant!)]).toEqual([['bob', cat, bear, ogre, giant], ['hand', 'hand', 'library', 'library']]);
  });

  it('Coalition Victory, Tainted Sigil, Seasons Past, Shadow of the Grave', () => {
    const lands_ = ['Plains', 'Swamp'].map((x) => card(x, `Basic Land — ${x}`, ''));
    const all = card('Prism', 'Creature — Avatar', '{W}{U}{B}{R}{G}', '');
    const g = game(['Coalition Victory', 'Tainted Sigil', 'Seasons Past', 'Shadow of the Grave', ...lands_, all, free('Drop', 'Sorcery', 'Discard a card.')]);
    for (const x of ['Plains', 'Island', 'Swamp', 'Mountain']) field(g, x);
    field(g, 'Prism');
    mana(g);
    expect(say(g, 'Coalition Victory').g.winner ?? null).toBe(null);
    field(g, 'Forest');
    const won = act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Coalition Victory', 'hand') } as Action);
    expect(settle(won, {}, (x) => Boolean(x.winner)).winner).toBe('alice');

    const sigil = field(g, 'Tainted Sigil');
    const hurt = say(say(g, 'Pain', at('bob')).g, 'Pain', at('alice')).g;
    expect(life(activate(hurt, sigil, /You gain life/), 'alice')).toEqual([20 - 3 + 6]);

    const yard = ['Ogre', 'Giant', 'Cat', 'Bear', 'Legend'].map((x) => give(g, 'alice', x, 'graveyard'));
    refused(() => say(g, 'Seasons Past', {}, picks(() => [yard[3]!, yard[4]!])));
    const past = say(g, 'Seasons Past', {}, picks(() => yard.slice(0, 4)));
    expect([...zones(past.g, ...yard), zone(past.g, past.id)]).toEqual(['hand', 'hand', 'hand', 'hand', 'graveyard', 'library']);

    const rock = give(g, 'alice', 'Rock', 'hand');
    const dropped = say(g, 'Drop', {}, { discard: { kind: 'discard', objects: [rock] } as never }).g;
    const grave = say(dropped, 'Shadow of the Grave').g;
    expect([zone(dropped, rock), zone(grave, rock), zone(grave, yard[0]!)]).toEqual(['graveyard', 'hand', 'graveyard']);
  });

  it('Risk Factor, Winding Way, Dream Cache, Fear, Fire, Foes!, Watery Grasp, Pull from Eternity', () => {
    const g = game(['Risk Factor', 'Winding Way', 'Dream Cache', 'Fear, Fire, Foes!', 'Watery Grasp', 'Pull from Eternity']);
    mana(g);
    for (const [burns, foe, more] of [[true, 16, 0], [false, 20, 3]] as const) {
      let r = g;
      const n = drew(g, () => (r = say(g, 'Risk Factor', at('bob'), pay(burns)).g));
      expect([life(r, 'bob')[0], n]).toEqual([foe, more]);
    }

    const [cat, land, rock, bear] = onTop(g, 'alice', 'Cat', 'Forest', 'Rock', 'Bear');
    expect(zones(say(g, 'Winding Way', {}, pick(/Creature/)).g, cat!, land!, rock!, bear!)).toEqual(['hand', 'graveyard', 'graveyard', 'hand']);
    expect(zones(say(g, 'Winding Way', {}, pick(/Land/)).g, cat!, land!, rock!, bear!)).toEqual(['graveyard', 'hand', 'graveyard', 'graveyard']);
    let cache = g;
    const n = drew(g, () => (cache = say(g, 'Dream Cache', {}, { ...pick(/bottom/), ...picks(() => [cat!, rock!]) }).g));
    expect([n, cache.zones.library.alice!.slice(-2).sort(), zone(cache, land!)]).toEqual([1, [cat, rock].sort(), 'hand']);

    const [ogre, other, mine] = [field(g, 'Ogre', 'bob'), field(g, 'Cat', 'bob'), field(g, 'Cat')];
    const fire = say(g, 'Fear, Fire, Foes!', { x: 3, ...aim(ogre) }).g;
    expect(zones(fire, ogre, other, mine)).toEqual(['graveyard', 'graveyard', 'battlefield']);
    const grasp = wear(g, 'Watery Grasp', ogre);
    expect(zones(activate(g, grasp, /shuffles/), ogre, grasp)).toEqual(['library', 'graveyard']);
    const gone = give(g, 'bob', 'Bear', 'exile');
    expect(zone(say(g, 'Pull from Eternity', aim(gone)).g, gone)).toBe('graveyard');
    g.objects[gone]!.faceDown = true as never;
    refused(() => say(g, 'Pull from Eternity', aim(gone)));
  });

  it('Faerie Slumber Party, Furygale Flocking, Stick Together, Awaken the Erstwhile: for each player', () => {
    const cleric = card('Healer', 'Creature — Cat Cleric', '{W}', '', { power: '1', toughness: '1' });
    const g = game(['Faerie Slumber Party', 'Furygale Flocking', 'Stick Together', 'Awaken the Erstwhile', cleric], { players: 3 });
    mana(g);
    const [a, b] = [field(g, 'Ogre', 'bob'), field(g, 'Cat', 'bob')];
    const party = say(g, 'Faerie Slumber Party').g;
    expect([zones(party, a, b), tokens(party, 'alice', 'Faerie').length]).toEqual([['hand', 'hand'], 2]);
    const flock = say(g, 'Furygale Flocking').g;
    const birds = tokens(flock, 'alice', 'Elemental');
    expect([birds.length, birds.every((x) => has(flock, x, 'haste'))]).toEqual([4, true]);
    const c = combat(flock);
    const go = (who: string[]) => act(c, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: birds.map((attacker, i) => ({ attacker, target: player(who[i]!) })) } } as Action);
    refused(() => go(['bob', 'bob', 'bob', 'bob']));
    expect(attackers(go(['bob', 'bob', 'carol', 'carol']))).toBe(4);

    const [h1, h2] = [field(g, 'Healer', 'bob'), field(g, 'Healer', 'bob')];
    const stuck = say(g, 'Stick Together', {}, { ...picks((p) => p.candidates.filter((x) => x === h2).slice(0, p.max)) }).g;
    expect(zones(stuck, a, b, h1, h2)).toEqual(['graveyard', 'graveyard', 'graveyard', 'battlefield']);

    g.zones.hand.bob = g.zones.hand.bob!.slice(0, 2);
    g.zones.hand.carol = [];
    const woke = say(g, 'Awaken the Erstwhile').g;
    expect(['bob', 'carol'].map((p) => [hand(woke, p), tokens(woke, p, 'Zombie').length])).toEqual([[0, 2], [0, 0]]);
  });

  it('This Is How It Ends, Azog: what becomes of its owner or controller', () => {
    const g = game(['This Is How It Ends', "Azog, Moria's Ruin"]);
    const [ogre, cat] = [field(g, 'Ogre', 'bob'), field(g, 'Cat', 'bob')];
    mana(g);
    const five = say(g, 'This Is How It Ends', aim(ogre), pick(/lose 5/)).g;
    expect([zones(five, ogre, cat), life(five, 'bob')]).toEqual([['library', 'battlefield'], [15]]);
    const two = say(g, 'This Is How It Ends', aim(ogre), pick(/shuffle/)).g;
    expect([zones(two, ogre, cat), life(two, 'bob')]).toEqual([['library', 'library'], [20]]);

    const azog = (id: string) => say(g, "Azog, Moria's Ruin", {}, to(obj(id))).g;
    const theirs = azog(ogre);
    const army = armies(theirs, 'bob');
    expect([zone(theirs, ogre), army.length, size(theirs, army[0]!)]).toEqual(['graveyard', 1, [3, 3]]);
    expect(drew(g, () => azog(ogre))).toBe(0);
    const mine = field(g, 'Bear');
    expect(armies(azog(mine), 'alice').length).toBe(1);
    expect(drew(g, () => azog(mine))).toBe(1);
  });
});

describe('what triggers, and what it does', () => {
  it('Alania: the first instant, the first sorcery, the first Otter other than her', () => {
    const otter = free('Otter', 'Creature — Otter', '', { power: '1', toughness: '1' });
    const g = game(['Alania, Divergent Storm', otter]);
    field(g, 'Alania, Divergent Storm');
    const drawn = (s: GameState, name: string, more: object = {}) => {
      let r = s;
      const n = drew(s, () => (r = say(s, name, more, { ...yes, ...to(player('bob')) }).g), 'bob');
      return [n, r] as const;
    };
    let [n, s] = drawn(g, 'Pain', at('bob'));
    // Copied: 3 and 3.
    expect([n, life(s, 'bob')[0]]).toEqual([1, 14]);
    [n, s] = drawn(s, 'Pain', at('bob'));
    expect([n, life(s, 'bob')[0]]).toEqual([0, 11]);
    [n, s] = drawn(s, 'Free Draw');
    expect(n).toBe(1);
    [n, s] = drawn(s, 'Otter');
    expect([n, tokens(s, 'alice', 'Otter').length]).toEqual([1, 1]);
    [n, s] = drawn(s, 'Otter');
    expect(n).toBe(0);
  });

  it('Lolth: down to eight, once, however little it was', () => {
    const g = game(['Lolth, Spider Queen']);
    const lolth = field(g, 'Lolth, Spider Queen');
    g.objects[lolth]!.counters.loyalty = 8;
    const e = activate(g, lolth, /emblem/);
    const cat = field(e, 'Cat');
    expect(life(attack(e, [[cat, player('bob')]]), 'bob')).toEqual([12]);
    const giants = [field(e, 'Giant'), field(e, 'Giant')];
    expect(life(attack(e, giants.map((x) => [x, player('bob')] as [string, object])), 'bob')).toEqual([10]);
  });

  it('Breeches: won, a copy; lost, damage — by the coin (CR 705.2, 603.12)', () => {
    const g = game(['Breeches, the Blastmaker']);
    field(g, 'Breeches, the Blastmaker');
    mana(g);
    const seen = new Set<string>();
    for (let seed = 1; seed < 20 && seen.size < 2; seed++) {
      const s = structuredClone(g);
      s.rng = (seed * 7919) as never;
      field(s, 'Rock');
      const one = say(s, 'Free Draw').g;
      const two = say(one, 'Red Card', at('bob'), { ...yes, ...firsts, ...to(player('bob')) }).g;
      // 2 and 2 again, or 2 and 1 (its mana value).
      seen.add(String(life(two, 'bob')[0]));
    }
    expect([...seen].sort()).toEqual(['16', '17']);
  });

  it('Edgar: the first flip of the turn is won', () => {
    const coin = free('Coin', 'Sorcery', 'Flip a coin. If you win the flip, draw a card.');
    const g = game(['Edgar, King of Figaro', coin]);
    field(g, 'Edgar, King of Figaro');
    for (let seed = 1; seed < 8; seed++) {
      const s = structuredClone(g);
      s.rng = (seed * 104729) as never;
      expect(drew(s, () => say(s, 'Coin').g)).toBe(1);
    }
    let wins = 0;
    for (let seed = 1; seed < 12; seed++) {
      const s = say(g, 'Coin').g;
      s.rng = (seed * 104729) as never;
      wins += drew(s, () => say(s, 'Coin').g);
    }
    expect(wins).toBeGreaterThan(0);
    expect(wins).toBeLessThan(11);
  });

  it('Tellah, Jason Bright, Volo', () => {
    const g = game(['Tellah, Great Sage', 'Jason Bright, Glowing Prophet', 'Volo, Guide to Monsters', card('Zombie Cat', 'Creature — Zombie Cat', '{1}', '', { power: '1', toughness: '1' }), card('Four', 'Sorcery', '{4}', 'You gain 1 life.'), card('Eight', 'Sorcery', '{8}', 'You gain 1 life.')]);
    const sage = field(g, 'Tellah, Great Sage');
    mana(g);
    const cast = (name: string) => {
      let r = g;
      return [drew(g, () => (r = say(g, name).g)), life(r, 'bob')[0], zone(r, sage), tokens(r, 'alice', 'Hero').length];
    };
    expect([cast('Shrine'), cast('Four'), cast('Eight')]).toEqual([[0, 20, 'battlefield', 1], [2, 20, 'battlefield', 1], [2, 12, 'graveyard', 1]]);

    field(g, 'Jason Bright, Glowing Prophet');
    const dead = field(g, 'Zombie Cat');
    expect(drew(g, () => dies(g, dead))).toBe(0);
    g.objects[dead]!.counters['+1/+1'] = 1;
    expect(drew(g, () => dies(g, dead))).toBe(1);

    const h = game(['Volo, Guide to Monsters']);
    field(h, 'Volo, Guide to Monsters');
    mana(h);
    const twice = say(h, 'Ogre').g;
    expect(tokens(twice, 'alice', 'Ogre').length).toBe(1);
    expect(tokens(say(twice, 'Ogre').g, 'alice', 'Ogre').length).toBe(1);
    give(h, 'alice', 'Giant', 'graveyard');
    expect(tokens(say(h, 'Giant').g, 'alice', 'Giant').length).toBe(0);
  });

  it('Shirei, Yorion, Vulpine Harvester, Angel’s Trumpet, Tangle Wire', () => {
    let g = game(["Shirei, Shizo's Caretaker", 'Yorion, Sky Nomad', 'Vulpine Harvester', "Angel's Trumpet", 'Tangle Wire', card('Mite', 'Creature — Phyrexian', '{1}', '', { power: '2', toughness: '1' })]);
    const shirei = field(g, "Shirei, Shizo's Caretaker");
    const [cat, ogre] = [field(g, 'Cat'), field(g, 'Ogre')];
    const d = dies(dies(g, cat), ogre);
    expect(zones(until(d, 'bob', 'main1', yes), cat, ogre)).toEqual(['battlefield', 'graveyard']);
    expect(zone(until(dies(d, shirei), 'bob', 'main1', yes), cat)).toBe('graveyard');

    g = game(['Yorion, Sky Nomad']);
    const [rock, land, theirs] = [field(g, 'Rock'), field(g, 'Forest'), field(g, 'Rock', 'bob')];
    g.objects[rock]!.counters.charge = 2;
    mana(g);
    let offered: string[] = [];
    const yorion = say(g, 'Yorion, Sky Nomad', {}, picks((p) => ((offered = p.candidates), [rock])));
    expect([offered.includes(rock), offered.includes(land), offered.includes(theirs), offered.includes(yorion.id), zone(yorion.g, rock)]).toEqual([true, false, false, false, 'exile']);
    const back = until(yorion.g, 'bob', 'main1');
    expect([zone(back, rock), counters(back, rock, 'charge')]).toEqual(['battlefield', 0]);

    g = game(['Vulpine Harvester', card('Mite', 'Creature — Phyrexian', '{1}', '', { power: '2', toughness: '1' })]);
    const [fox, mite] = [field(g, 'Vulpine Harvester'), field(g, 'Mite')];
    const [five, two] = [give(g, 'alice', 'Big Rock', 'graveyard'), give(g, 'alice', 'Rock', 'graveyard')];
    expect(zone(attack(g, [[fox, player('bob')]], [], to(obj(five))), five)).toBe('graveyard');
    expect(zone(attack(g, [[fox, player('bob')]], [], to(obj(two))), two)).toBe('battlefield');
    expect(zone(attack(g, [[fox, player('bob')], [mite, player('bob')]], [], to(obj(five))), five)).toBe('battlefield');

    g = game(["Angel's Trumpet", 'Tangle Wire']);
    field(g, "Angel's Trumpet");
    const [idle, busy] = [field(g, 'Ogre'), field(g, 'Bear')];
    const over = until(attack(g, [[busy, player('bob')]]), 'bob', 'upkeep');
    expect([life(over, 'alice')[0], over.objects[idle]!.tapped, Boolean(over.objects[busy]!.tapped)]).toEqual([19, true, false]);
    const wire = field(g, 'Tangle Wire');
    g.objects[wire]!.counters.fade = 2;
    const bobs = ['Ogre', 'Rock', 'Forest', 'Shrine'].map((x) => field(g, x, 'bob'));
    const tapped = until(g, 'bob', 'draw', picks((p) => (expect(p.player).toBe('bob'), p.candidates.slice(0, p.min))));
    expect(bobs.filter((x) => tapped.objects[x]!.tapped).length).toBe(2);
  });

  it('Azra Oddsmaker, Iroh, Coveted Falcon, Puca’s Mischief: whose it becomes', () => {
    let g = game(['Azra Oddsmaker']);
    field(g, 'Azra Oddsmaker');
    const [mine, rock] = [field(g, 'Cat'), give(g, 'alice', 'Rock', 'hand')];
    const n = hand(g);
    const hit = attack(g, [[mine, player('bob')]], [], { ...yes, discard: { kind: 'discard', objects: [rock] } as never, ...picks(() => [mine]) });
    expect(hand(hit) - n).toBe(1);

    g = game(['Iroh, Tea Master']);
    field(g, 'Iroh, Tea Master');
    const lent = field(g, 'Rock');
    const c = combat(g, { ...yes, trigger_targets: { kind: 'trigger_targets', targets: [[player('bob')], [obj(lent)]] } as never });
    const ally = tokens(c, 'alice', 'Ally');
    expect([owner(c, lent), ally.length, size(c, ally[0]!)]).toEqual([['bob'], 1, [2, 2]]);

    g = game(['Coveted Falcon', "Puca's Mischief"], { players: 2 });
    const falcon = field(g, 'Coveted Falcon');
    const stray = field(g, 'Rock');
    g.objects[stray]!.controller = 'bob';
    g.objects[stray]!.baseController = 'bob';
    field(g, 'Rock', 'bob');
    expect(owner(attack(g, [[falcon, player('bob')]], [], to(obj(stray))), stray)).toEqual(['alice']);

    field(g, "Puca's Mischief");
    const [cheap, dear, ours] = [field(g, 'Cat', 'bob'), field(g, 'Giant', 'bob'), field(g, 'Bear')];
    const swap = (x: string) => upkeep(g, { ...yes, trigger_targets: { kind: 'trigger_targets', targets: [[obj(ours)], [obj(x)]] } as never });
    expect(owner(swap(cheap), ours, cheap)).toEqual(['bob', 'alice']);
    // Which of theirs go with each of yours is said as you're asked.
    let asked: { goesWith?: { target: number; allowed: Record<string, string[]> } } = {};
    upkeep(g, { ...yes, trigger_targets: ((p: { prompts: (typeof asked)[] }) => ((asked = p.prompts[1]!), { kind: 'trigger_targets', targets: [[obj(ours)], [obj(cheap)]] })) as never });
    expect([asked.goesWith!.target, asked.goesWith!.allowed[ours]!.includes(cheap), asked.goesWith!.allowed[ours]!.includes(dear)]).toEqual([0, true, false]);
    refused(() => swap(dear));
  });

  it('Zoraline, Bloodlord of Vaasgoth, Yidris: paid for, and given to spells', () => {
    let g = game(['Zoraline, Cosmos Caller']);
    const dead = give(g, 'alice', 'Ogre', 'graveyard');
    mana(g);
    const back = say(g, 'Zoraline, Cosmos Caller', {}, { ...pay(true), ...to(obj(dead)) }).g;
    expect([zone(back, dead), counters(back, dead, 'finality'), life(back, 'alice')]).toEqual(['battlefield', 1, [18]]);

    g = game(['Bloodlord of Vaasgoth', card('Bat', 'Creature — Vampire Bat', '{B}', '', { power: '1', toughness: '1' })]);
    field(g, 'Bloodlord of Vaasgoth');
    mana(g);
    const dry = say(g, 'Bat');
    expect(size(dry.g, dry.id)).toEqual([1, 1]);
    const fed = say(say(g, 'Pain', at('bob')).g, 'Bat');
    expect(size(fed.g, fed.id)).toEqual([4, 4]);

    g = game(['Yidris, Maelstrom Wielder']);
    const yidris = field(g, 'Yidris, Maelstrom Wielder');
    onTop(g, 'alice', 'Free Draw', 'Free Draw');
    const h = attack(g, [[yidris, player('bob')]]);
    mana(h);
    let cascades = 0;
    const casc: Kinds = { cast_free: () => (cascades++, { kind: 'cast_free', cast: false }) as never };
    say(h, 'Ogre', {}, casc);
    expect(cascades).toBe(1);
    say(g, 'Free Draw', {}, casc);
    expect(cascades).toBe(1);
  });

  it('Doom Reigns Supreme, Fishing Gear: cards exiled and played', () => {
    let g = game(['Doom Reigns Supreme', card('Fiend', 'Creature — Demon Villain', '{0}', '', { power: '1', toughness: '1' })]);
    const plan = field(g, 'Doom Reigns Supreme');
    g.objects[plan]!.counters.plan = 4;
    onTop(g, 'bob', 'Rock', 'Forest', 'Cat', 'Ogre', 'Insight');
    let casts = 0;
    const r = say(g, 'Fiend', {}, { ...yes, cast_free: () => (casts++, { kind: 'cast_free', cast: true }) as never, ...picks((p) => p.candidates.slice(0, 2)) }).g;
    expect([zone(r, plan), r.zones.exile.length, r.zones.battlefield.filter((x) => r.objects[x]!.owner === 'bob' && r.objects[x]!.controller === 'alice').length]).toEqual(['graveyard', 3, 2]);

    g = game(['Fishing Gear']);
    const cat = field(g, 'Cat');
    wear(g, 'Fishing Gear', cat);
    const fishing = (top: string, says: Kinds) => {
      const s = structuredClone(g);
      const [x] = onTop(s, 'bob', top);
      const out = attack(s, [[cat, player('bob')]], [], says);
      return [zone(out, x!), out.objects[x!]!.controller, tokens(out, 'alice', 'Fish').length];
    };
    expect([fishing('Ogre', yes), fishing('Ogre', no), fishing('Insight', yes)]).toEqual([['battlefield', 'alice', 0], ['exile', 'bob', 1], ['exile', 'bob', 1]]);
  });

  it('Adrestia, Arlinn, Astral Drift', () => {
    let g = game(['Adrestia', card('Killer', 'Creature — Human Assassin', '{B}', '', { power: '1', toughness: '1' })]);
    const [ship, cat, killer] = [field(g, 'Adrestia'), field(g, 'Cat'), field(g, 'Killer')];
    const sail = (by: string) => {
      const h = crew(g, ship, by);
      let r = h;
      return [drew(h, () => (r = attack(h, [[ship, player('bob')]]))), subtypes(r, ship).includes('Assassin')];
    };
    expect([sail(cat), sail(killer)]).toEqual([[0, false], [1, true]]);

    g = game(["Arlinn, the Pack's Hope // Arlinn, the Moon's Fury"]);
    const arlinn = field(g, "Arlinn, the Pack's Hope // Arlinn, the Moon's Fury");
    mana(g);
    const h = activate(g, arlinn, /flash/);
    const bear = say(h, 'Bear');
    expect(size(bear.g, bear.id)).toEqual([3, 3]);
    const bobs = until(h, 'bob', 'main1');
    mana(bobs);
    const now = structuredClone(bobs);
    now.priority = 'alice';
    expect(legalActions(now, 'alice').some((a) => a.type === 'cast' && a.object === give(now, 'alice', 'Bear', 'hand'))).toBe(false);
    const late = give(now, 'alice', 'Bear', 'hand');
    expect(legalActions(now, 'alice').some((a) => a.type === 'cast' && a.object === late)).toBe(true);
    const after = until(bobs, 'alice', 'main1');
    mana(after);
    const plain = say(after, 'Bear');
    expect(size(plain.g, plain.id)).toEqual([2, 2]);

    g = game(['Astral Drift']);
    const [theirs, drift] = [field(g, 'Ogre', 'bob'), give(g, 'alice', 'Astral Drift', 'hand')];
    mana(g);
    const cycled = cycle(g, drift, {}, { ...yes, ...to(obj(theirs)) });
    expect(zones(cycled, drift, theirs)).toEqual(['graveyard', 'exile']);
    expect(zone(until(cycled, 'bob', 'main1'), theirs)).toBe('battlefield');
  });

  it('Atemsis, Azor’s Gateway: six different mana values, and five (CR 202.3)', () => {
    const costs = [0, 1, 2, 3, 4, 5].map((n) => card(`Cost ${n}`, 'Sorcery', `{${n}}`, 'You gain 1 life.'));
    let g = game(['Atemsis, All-Seeing', ...costs], { players: 3 });
    const sphinx = field(g, 'Atemsis, All-Seeing');
    g.zones.hand.alice = [];
    for (let n = 0; n < 5; n++) give(g, 'alice', `Cost ${n}`, 'hand');
    const lost = (h: GameState, says = yes) => Boolean(attack(h, [[sphinx, player('bob')]], [], { ...says, ...picks(() => []) }).players.bob!.lost);
    expect(lost(g)).toBe(false);
    give(g, 'alice', 'Cost 5', 'hand');
    expect([lost(g), lost(g, no)]).toEqual([true, false]);

    g = game(["Azor's Gateway // Sanctum of the Sun", ...costs]);
    let gate = g;
    const id = field(g, "Azor's Gateway // Sanctum of the Sun");
    mana(gate);
    const exile = (n: number) => {
      gate = structuredClone(gate);
      const x = give(gate, 'alice', `Cost ${n}`, 'hand');
      gate.objects[id]!.tapped = false;
      gate = activate(gate, id, /Draw a card/, {}, picks(() => [x]));
      return [gate.objects[id]!.face, life(gate, 'alice')[0], Boolean(gate.objects[id]!.tapped)];
    };
    expect([0, 1, 1, 2, 3].map((n) => exile(n)[1])).toEqual([20, 20, 20, 20, 20]);
    expect(exile(4)).toEqual([1, 25, false]);
  });

  it('Balthor, Contaminated Drink, Experiment Twelve, Extract Brain', () => {
    let g = game(['Balthor the Defiled', card('Night', 'Creature — Horror', '{B}', '', { power: '1', toughness: '1', colors: ['B'] } as object)]);
    const balthor = field(g, 'Balthor the Defiled');
    const [mine, his, green] = [give(g, 'alice', 'Night', 'graveyard'), give(g, 'bob', 'Ogre', 'graveyard'), give(g, 'alice', 'Bear', 'graveyard')];
    mana(g);
    const r = activate(g, balthor, /Each player returns/);
    expect([...zones(r, mine, his, green, balthor), ...owner(r, mine, his)]).toEqual(['battlefield', 'battlefield', 'graveyard', 'exile', 'alice', 'bob']);

    g = game(['Contaminated Drink']);
    mana(g);
    let drink = g;
    expect(drew(g, () => (drink = say(g, 'Contaminated Drink', { x: 3 }).g))).toBe(3);
    expect(drink.players.alice!.counters?.rad).toBe(2);

    g = game(['Experiment Twelve']);
    mana(g);
    const lizard = give(g, 'alice', 'Experiment Twelve', 'hand');
    const down = settle(act(g, { type: 'cast', player: 'alice', object: lizard, alt: 'disguise' } as unknown as Action));
    const up = legalActions(down, 'alice').find((a) => (a as { type: string }).type === 'turn_face_up');
    expect(up).toBeDefined();
    const risen = settle(act(down, up!));
    const n = Number(risen.cards[risen.objects[lizard]!.card]!.faces[0]!.power);
    expect(size(risen, lizard)[0]).toBe(2 * n);

    g = game(['Extract Brain']);
    mana(g);
    g.zones.hand.bob = [];
    const [a, b, c] = [give(g, 'bob', 'Ogre', 'hand'), give(g, 'bob', 'Rock', 'hand'), give(g, 'bob', 'Forest', 'hand')];
    const asked: string[] = [];
    const taken = say(g, 'Extract Brain', { x: 2, ...at('bob') }, { ...yes, ...picks((p) => (asked.push(p.player), p.player === 'bob' ? [b, c] : p.candidates.slice(0, 1))) }).g;
    expect([zones(taken, a, b, c), owner(taken, b), asked[0]]).toEqual([['hand', 'battlefield', 'hand'], ['alice'], 'bob']);
  });

  it('Fae Offering, Gollum, Hama Pashar', () => {
    let g = game(['Fae Offering']);
    field(g, 'Fae Offering');
    mana(g);
    const made = (h: GameState) => ['Clue', 'Food', 'Treasure'].map((x) => tokens(until(h, 'bob', 'upkeep'), 'alice', x).length);
    const one = say(g, 'Bear').g;
    expect([made(one), made(say(one, 'Bear').g), made(say(one, 'Rock').g)]).toEqual([[0, 0, 0], [0, 0, 0], [1, 1, 1]]);

    g = game(['Gollum, Scheming Guide']);
    const gollum = field(g, 'Gollum, Scheming Guide');
    onTop(g, 'alice', 'Forest', 'Rock');
    const guess = (right: boolean) => {
      let h = g;
      const says: Kinds = { scry: ((p: { objects: string[] }) => ({ kind: 'scry', top: p.objects, bottom: [] })) as never, choose_option: ((p: P) => ({ kind: 'choose_option', choice: p.player === 'alice' ? p.options.find((o) => /^Land$/i.test(o)) ?? p.options[0] : p.options.find((o) => (right ? /It's a land/ : /isn't/).test(o))! })) as never };
      const n = drew(g, () => (h = attack(g, [[gollum, player('bob')]], [], says)));
      return [n, life(h, 'bob')[0]];
    };
    expect([guess(true), guess(false)]).toEqual([[0, 20], [1, 18]]);
  });

  it('Haunted One, Hexavus, Xavier Sal, Jacob Frye', () => {
    let g = game(['Haunted One', card('Twin Cat', 'Creature — Cat', '{W}', '', { power: '1', toughness: '1' })]);
    const boss = field(g, 'Cat');
    g.objects[boss]!.commander = true;
    const [twin, ogre] = [field(g, 'Twin Cat'), field(g, 'Ogre')];
    field(g, 'Haunted One');
    const hit = attack(g, [[boss, player('bob')]]);
    expect([size(hit, boss), size(hit, twin), size(hit, ogre), has(hit, twin, 'undying'), has(hit, ogre, 'undying')]).toEqual([[3, 1], [3, 1], [3, 3], true, false]);

    g = game(['Hexavus']);
    const [hex, cat, rock] = [field(g, 'Hexavus'), field(g, 'Cat'), field(g, 'Rock')];
    g.objects[hex]!.counters['+1/+1'] = 6;
    g.objects[rock]!.counters.charge = 1;
    mana(g);
    const winged = activate(g, hex, /flying counter/, aim(cat));
    expect([counters(winged, hex), has(winged, cat, 'flying')]).toEqual([5, true]);
    // Only a creature's counter pays, and not its own.
    const back = activate(winged, hex, /Put a \+1/);
    expect([counters(back, hex), has(back, cat, 'flying'), counters(back, rock, 'charge')]).toEqual([6, false, 1]);
    expect(legalActions(back, 'alice').filter((a) => a.type === 'activate' && a.object === hex).length).toBe(1);

    g = game(['Xavier Sal, Infested Captain', card('Hatch', 'Sorcery', '{0}', 'Create a 2/2 green Wolf creature token.')]);
    const h = say(g, 'Hatch').g;
    const sal = field(h, 'Xavier Sal, Infested Captain');
    const [stone, food] = [field(h, 'Rock'), field(h, 'Cat')];
    h.objects[stone]!.counters.charge = 1;
    const two = activate(h, sal, /Populate/, {}, first);
    expect([tokens(two, 'alice', 'Wolf').length, counters(two, stone, 'charge')]).toEqual([2, 0]);
    const more = activate(h, sal, /Proliferate/, { costs: { sacrifice: [food] } }, { proliferate: { kind: 'proliferate', objects: [stone], players: [] } as never });
    expect([counters(more, stone, 'charge'), zone(more, food)]).toEqual([2, 'graveyard']);

    g = game(['Jacob Frye', card('Knife', 'Creature — Human Assassin', '{0}', '', { power: '2', toughness: '2' })]);
    const [jacob, knife, other] = [field(g, 'Jacob Frye'), give(g, 'alice', 'Knife', 'graveyard'), give(g, 'alice', 'Ogre', 'graveyard')];
    mana(g);
    const cut = attack(g, [[jacob, player('bob')]], [], { ...yes, ...to(obj(knife)) });
    expect([...zones(cut, knife, other), cut.zones.battlefield.filter((x) => cut.objects[x]!.token).length]).toEqual(['exile', 'graveyard', 1]);
  });

  it('Jace’s Machinations: loyalty abilities at instant speed, and a Jace with eight counters', () => {
    const g = game(["Jace's Machinations"]);
    mana(g);
    const bobs = until(g, 'bob', 'main1');
    mana(bobs);
    const h = structuredClone(bobs);
    h.priority = 'alice';
    const r = say(h, "Jace's Machinations").g;
    const [jace] = tokens(r, 'alice', 'Jace');
    expect(counters(r, jace!, 'loyalty')).toBe(8);
    const mine = (s: GameState) => {
      const x = structuredClone(s);
      x.priority = 'alice';
      return legalActions(x, 'alice').filter((a) => a.type === 'activate' && a.object === jace).length;
    };
    expect([r.active, mine(r)]).toEqual(['bob', 2]);
    expect(mine(until(r, 'carol' in r.players ? 'carol' : 'alice', 'upkeep'))).toBe(0);
  });

  it('X as they were cast: Jadelight Spelunker, Progenitor Exarch, Omarthis (CR 107.3m)', () => {
    let g = game(['Jadelight Spelunker']);
    mana(g);
    onTop(g, 'alice', 'Forest', 'Forest', 'Ogre', 'Forest');
    const [n, elf] = ((): [number, { g: GameState; id: string }] => {
      let r = { g, id: '' };
      const d = drew(g, () => (r = say(g, 'Jadelight Spelunker', { x: 3 }, yes)).g);
      return [d, r];
    })();
    expect([n, counters(elf.g, elf.id)]).toEqual([2, 1]);

    g = game(['Progenitor Exarch']);
    mana(g);
    const cat = say(g, 'Progenitor Exarch', { x: 2 });
    const eggs = tokens(cat.g, 'alice', 'Incubator');
    expect(eggs.map((x) => counters(cat.g, x))).toEqual([3, 3]);
    cat.g.objects[cat.id]!.sick = false;
    const hatched = activate(cat.g, cat.id, /Transform/, aim(eggs[0]!));
    expect(size(hatched, eggs[0]!)).toEqual([3, 3]);

    g = game(['Omarthis, Ghostfire Initiate', card('Boost', 'Sorcery', '{0}', 'Put a +1/+1 counter on target creature.'), card('Golem', 'Artifact Creature — Golem', '{1}', '', { power: '1', toughness: '1' })]);
    mana(g);
    const snake = say(g, 'Omarthis, Ghostfire Initiate', { x: 3 });
    const [golem, ogre] = [field(snake.g, 'Golem'), field(snake.g, 'Ogre')];
    const up = say(snake.g, 'Boost', aim(golem), yes).g;
    expect([counters(up, snake.id), counters(say(snake.g, 'Boost', aim(ogre), yes).g, snake.id)]).toEqual([4, 3]);
    const gone = dies(up, snake.id);
    expect(gone.zones.battlefield.filter((x) => gone.objects[x]!.faceDown).length).toBe(4);
  });

  it('Jared Carthalion, Jeska', () => {
    let g = game(['Jared Carthalion', card('Pair', 'Creature — Elf', '{G}{U}', '', { power: '1', toughness: '1', colors: ['G', 'U'] } as object), card('Rainbow', 'Creature — Avatar', '{W}{U}{B}{R}{G}', '', { power: '1', toughness: '1', colors: ['W', 'U', 'B', 'R', 'G'] } as object)]);
    const jared = field(g, 'Jared Carthalion');
    g.objects[jared]!.counters.loyalty = 7;
    const kavu = activate(g, jared, /Kavu/);
    expect(chars(kavu, kavu.objects[tokens(kavu, 'alice', 'Kavu')[0]!]!).colors.length).toBe(5);
    const [pair, rock] = [field(g, 'Pair'), field(g, 'Cat')];
    const grown = activate(g, jared, /up to two/, list(pair, rock));
    expect([counters(grown, pair), counters(grown, rock)]).toEqual([2, chars(g, g.objects[rock]!).colors.length]);
    const [half, whole] = [give(g, 'alice', 'Pair', 'graveyard'), give(g, 'alice', 'Rainbow', 'graveyard')];
    const back = (id: string) => {
      let r = g;
      return [drew(g, () => (r = activate(g, jared, /Return target multicolored/, aim(id)))), tokens(r, 'alice', 'Treasure').length];
    };
    expect([back(half), back(whole)]).toEqual([[1, 0], [2, 2]]);

    g = game(['Jeska, Thrice Reborn'], { players: 3 });
    const boss = give(g, 'alice', 'Legend', 'command');
    g.commanderCasts = { [boss]: 3 } as never;
    mana(g);
    const jeska = say(g, 'Jeska, Thrice Reborn');
    expect(counters(jeska.g, jeska.id, 'loyalty')).toBe(3);
    const cat = field(jeska.g, 'Ogre');
    const sworn = activate(jeska.g, jeska.id, /triple/, aim(cat));
    expect(life(attack(sworn, [[cat, player('bob')]]), 'bob')).toEqual([11]);
    const wall = field(sworn, 'Giant', 'bob');
    const met = attack(sworn, [[cat, player('bob')]], [[wall, cat]]);
    expect([met.objects[wall]!.damage, life(met, 'bob')]).toEqual([3, [20]]);
    const shot = activate(jeska.g, jeska.id, /each of up to three/, { x: 2, targets: [[player('bob'), player('carol'), obj(cat)]] });
    expect([life(shot, 'bob', 'carol'), shot.objects[cat]!.damage, counters(shot, jeska.id, 'loyalty')]).toEqual([[18, 18], 2, 1]);
  });

  it('Katara, Lluwen, Marit Lage’s Slumber', () => {
    let g = game(["Katara, Water Tribe's Hope"]);
    const [katara, cat, rock] = [field(g, "Katara, Water Tribe's Hope"), field(g, 'Cat'), field(g, 'Rock')];
    Object.assign(g.players.alice!.pool, { W: 0, U: 0, B: 0, R: 0, G: 0, C: 2 });
    // Two mana, and two tapped to help (CR 702.183a).
    const wet = activate(g, katara, /base power/, { x: 4, costs: { waterbend: [cat, rock] } });
    expect([size(wet, cat), size(wet, katara), wet.objects[rock]!.tapped]).toEqual([[4, 4], [4, 4], true]);
    refused(() => activate(g, katara, /base power/, { x: 0 }));
    expect(legalActions(until(g, 'bob', 'main1'), 'alice').some((a) => a.type === 'activate' && a.object === katara)).toBe(false);

    g = game(['Lluwen, Exchange Student // Pest Friend']);
    mana(g);
    const elf = say(g, 'Lluwen, Exchange Student // Pest Friend');
    // CR 722.3: a copy of its spell, once each time it's prepared.
    const befriend = (h: GameState) => settle(act(h, { type: 'cast', player: 'alice', object: h.zones.exile.find((x) => h.objects[x]!.prepareOf)!, face: 1 } as Action));
    const fed = give(elf.g, 'alice', 'Ogre', 'graveyard');
    const [once] = [befriend(elf.g)];
    expect([tokens(once, 'alice', 'Pest').length, once.objects[elf.id]!.prepared ?? false]).toEqual([1, false]);
    refused(() => befriend(once));
    const again = activate(once, elf.id, /becomes prepared/);
    expect([zone(again, fed), tokens(befriend(again), 'alice', 'Pest').length]).toEqual(['exile', 2]);

    g = game(["Marit Lage's Slumber", card('Snowland', 'Snow Land', '', '')]);
    const sleep = field(g, "Marit Lage's Slumber");
    const snow = Array.from({ length: 8 }, () => field(g, 'Snowland'));
    expect(tokens(upkeep(g), 'alice', 'Marit Lage').length).toBe(0);
    field(g, 'Snowland');
    const woken = upkeep(g);
    expect([snow.length, tokens(woken, 'alice', 'Marit Lage').map((x) => size(woken, x)), zone(woken, sleep)]).toEqual([8, [[20, 20]], 'graveyard']);
  });

  it('Master of Predicaments, Mosswood Dreadknight, Hildibrand', () => {
    let g = game(['Master of Predicaments']);
    const sphinx = field(g, 'Master of Predicaments');
    g.zones.hand.alice = [];
    const [big, small] = [give(g, 'alice', 'Giant', 'hand'), give(g, 'alice', 'Ogre', 'hand')];
    const guess = (id: string, more: boolean) => zone(attack(g, [[sphinx, player('bob')]], [], { ...yes, ...picks((p) => (p.candidates.includes(id) ? [id] : [])), ...option((p) => p.options.find((o) => /isn't/.test(o) !== more)!) }), id);
    // Mana value 5 and 3.
    expect([guess(big, true), guess(big, false), guess(small, true), guess(small, false)]).toEqual(['hand', 'battlefield', 'battlefield', 'hand']);

    for (const [name, half] of [['Mosswood Dreadknight // Dread Whispers', 'Dread Whispers'], ["Hildibrand Manderville // Gentleman's Rise", "Gentleman's Rise"]] as const) {
      g = game([name]);
      const knight = field(g, name);
      const dead = dies(g, knight);
      mana(dead);
      const casts = (h: GameState) => legalActions(h, 'alice').filter((a) => a.type === 'cast' && a.object === knight);
      expect(casts(dead).length).toBe(1);
      const told = settle(act(dead, casts(dead)[0]!));
      expect([zone(told, knight), half.length > 0]).toEqual(['exile', true]);
      // … and then the creature from exile, as after any Adventure (CR 715.3d).
      mana(told);
      expect(zone(settle(act(told, casts(told)[0]!)), knight)).toBe('battlefield');
      const next = until(until(dead, 'bob', 'main1'), 'alice', 'main1');
      mana(next);
      expect(casts(next).length).toBe(1);
      const later = until(until(next, 'bob', 'main1'), 'alice', 'main1');
      mana(later);
      expect(casts(later).length).toBe(0);
    }
  });

  it('Myth Unbound, The Notary Hobbits, Once Upon a Time', () => {
    let g = game(['Myth Unbound']);
    field(g, 'Myth Unbound');
    const boss = give(g, 'alice', 'Legend', 'command');
    g.objects[boss]!.commander = true;
    g.commanderCasts = { [boss]: 1 } as never;
    mana(g);
    const spent = (h: GameState) => Object.values(h.players.alice!.pool).reduce((a, b) => a + (b as number), 0);
    // {R}{W}, {2} more and {1} less.
    const out = settle(act(g, { type: 'cast', player: 'alice', object: boss, autoTap: true } as Action));
    expect(spent(g) - spent(out)).toBe(3);
    expect(drew(out, () => dies(out, boss, { ...yes, commander_zone: { kind: 'commander_zone', move: true } as never }))).toBe(1);

    g = game(['The Notary Hobbits']);
    mana(g);
    const hobbits = say(g, 'The Notary Hobbits');
    const copies = tokens(hobbits.g, 'alice', 'The Notary Hobbits');
    expect([copies.length, copies.map((x) => chars(hobbits.g, hobbits.g.objects[x]!).supertypes)]).toEqual([2, [[], []]]);

    g = game(['Once Upon a Time']);
    onTop(g, 'alice', 'Ogre', 'Rock', 'Rock', 'Rock', 'Rock', 'Rock');
    const freely = (h: GameState) => {
      const id = give(h, 'alice', 'Once Upon a Time', 'hand');
      return legalActions(h, 'alice').some((a) => a.type === 'cast' && a.object === id);
    };
    const after = say(g, 'Free Draw').g;
    expect([freely(structuredClone(g)), freely(after)]).toEqual([true, false]);
  });

  it('Plasma Caster, Printlifter Ooze, Prototype Portal, Soul Foundry', () => {
    let g = game(['Plasma Caster', 'Printlifter Ooze', 'Prototype Portal', 'Soul Foundry']);
    const [cat, wall] = [field(g, 'Cat'), field(g, 'Giant', 'bob')];
    const gun = wear(g, 'Plasma Caster', cat);
    const seen = new Set<string>();
    for (let seed = 1; seed < 20 && seen.size < 2; seed++) {
      const s = structuredClone(g);
      s.rng = (seed * 7919) as never;
      let h = combat(s);
      h = act(h, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: cat, target: player('bob') }] } } as Action);
      h = settle(h, { declare_blockers: { kind: 'declare_blockers', blocks: [{ blocker: wall, attacker: cat }] } as never }, (x) => x.step === 'declare_blockers' && !x.pending && !x.stack.length && x.priority === 'alice');
      expect(left(h)).toBe(2);
      const shot = settle(act(h, { ...legalActions(h, 'alice').find((a) => a.type === 'activate' && a.object === gun)!, ...aim(wall) } as Action));
      seen.add(zone(shot, wall) === 'exile' ? 'exile' : `${shot.objects[wall]!.damage}`);
    }
    expect([...seen].sort()).toEqual(['1', 'exile']);

    for (const [name, what, other] of [['Prototype Portal', 'Rock', 'Cat'], ['Soul Foundry', 'Ogre', 'Rock']] as const) {
      g = game([name]);
      mana(g);
      g.zones.hand.alice = [];
      const [it, not] = [give(g, 'alice', what, 'hand'), give(g, 'alice', other, 'hand')];
      const portal = say(g, name, {}, { ...yes, ...picks((p) => (expect(p.candidates).toEqual([it]), [it])) });
      expect(zones(portal.g, it, not)).toEqual(['exile', 'hand']);
      const pool = (h: GameState) => Object.values(h.players.alice!.pool).reduce((a, b) => a + (b as number), 0);
      const made = activate(portal.g, portal.id, /copy of the exiled card/);
      expect([tokens(made, 'alice', what).length, pool(portal.g) - pool(made)]).toEqual([1, what === 'Rock' ? 2 : 3]);
    }

    g = game(['Printlifter Ooze']);
    mana(g);
    const [ooze] = [give(g, 'alice', 'Printlifter Ooze', 'hand'), field(g, 'Cat'), field(g, 'Cat')];
    const down = settle(act(g, { type: 'cast', player: 'alice', object: ooze, alt: 'disguise' } as unknown as Action));
    const up = settle(act(down, legalActions(down, 'alice').find((a) => a.type === 'turn_face_up')!));
    expect(tokens(up, 'alice', 'Ooze').map((x) => size(up, x))).toEqual([[3, 3]]);
  });

  it('Quakebringer, Rampaging War Mammoth: from the graveyard (CR 113.6k)', () => {
    let g = game(['Quakebringer']);
    const quake = field(g, 'Quakebringer');
    const lifes = (h: GameState) => life(upkeep(h), 'bob')[0];
    expect(lifes(g)).toBe(18);
    const dead = dies(g, quake);
    expect(lifes(dead)).toBe(20);
    field(dead, 'Giant');
    expect(lifes(dead)).toBe(18);

    g = game(['Rampaging War Mammoth']);
    mana(g);
    const rocks = [field(g, 'Rock', 'bob'), field(g, 'Rock', 'bob'), field(g, 'Rock', 'bob')];
    const mammoth = give(g, 'alice', 'Rampaging War Mammoth', 'hand');
    const max: number[] = [];
    const r = cycle(g, mammoth, { x: 2 }, { trigger_targets: ((p: { specs?: { max?: number }[] }) => (max.push(p.specs?.[0]?.max ?? -1), { kind: 'trigger_targets', targets: [rocks.slice(0, 2).map(obj)] })) as never });
    expect(zones(r, ...rocks)).toEqual(['graveyard', 'graveyard', 'battlefield']);
    refused(() => cycle(g, mammoth, { x: 1 }, { trigger_targets: { kind: 'trigger_targets', targets: [rocks.slice(0, 2).map(obj)] } as never }));
  });

  it('Sandman, Slimefoot and Squee: this card and another', () => {
    let g = game(['Sandman, Shifting Scoundrel']);
    const [sand, land] = [give(g, 'alice', 'Sandman, Shifting Scoundrel', 'graveyard'), give(g, 'alice', 'Forest', 'graveyard')];
    mana(g);
    const back = activate(g, sand, /Return this card/, aim(land));
    expect([zones(back, sand, land), back.objects[sand]!.tapped, back.objects[land]!.tapped, size(back, sand)[0]]).toEqual([['battlefield', 'battlefield'], true, true, back.zones.battlefield.filter((x) => types(back, x).includes('Land')).length]);

    g = game(['Slimefoot and Squee', card('Sprout', 'Creature — Saproling', '{G}', '', { power: '1', toughness: '1' })]);
    const [pair, ogre, sprout] = [give(g, 'alice', 'Slimefoot and Squee', 'graveyard'), give(g, 'alice', 'Ogre', 'graveyard'), field(g, 'Sprout')];
    mana(g);
    const both_ = activate(g, pair, /Return this card/, { ...aim(ogre), costs: { sacrifice: [sprout] } });
    expect([zones(both_, pair, ogre, sprout), tokens(both_, 'alice', 'Saproling').length]).toEqual([['battlefield', 'battlefield', 'graveyard'], 1]);
    const alone = activate(g, pair, /Return this card/, { targets: [[]], costs: { sacrifice: [sprout] } });
    expect(zones(alone, pair, ogre)).toEqual(['battlefield', 'graveyard']);
  });

  it('Shadow of Mortality, Sinkhole Surveyor, Swift Reconfiguration', () => {
    let g = game(['Shadow of Mortality']);
    Object.assign(g.players.alice!.pool, { W: 0, U: 0, B: 5, R: 0, G: 0, C: 0 });
    const id = give(g, 'alice', 'Shadow of Mortality', 'hand');
    const can = (n: number) => {
      const h = structuredClone(g);
      h.players.alice!.life = n;
      return legalActions(h, 'alice').some((a) => a.type === 'cast' && a.object === id);
    };
    // {13}{B}{B}, less what has been lost: three of it left at 10 of 20.
    expect([can(20), can(11), can(10), can(1), can(25)]).toEqual([false, false, true, true, false]);

    g = game(['Sinkhole Surveyor']);
    const bird = field(g, 'Sinkhole Surveyor');
    const flown = (says: Kinds) => {
      const h = attack(g, [[bird, player('bob')]], [], says);
      return [counters(h, bird), tokens(h, 'alice', 'Spirit').map((x) => size(h, x)), life(h, 'alice')[0]];
    };
    expect([flown(yes), flown(no)]).toEqual([[1, [], 19], [0, [[1, 1]], 19]]);

    g = game(['Swift Reconfiguration']);
    const bear = field(g, 'Bear', 'bob');
    wear(g, 'Swift Reconfiguration', bear);
    expect([types(g, bear), subtypes(g, bear)]).toEqual([['Artifact'], ['Vehicle']]);
    expect(has(g, bear, 'crew')).toBe(true);
    // "It's not a creature unless it's crewed."
    refused(() => dies(g, bear));
    const h = game(['Swift Reconfiguration']);
    const [car, giant] = [field(h, 'Bear'), field(h, 'Giant')];
    wear(h, 'Swift Reconfiguration', car);
    const go = settle(act(h, { ...legalActions(h, 'alice').find((a) => a.type === 'activate' && a.object === car)!, costs: { crew: [giant] } } as Action));
    expect([types(go, car).sort(), size(go, car)]).toEqual([['Artifact', 'Creature'], [2, 2]]);
  });

  it('Summon: Valefor, Tarmogoyf Nest, Disa', () => {
    let g = game(['Summon: Valefor'], { players: 3 });
    const [big, small, two, three] = [field(g, 'Giant', 'bob'), field(g, 'Cat', 'bob'), field(g, 'Ogre', 'carol'), field(g, 'Cat', 'carol')];
    const s = chapter(g, 'Summon: Valefor', 1);
    expect(zones(s.g, big, small, two, three)).toEqual(['hand', 'battlefield', 'hand', 'battlefield']);
    const next = chapter(g, 'Summon: Valefor', 2, to(obj(small)));
    expect([next.g.objects[small]!.tapped, counters(next.g, small, 'stun')]).toEqual([true, 1]);

    g = game(['Tarmogoyf Nest']);
    const land = field(g, 'Forest');
    wear(g, 'Tarmogoyf Nest', land);
    mana(g);
    give(g, 'bob', 'Ogre', 'graveyard');
    give(g, 'bob', 'Rock', 'graveyard');
    const made = settle(act(g, legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === land)!));
    const [goyf] = tokens(made, 'alice', 'Tarmogoyf');
    expect([size(made, goyf!), chars(made, made.objects[goyf!]!).colors]).toEqual([[2, 3], ['G']]);

    g = game(['Disa the Restless', card('Lurker', 'Creature — Lhurgoyf', '{B}', '', { power: '1', toughness: '1' }), card('Grinder', 'Sorcery', '{0}', 'Mill three cards.')]);
    const disa = field(g, 'Disa the Restless');
    const [ogre, lurk] = onTop(g, 'alice', 'Ogre', 'Lurker', 'Rock');
    const milled = say(g, 'Grinder').g;
    expect(zones(milled, ogre!, lurk!)).toEqual(['graveyard', 'battlefield']);
    expect(zone(dies(milled, lurk!), lurk!)).toBe('graveyard');
    expect(tokens(attack(milled, [[disa, player('bob')]]), 'alice', 'Tarmogoyf').length).toBe(1);
  });

  it('Tevesh Szat, Tezzeret', () => {
    let g = game(['Tevesh Szat, Doom of Fools']);
    const szat = field(g, 'Tevesh Szat, Doom of Fools');
    g.objects[szat]!.counters.loyalty = 10;
    const [cat, boss] = [field(g, 'Cat'), field(g, 'Legend')];
    g.objects[boss]!.commander = true;
    const fed = (id: string, says = yes) => {
      let r = g;
      return [drew(g, () => (r = activate(g, szat, /You may sacrifice/, {}, { ...says, sacrifice: { kind: 'sacrifice', objects: [id] } as never, commander_zone: { kind: 'commander_zone', move: false } as never }))), zone(r, id)];
    };
    expect([fed(cat), fed(boss), fed(cat, no)]).toEqual([[2, 'graveyard'], [3, 'graveyard'], [0, 'battlefield']]);
    const [theirs, away] = [field(g, 'Ogre', 'bob'), give(g, 'bob', 'Giant', 'command')];
    g.objects[theirs]!.commander = g.objects[away]!.commander = true;
    const all = activate(g, szat, /all commanders/);
    expect([owner(all, theirs, away), zone(all, away)]).toEqual([['alice', 'alice'], 'battlefield']);

    g = game(['Tezzeret, Betrayer of Flesh', card('Engine', 'Artifact', '{0}', '{3}: You gain 1 life.')]);
    const [tez, engine] = [field(g, 'Tezzeret, Betrayer of Flesh'), field(g, 'Engine')];
    const pool = (h: GameState) => Object.values(h.players.alice!.pool).reduce((a, b) => a + (b as number), 0);
    mana(g);
    const one = activate(g, engine, /gain 1 life/);
    const two = activate(one, engine, /gain 1 life/);
    expect([pool(g) - pool(one), pool(one) - pool(two)]).toEqual([1, 3]);
    // A mana ability is an activated ability too (CR 605.1a).
    const ring = field(g, 'Sol Ring');
    const drawn = act(g, { type: 'activate_mana', player: 'alice', object: ring, ability: 0 } as Action);
    expect(pool(drawn) - pool(activate(drawn, engine, /gain 1 life/))).toBe(3);
    g.objects[tez]!.counters.loyalty = 6;
    const live = activate(g, tez, /base power and toughness/, aim(engine));
    expect([types(live, engine).includes('Creature'), size(live, engine)]).toEqual([true, [4, 4]]);
    const crowned = activate(g, tez, /emblem/);
    expect(drew(crowned, () => settle(act(crowned, { type: 'activate_mana', player: 'alice', object: ring, ability: 0 } as Action)))).toBe(1);
  });

  it('The Sentry, Ulalek, Karakyk Guardian, Triple Triad', () => {
    let g = game(['The Sentry, Golden Guardian']);
    mana(g);
    const s = say(g, 'The Sentry, Golden Guardian', {}, to(player('bob'))).g;
    const [dark] = tokens(s, 'bob', 'The Void');
    expect([size(s, dark!), has(s, dark!, 'indestructible')]).toEqual([[5, 5], true]);

    g = game(['Ulalek, Fused Atrocity', card('Spawn', 'Creature — Eldrazi', '{0}', 'Flash', { power: '1', toughness: '1' })]);
    field(g, 'Ulalek, Fused Atrocity');
    mana(g);
    // The draw spell under it is copied with it.
    const under = (paid: boolean) => {
      const h = structuredClone(g);
      const [draw, spawn] = [give(h, 'alice', 'Free Draw', 'hand'), give(h, 'alice', 'Spawn', 'hand')];
      const wait = act(h, { type: 'cast', player: 'alice', object: draw } as Action);
      let r = wait;
      return [drew(wait, () => (r = settle(act(wait, { type: 'cast', player: 'alice', object: spawn } as Action), { ...pay(paid), copy_targets: { kind: 'copy_targets' } as never }))), r.zones.battlefield.filter((x) => r.cards[r.objects[x]!.card]!.name === 'Spawn').length];
    };
    expect([under(true), under(false)]).toEqual([[1, 2], [0, 1]]);

    g = game(['Karakyk Guardian']);
    const dragon = field(g, 'Karakyk Guardian');
    expect(has(g, dragon, 'hexproof')).toBe(true);
    expect(has(attack(g, [[dragon, player('bob')]]), dragon, 'hexproof')).toBe(false);

    g = game(['Triple Triad'], { players: 3 });
    field(g, 'Triple Triad');
    const at_ = until(g, 'carol', 'main1');
    const [own] = onTop(at_, 'alice', 'Ogre');
    const [less] = onTop(at_, 'bob', 'Rock');
    const [more] = onTop(at_, 'carol', 'Big Rock');
    const mine = until(at_, 'alice', 'main1');
    expect(zones(mine, own!, less!, more!)).toEqual(['exile', 'exile', 'exile']);
    const may = (id: string) => legalActions(mine, 'alice').some((a) => a.type === 'cast' && a.object === id);
    expect([own!, less!, more!].map(may)).toEqual([true, true, false]);
  });
});
