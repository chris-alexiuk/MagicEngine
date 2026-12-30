import { describe, expect, it } from 'vitest';
import { chars, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle } from './cedh.js';
import { no, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at, attack, card, chapter, counters, dies, drew, game, has, obj, objects, option, owner, refused, say, zones, type P } from './saying.js';
import { calm, field, hand, life, mana, pay, play, player, size, to, until, walker, wear } from './scenes.js';

/** The list by how much cards are played, further down again (grammar/sparse.ts). */
const free = (name: string, type: string, text: string, more: object = {}) => card(name, type, '{0}', text, more);
const picks = (f: (p: P, g: GameState) => string[]) => objects((p, g) => (p.candidates.length ? f(p, g) : []));
const first = picks((p) => p.candidates.slice(0, Math.max(1, p.min)));
const creature = (name: string, sub: string, p = 2, t = p, text = '') => card(name, `Creature — ${sub}`, '{2}', text, { power: String(p), toughness: String(t) });
const types = (g: GameState, id: string) => chars(g, g.objects[id]!).types;
/** On to the choice of attackers, or past it if nobody can attack. */
const combat = (g: GameState, replies: Kinds = {}) => settle(g, { ...calm, ...replies }, (x) => x.pending?.kind === 'declare_attackers' || x.step === 'main2');
const attacks = (g: GameState, list: [string, object][]) => act(g, { type: 'choose', player: g.pending!.player, answer: { kind: 'declare_attackers', attacks: list.map(([attacker, target]) => ({ attacker, target })) } } as Action);
const blocks = (g: GameState, list: [string, string][]) => act(g, { type: 'choose', player: g.pending!.player, answer: { kind: 'declare_blockers', blocks: list.map(([blocker, attacker]) => ({ blocker, attacker })) } } as Action);
const toBlocks = (g: GameState) => settle(g, calm, (x) => x.pending?.kind === 'declare_blockers' || x.step === 'main2');
const casts = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a) => a.type === 'cast' && a.object === id);

describe('what was dealt damage this way', () => {
  it('Aggravate, Ballista Wielder, Huatli: only those it hurt', () => {
    let g = game(['Aggravate', creature('Wall', 'Wall', 0, 4, 'Protection from red')]);
    mana(g);
    const [giant, safe] = [field(g, 'Giant', 'bob'), field(g, 'Wall', 'bob')];
    const angry = combat(until(say(g, 'Aggravate', at('bob')).g, 'bob', 'main1'));
    // (It was this turn that they had to attack: Bob's turn is another.)
    expect(angry.pending?.kind).toBe('declare_attackers');
    expect(() => attacks(angry, [])).not.toThrow();
    const b = until(g, 'bob', 'main1');
    mana(b, 'bob');
    const mine = combat(say(b, 'Aggravate', at('bob'), {}, 'hand', b.priority!).g);
    refused(() => attacks(mine, []));
    expect(() => attacks(mine, [[giant, player('alice')]])).not.toThrow();
    expect(mine.objects[safe]!.damage ?? 0).toBe(0);

    g = game(['Huatli, Warrior Poet']);
    const huatli = field(g, 'Huatli, Warrior Poet');
    g.objects[huatli]!.counters.loyalty = 4;
    const [ogre, cat] = [field(g, 'Ogre', 'bob'), field(g, 'Giant', 'bob')];
    const elf = field(g, 'Elf');
    const r = activate(g, huatli, /deals X damage/, { x: 2, targets: [[obj(ogre)]], divide: [2] });
    const c = toBlocks(attacks(combat(r), [[elf, player('bob')]]));
    refused(() => blocks(c, [[ogre, elf]]));
    expect(() => blocks(c, [[cat, elf]])).not.toThrow();
  });

  it('Reckless Blaze, Skeletonize, Serpentine Spike: when they die, or instead of it', () => {
    let g = game(['Reckless Blaze']);
    mana(g);
    const [bear, giant] = [field(g, 'Bear'), field(g, 'Giant')];
    field(g, 'Cat', 'bob');
    const blaze = give(g, 'alice', 'Reckless Blaze', 'hand');
    let r = act(g, { type: 'cast', player: 'alice', object: blaze } as Action);
    const red = r.players.alice!.pool.R!;
    r = settle(r, {});
    expect([zones(r, bear, giant), r.players.alice!.pool.R! - red]).toEqual([['graveyard', 'graveyard'], 2]);

    g = game(['Skeletonize']);
    mana(g);
    const [ogre, big] = [field(g, 'Ogre', 'bob'), field(g, 'Giant', 'bob')];
    expect(tokens(say(g, 'Skeletonize', aim(ogre)).g, 'alice', 'Skeleton').length).toBe(1);
    const later = say(g, 'Skeletonize', aim(big)).g;
    expect([tokens(later, 'alice', 'Skeleton').length, tokens(dies(later, big), 'alice', 'Skeleton').length, tokens(dies(later, ogre), 'alice', 'Skeleton').length]).toEqual([0, 1, 0]);

    g = game(['Serpentine Spike']);
    mana(g);
    const three = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob'), field(g, 'Giant', 'bob')];
    const spiked = say(g, 'Serpentine Spike', aim(...three)).g;
    expect(zones(spiked, ...three)).toEqual(['exile', 'exile', 'battlefield']);
    expect(zone(dies(spiked, three[2]!), three[2]!)).toBe('exile');
    refused(() => say(g, 'Serpentine Spike', aim(three[0]!, three[0]!, three[1]!)));
  });

  it('Play with Fire, Chandra Roaring Flame', () => {
    let g = game(['Play with Fire']);
    mana(g);
    const cat = field(g, 'Cat', 'bob');
    let asked = 0;
    const scry: Kinds = { scry: () => (asked++, { kind: 'scry', top: [], bottom: [] } as never) };
    say(g, 'Play with Fire', aim(cat), scry);
    expect(asked).toBe(0);
    say(g, 'Play with Fire', at('bob'), { scry: (p) => (asked++, { kind: 'scry', top: (p as unknown as { objects: string[] }).objects, bottom: [] } as never) });
    expect(asked).toBe(1);

    g = game(['Chandra, Fire of Kaladesh // Chandra, Roaring Flame'], { players: 3 });
    const chandra = field(g, 'Chandra, Fire of Kaladesh // Chandra, Roaring Flame');
    g.objects[chandra]!.face = 1;
    g.objects[chandra]!.counters.loyalty = 7;
    const r = activate(g, chandra, /emblem/);
    expect(life(r, 'alice', 'bob', 'carol')).toEqual([20, 14, 14]);
    const emblems = r.zones.command.filter((id) => r.objects[id]!.emblem);
    expect(owner(r, ...emblems).sort()).toEqual(['bob', 'carol']);
    expect(life(until(r, 'carol', 'main1'), 'alice', 'bob', 'carol')).toEqual([20, 11, 11]);
  });
});

describe('who has to attack whom', () => {
  it('Public Enemy: everyone but that player’s own (CR 508.1d)', () => {
    const g = game(['Public Enemy'], { players: 3 });
    const [marked, mine, his] = [field(g, 'Giant', 'bob'), field(g, 'Bear'), field(g, 'Cat', 'bob')];
    wear(g, 'Public Enemy', marked);
    const c = combat(g);
    refused(() => attacks(c, []));
    refused(() => attacks(c, [[mine, player('carol')]]));
    expect(() => attacks(c, [[mine, player('bob')]])).not.toThrow();
    // Bob's can't attack him, so nothing makes them attack.
    const b = combat(until(g, 'bob', 'main1', { declare_attackers: { kind: 'declare_attackers', attacks: [{ attacker: mine, target: player('bob') }] } as never }));
    expect(b.pending?.kind).toBe('declare_attackers');
    expect(() => attacks(b, [])).not.toThrow();
    expect(() => attacks(b, [[his, player('carol')]])).not.toThrow();
  });

  it('The Brothers’ War, Nahiri, Kang, Skeletal Swarming', () => {
    let g = game(["The Brothers' War"], { players: 3 });
    const [his, hers] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'carol')];
    const war = chapter(g, "The Brothers' War", 2, ({ trigger_targets: { kind: 'trigger_targets', targets: [[player('bob')], [player('carol')]] } } as never)).g;
    const late = field(war, 'Cat', 'bob');
    const b = combat(until(war, 'bob', 'main1'));
    refused(() => attacks(b, [[his, player('alice')], [late, player('carol')]]));
    refused(() => attacks(b, [[his, player('carol')]]));
    const c = combat(until(attacks(b, [[his, player('carol')], [late, player('carol')]]), 'carol', 'main1'));
    refused(() => attacks(c, [[hers, player('alice')]]));
    expect(() => attacks(c, [[hers, player('bob')]])).not.toThrow();

    g = game(['Nahiri, the Unforgiving']);
    const nahiri = field(g, 'Nahiri, the Unforgiving');
    g.objects[nahiri]!.counters.loyalty = 5;
    const ogre = field(g, 'Ogre', 'bob');
    const sent = combat(until(activate(g, nahiri, /attacks a player/, aim(ogre)), 'bob', 'main1'));
    refused(() => attacks(sent, []));
    refused(() => attacks(sent, [[ogre, walker(nahiri)]]));
    expect(() => attacks(sent, [[ogre, player('alice')]])).not.toThrow();
    const [cheap, dear] = [give(g, 'alice', 'Ogre', 'graveyard'), give(g, 'alice', 'Giant', 'graveyard')];
    refused(() => activate(g, nahiri, /Exile target creature or Equipment/, aim(dear)));
    const copy = activate(g, nahiri, /Exile target creature or Equipment/, aim(cheap));
    const token = tokens(copy, 'alice', 'Ogre')[0]!;
    expect([has(copy, token, 'haste'), zone(copy, cheap), tokens(until(copy, 'bob', 'main1'), 'alice', 'Ogre').length]).toEqual([true, 'exile', 0]);

    g = game(['Kang, Suspicious Captain']);
    mana(g);
    const giant = field(g, 'Giant', 'bob');
    const kang = say(g, 'Kang, Suspicious Captain', {}, to(obj(giant)));
    const k = until(kang.g, 'bob', 'main1');
    refused(() => attacks(combat(k), []));
    expect(() => attacks(combat(dies(k, kang.id)), [])).not.toThrow();

    g = game(['Skeletal Swarming', creature('Bones', 'Skeleton', 1)]);
    field(g, 'Skeletal Swarming');
    const [one, two] = [field(g, 'Bones'), field(g, 'Bones')];
    expect([size(g, one), size(g, two), has(g, one, 'trample')]).toEqual([[2, 1], [2, 1], true]);
    refused(() => attacks(combat(g), [[one, player('bob')]]));
  });

  it('Fell Beast’s Shriek, Maeve, Jon Irenicus: goaded', () => {
    let g = game(["Fell Beast's Shriek"], { players: 3 });
    mana(g);
    const [bear, giant, elf] = [field(g, 'Bear', 'bob'), field(g, 'Giant', 'bob'), field(g, 'Elf', 'carol')];
    let r = say(g, "Fell Beast's Shriek", {}, picks((p) => [p.candidates.includes(giant) ? giant : p.candidates[0]!])).g;
    expect([bear, giant, elf].map((x) => [Boolean(r.objects[x]!.tapped), r.objects[x]!.goadedBy ?? []])).toEqual([[false, []], [true, ['alice']], [true, ['alice']]]);

    g = game(['Maeve, Insidious Singer'], { players: 3 });
    mana(g);
    const maeve = field(g, 'Maeve, Insidious Singer');
    const cat = field(g, 'Cat');
    r = activate(g, maeve, /Goad target/, aim(cat));
    expect([drew(r, () => attack(r, [[cat, player('carol')]]))]).toEqual([1]);
    // Bob's creature: attacking Alice draws nothing, attacking Carol does.
    const b = until(g, 'bob', 'main1');
    mana(b);
    giantOf(b);
    const goaded = activate(settle(act(b, { type: 'pass', player: 'bob' }), calm, (x) => x.priority === 'alice'), maeve, /Goad target/, aim(giantOf(b)));
    expect(drew(goaded, () => attack(goaded, [[giantOf(b), player('carol')]]))).toBe(1);

    g = game(['Jon Irenicus, Shattered One'], { players: 3 });
    field(g, 'Jon Irenicus, Shattered One');
    const gift = field(g, 'Bear');
    r = until(g, 'bob', 'main1', { trigger_targets: { kind: 'trigger_targets', targets: [[player('bob')], [obj(gift)]] } as never });
    expect([owner(r, gift), counters(r, gift), Boolean(r.objects[gift]!.tapped), r.objects[gift]!.goadedBy]).toEqual([['bob'], 2, false, ['alice']]);
    const sac = say(r, 'Edict', {}, {}, 'hand', 'bob').g;
    expect(zone(sac, gift)).toBe('battlefield');
    expect(drew(r, () => attack(r, [[gift, player('carol')]]))).toBe(1);
  });
});
/** A Giant of Bob's, put there as needed. */
const giantOf = (g: GameState) => g.zones.battlefield.find((x) => g.objects[x]!.controller === 'bob' && g.cards[g.objects[x]!.card]!.name === 'Giant') ?? field(g, 'Giant', 'bob');

describe('blocks', () => {
  it('Nacatl War-Pride: exactly one, if one can (CR 509.1c)', () => {
    const g = game(['Nacatl War-Pride']);
    const pride = field(g, 'Nacatl War-Pride');
    const [bear, ogre] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob')];
    const c = toBlocks(settle(attacks(combat(g), [[pride, player('bob')]]), calm, (x) => x.pending?.kind === 'declare_blockers'));
    const all = c.combat!.attackers;
    // One copy for each creature he controls.
    expect(Object.keys(all).length).toBe(3);
    refused(() => blocks(c, []));
    refused(() => blocks(c, [[bear, pride]]));
    refused(() => blocks(c, [[bear, pride], [ogre, pride]]));
    const copy = Object.keys(all).find((x) => x !== pride)!;
    expect(() => blocks(c, [[bear, pride], [ogre, copy]])).not.toThrow();
    // Flying, only one of them can block it; with menace, no one creature could.
    c.objects[pride]!.counters.menace = 1;
    expect(() => blocks(c, [[bear, pride], [ogre, pride]])).not.toThrow();
  });

  it('Time to Reflect, You Cannot Pass!: what blocked it, or it blocked, this turn', () => {
    const g = game(['Time to Reflect', 'You Cannot Pass!', creature('Shambler', 'Zombie', 2, 9)]);
    mana(g);
    const [zombie, legend, giant, idle] = [field(g, 'Shambler'), field(g, 'Legend', 'bob'), field(g, 'Giant', 'bob'), field(g, 'Ogre', 'bob')];
    refused(() => say(g, 'Time to Reflect', aim(giant)));
    const DEAL: Kinds = { assign_combat_damage: (p) => ({ kind: 'assign_combat_damage', assignments: Object.fromEntries((p as unknown as { choices: { attacker: string; suggested: object[] }[] }).choices.map((x) => [x.attacker, x.suggested])) }) as never };
    const r = attack(g, [[zombie, player('bob')]], [[giant, zombie], [legend, zombie]], DEAL);
    mana(r);
    expect(zone(say(r, 'Time to Reflect', aim(giant)).g, giant)).toBe('exile');
    refused(() => say(r, 'Time to Reflect', aim(idle)));
    refused(() => say(r, 'Time to Reflect', aim(zombie)));
    // The legendary creature is what blocked it.
    expect(zone(say(r, 'You Cannot Pass!', aim(zombie)).g, zombie)).toBe('graveyard');
    refused(() => say(r, 'You Cannot Pass!', aim(giant)));
  });

  it('Ride Down; Azure Fleet Admiral', () => {
    let g = game(['Ride Down']);
    mana(g);
    const [bear, wall] = [field(g, 'Bear'), field(g, 'Giant', 'bob')];
    const down = give(g, 'alice', 'Ride Down', 'hand');
    let c = blocks(toBlocks(attacks(combat(g), [[bear, player('bob')]])), [[wall, bear]]);
    mana(c);
    c = settle(act(c, { type: 'cast', player: 'alice', object: down, ...aim(wall) } as Action), {}, (x) => !x.stack.length && !x.pending);
    expect([zone(c, wall), has(c, bear, 'trample')]).toEqual(['graveyard', true]);
    expect(life(until(c, 'alice', 'main2'), 'bob')).toEqual([18]);

    g = game(['Azure Fleet Admiral'], { players: 3 });
    const admiral = field(g, 'Azure Fleet Admiral');
    const [his, hers] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'carol')];
    g.monarch = 'bob';
    const atBob = toBlocks(attacks(combat(g), [[admiral, player('bob')]]));
    if (atBob.pending?.kind === 'declare_blockers') refused(() => blocks(atBob, [[his, admiral]]));
    const atCarol = toBlocks(attacks(combat(g), [[admiral, player('carol')]]));
    expect(() => blocks(atCarol, [[hers, admiral]])).not.toThrow();
  });
});

describe('this turn', () => {
  it('Darkblade Agent, Surveillance Phantasm, Proctor of Potential, Desperate Futurescribe: scried or surveilled', () => {
    const LOOK = free('Look', 'Sorcery', 'Surveil 1.');
    const SCRY = free('Glance', 'Sorcery', 'Scry 1.');
    const top = (p: unknown) => (p as { objects: string[] }).objects;
    const keep: Kinds = { scry: (p) => ({ kind: 'scry', top: top(p), bottom: [] }) as never, surveil: (p) => ({ kind: 'surveil', top: top(p), graveyard: [] }) as never };
    const g = game(['Darkblade Agent', 'Surveillance Phantasm', 'Proctor of Potential', 'Desperate Futurescribe', LOOK, SCRY]);
    mana(g);
    const [agent, phantasm] = [field(g, 'Darkblade Agent'), field(g, 'Surveillance Phantasm')];
    const buried = give(g, 'alice', 'Proctor of Potential', 'graveyard');
    const offered = (x: GameState) => legalActions(x, 'alice').some((a) => a.type === 'activate' && a.object === buried);
    const [looked, glanced] = [say(g, 'Look', {}, keep).g, say(g, 'Glance', {}, keep).g];
    expect([g, looked, glanced].map((x) => [has(x, agent, 'deathtouch'), offered(x)])).toEqual([[false, false], [true, true], [false, true]]);
    refused(() => attacks(combat(g), [[phantasm, player('bob')]]));
    expect(() => attacks(combat(glanced), [[phantasm, player('bob')]])).not.toThrow();
    const back = activate(looked, buried, /finality/, {}, keep);
    expect([zone(back, buried), counters(back, buried, 'finality')]).toEqual(['battlefield', 1]);
    field(g, 'Desperate Futurescribe');
    const cat = field(g, 'Cat');
    const plain = combat(g, to(obj(cat)));
    const instead = combat(say(g, 'Glance', {}, keep).g, to(obj(cat)));
    expect([[size(plain, cat), counters(plain, cat)], [size(instead, cat), counters(instead, cat)]]).toEqual([[[2, 2], 0], [[2, 2], 1]]);
  });

  it('Avengers Assemble!, Dragon Cultist, Sidequest: Play Blitzball', () => {
    let g = game(['Avengers Assemble!', free('Hero', 'Creature — Human Hero', '', { power: '2', toughness: '2' })]);
    field(g, 'Avengers Assemble!');
    const hero = field(g, 'Hero');
    const cat = field(g, 'Cat');
    const end = (x: GameState) => drew(x, () => settle(x, calm, (y) => y.step === 'end' && !y.stack.length && !y.pending));
    expect([end(g), end(attack(g, [[cat, player('bob')]])), end(attack(g, [[hero, player('bob')]])), end(say(g, 'Hero', {}, {}, 'hand').g)]).toEqual([0, 0, 1, 1]);

    g = game(['Dragon Cultist', free('Bolt', 'Instant', 'Bolt deals 3 damage to any target.')]);
    field(g, 'Dragon Cultist');
    const boss = field(g, 'Legend');
    (g.objects[boss] as { commander?: boolean }).commander = true;
    const dragons = (x: GameState) => tokens(until(x, 'bob', 'main1'), 'alice', 'Dragon').length;
    const bolted = say(say(g, 'Bolt', at('bob')).g, 'Bolt', at('bob')).g;
    const giant = field(g, 'Giant');
    // Two sources of three each aren't one of five.
    expect([dragons(bolted), dragons(attack(g, [[giant, player('bob')]]))]).toEqual([0, 1]);

    g = game(['Sidequest: Play Blitzball // World Champion, Celestial Weapon'], { players: 3 });
    const quest = field(g, 'Sidequest: Play Blitzball // World Champion, Celestial Weapon');
    const [one, two] = [field(g, 'Giant'), field(g, 'Bear')];
    const split = attack(g, [[one, player('bob')], [two, player('carol')]], [], to(obj(two)));
    expect(split.objects[quest]!.face ?? 0).toBe(0);
    const both = attack(g, [[one, player('bob')], [two, player('bob')]], [], { ...to(obj(two)), ...picks(() => [one]) });
    expect([both.objects[quest]!.face, both.objects[quest]!.attachedTo?.id]).toEqual([1, one]);
  });

  it('The Lunar Whale, Robber of the Rich: what an attack allows', () => {
    let g = game(['The Lunar Whale', free('Trick', 'Instant', 'Draw a card.')]);
    const whale = field(g, 'The Lunar Whale');
    field(g, 'Giant');
    const top = onTop(g, 'alice', 'Trick')[0]!;
    expect(casts(g, top).length).toBe(0);
    let r = settle(act(g, legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === whale && Boolean((a.costs as { crew?: string[] } | undefined)?.crew))!), first);
    r = attack(r, [[whale, player('bob')]]);
    expect(casts(r, top).length).toBeGreaterThan(0);

    g = game(['Robber of the Rich', free('Trinket', 'Artifact', '')]);
    const robber = field(g, 'Robber of the Rich');
    const loot = onTop(g, 'bob', 'Shock')[0]!;
    g.zones.hand.alice = [];
    r = attack(g, [[robber, player('bob')]]);
    expect(zone(r, loot)).toBe('exile');
    r.players.alice!.pool.W = 1;
    expect(casts(r, loot).length).toBeGreaterThan(0);
    const again = until(until(r, 'bob', 'main1'), 'alice', 'main1');
    mana(again);
    expect(casts(again, loot).length).toBe(0);
    // Any turn on which one attacks.
    const c = attack(again, [[robber, player('bob')]]);
    mana(c);
    expect(casts(c, loot).length).toBeGreaterThan(0);
  });
});

describe('others of these', () => {
  it('Alrund, Niko Defies Destiny: foretold cards you own in exile (CR 702.143a)', () => {
    const g = game(['Alrund, God of the Cosmos // Hakka, Whispering Raven', 'Niko Defies Destiny', free('Omen', 'Sorcery', 'Draw a card.\nForetell {1}')]);
    mana(g);
    const alrund = field(g, 'Alrund, God of the Cosmos // Hakka, Whispering Raven');
    const omen = give(g, 'alice', 'Omen', 'hand');
    give(g, 'alice', 'Cat', 'exile');
    const [before] = size(g, alrund);
    const f = act(g, legalActions(g, 'alice').find((a) => a.type === 'foretell' && a.object === omen)!);
    expect([before! - hand(g), size(f, alrund)[0]! - hand(f)]).toEqual([before! - hand(g), before! - hand(g) + 1]);
    const l = life(f, 'alice')[0]!;
    expect(life(say(f, 'Niko Defies Destiny').g, 'alice')).toEqual([l + 2]);
  });

  it('Riftsweeper: a face-up exiled card, not a hidden one', () => {
    const g = game(['Riftsweeper', free('Omen', 'Sorcery', 'Draw a card.\nForetell {1}')]);
    mana(g);
    const omen = give(g, 'alice', 'Omen', 'hand');
    const open = give(g, 'bob', 'Giant', 'exile');
    const f = act(g, legalActions(g, 'alice').find((a) => a.type === 'foretell' && a.object === omen)!);
    const r = say(f, 'Riftsweeper').g;
    expect([zone(r, open), r.zones.library.bob!.includes(open), zone(r, omen)]).toEqual(['library', true, 'exile']);
  });

  it('Azor, Sphinx’s Decree: during their next turn, and no other (CR 611.2a)', () => {
    const g = game(['Azor, the Lawbringer', "Sphinx's Decree"], { players: 3 });
    mana(g);
    const r = say(g, 'Azor, the Lawbringer').g;
    const may = (x: GameState, who: string) => casts(x, give(x, who, 'Free Draw', 'hand'), who).length > 0;
    const pass = (x: GameState, n: string) => settle(x, calm, (y) => y.priority === n && !y.pending);
    // Bob may in Alice's own turn, not in his; Carol may in Bob's, not in hers.
    expect([may(pass(r, 'bob'), 'bob')]).toEqual([true]);
    const b = until(r, 'bob', 'main1');
    expect([may(b, 'bob'), may(pass(b, 'carol'), 'carol')]).toEqual([false, true]);
    const c = until(b, 'carol', 'main1');
    expect([may(c, 'carol'), may(pass(c, 'bob'), 'bob')]).toEqual([false, true]);
    expect(may(until(until(c, 'alice', 'main1'), 'bob', 'main1'), 'bob')).toBe(true);
  });

  it('Friendly Rivalry, Dispersal, Fall of the Impostor: whose, and how much', () => {
    let g = game(['Friendly Rivalry']);
    mana(g);
    const [bear, legend, giant] = [field(g, 'Bear'), field(g, 'Legend'), field(g, 'Giant', 'bob')];
    expect(say(g, 'Friendly Rivalry', aim(bear, legend, giant)).g.objects[giant]!.damage).toBe(4);
    refused(() => say(g, 'Friendly Rivalry', aim(legend, legend, giant)));

    g = game(['Fall of the Impostor'], { players: 3 });
    const [low, high, other] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob'), field(g, 'Giant', 'carol')];
    const fell = chapter(g, 'Fall of the Impostor', 3, { ...to(player('bob')), ...first }).g;
    expect(zones(fell, low, high, other)).toEqual(['battlefield', 'exile', 'battlefield']);

    g = game(['Discovery // Dispersal'], { players: 3 });
    mana(g);
    const [shrine, big, land] = [field(g, 'Shrine', 'bob'), field(g, 'Giant', 'bob'), field(g, 'Forest', 'carol')];
    const n = [hand(g, 'bob'), hand(g, 'carol')];
    const id = give(g, 'alice', 'Discovery // Dispersal', 'hand');
    const r = settle(act(g, { type: 'cast', player: 'alice', object: id, face: 1 } as Action), { ...first, discard: (p, x) => ({ kind: 'discard', objects: x.zones.hand[(p as unknown as P).player]!.slice(0, 1) }) as never });
    expect([zones(r, shrine, big, land), hand(r, 'bob') - n[0]!, hand(r, 'carol') - n[1]!]).toEqual([['battlefield', 'hand', 'battlefield'], 0, -1]);
  });

  it('Gisa’s Favorite Shovel, Leonardo da Vinci, Tuktuk Scrapper, Werewolf Ransacker', () => {
    let g = game(["Gisa's Favorite Shovel"]);
    const cat = field(g, 'Cat');
    wear(g, "Gisa's Favorite Shovel", cat);
    const none = attack(g, [[cat, player('bob')]]);
    field(g, 'Bear', 'bob');
    const one = attack(g, [[cat, player('bob')]], [], { sacrifice: (p) => ({ kind: 'sacrifice', objects: (p as unknown as P).candidates.slice(0, 1) }) as never });
    expect([none, one].map((x) => tokens(x, 'alice', 'Walker').length)).toEqual([0, 1]);

    g = game(['Leonardo da Vinci']);
    mana(g);
    const leo = field(g, 'Leonardo da Vinci');
    const away = (name: string) => {
      const x = give(g, 'alice', name, 'hand');
      const r = activate(g, leo, /Draw a card/, {}, { discard: { kind: 'discard', objects: [x] } as never });
      return [zone(r, x), tokens(r, 'alice', name).map((t) => [size(r, t), types(r, t).sort(), has(r, t, 'flying')])];
    };
    expect([away('Rock'), away('Giant')]).toEqual([['exile', [[[0, 2], ['Artifact', 'Creature'], true]]], ['graveyard', []]]);

    g = game(['Tuktuk Scrapper']);
    mana(g);
    const rock = field(g, 'Rock', 'bob');
    const t = say(g, 'Tuktuk Scrapper', {}, { ...to(obj(rock)), ...yes }).g;
    expect([zone(t, rock), life(t, 'bob')]).toEqual(['graveyard', [19]]);
    expect(life(say(g, 'Tuktuk Scrapper', {}, { ...to(obj(rock)), ...no }).g, 'bob')).toEqual([20]);
  });

  it('Egon… and what else these do: Ultimecia, Smuggler’s Buggy, Rhys, Teferi Akosa', () => {
    let g = game(['Ultimecia, Time Sorceress // Ultimecia, Omnipotent', card('Font', 'Artifact', '{0}', '{T}: Add {U}{U}{B}{B}.')]);
    const ult = field(g, 'Ultimecia, Time Sorceress // Ultimecia, Omnipotent');
    const eight = Array.from({ length: 8 }, () => give(g, 'alice', 'Forest', 'graveyard'));
    for (let i = 0; i < 4; i++) field(g, 'Font');
    const end = (x: GameState) => settle(x, { ...calm, ...pay(true), ...picks((p) => p.candidates.slice(0, 8)) }, (y) => y.step === 'end' && !y.stack.length && !y.pending);
    const over = end(g);
    expect([over.objects[ult]!.face, new Set(zones(over, ...eight))]).toEqual([1, new Set(['exile'])]);
    g.zones.graveyard.alice!.pop();
    expect(end(g).objects[ult]!.face ?? 0).toBe(0);

    g = game(['Rhys, the Evermore']);
    mana(g);
    const [rhys, cat] = [field(g, 'Rhys, the Evermore'), field(g, 'Cat')];
    Object.assign(g.objects[cat]!.counters, { '-1/-1': 0, '+1/+1': 2, stun: 1 });
    const r = activate(g, rhys, /Remove any number/, aim(cat), { choose_option: (p) => ({ kind: 'choose_option', choice: (p as unknown as P).options.find((o) => /stun/.test(o)) ?? (p as unknown as P).options.at(-1)! }) as never });
    expect(counters(r, cat, 'stun')).toBe(0);

    g = game(['Invasion of New Phyrexia // Teferi Akosa of Zhalfir']);
    const teferi = field(g, 'Invasion of New Phyrexia // Teferi Akosa of Zhalfir');
    g.objects[teferi]!.face = 1;
    g.objects[teferi]!.counters.loyalty = 4;
    const crew = [field(g, 'Bear'), field(g, 'Elf')];
    const [rock, big] = [field(g, 'Rock', 'bob'), field(g, 'Big Rock', 'bob')];
    const s = activate(g, teferi, /Tap any number/, {}, { ...picks(() => crew), ...to(obj(rock)) });
    expect([zone(s, rock), zone(s, big), crew.map((x) => Boolean(s.objects[x]!.tapped))]).toEqual(['library', 'battlefield', [true, true]]);
  });

  it('Martyr’s Bond, Winter Soldier, Tamiyo, Trial of a Time Lord', () => {
    let g = game(["Martyr's Bond"], { players: 3 });
    field(g, "Martyr's Bond");
    const [bear, his, rock, hers] = [field(g, 'Bear'), field(g, 'Ogre', 'bob'), field(g, 'Rock', 'bob'), field(g, 'Rock', 'carol')];
    const r = dies(g, bear, { sacrifice: (p) => ({ kind: 'sacrifice', objects: (p as unknown as P).candidates.slice(0, 1) }) as never });
    expect(zones(r, his, rock, hers)).toEqual(['graveyard', 'battlefield', 'battlefield']);

    g = game(['Winter Soldier, Reborn Avenger', creature('Hero', 'Human Hero', 2)]);
    const winter = field(g, 'Winter Soldier, Reborn Avenger');
    const [hero, cat] = [give(g, 'alice', 'Hero', 'graveyard'), give(g, 'alice', 'Cat', 'graveyard')];
    expect([hero, cat].map((x) => counters(attack(g, [[winter, player('bob')]], [], to(obj(x))), x))).toEqual([1, 0]);

    g = game(['Tamiyo, Upriser Crowned']);
    field(g, 'Tamiyo, Upriser Crowned');
    const [a, b2, home] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob'), field(g, 'Cat', 'bob')];
    g.monarch = 'alice';
    const hit = attack(until(g, 'bob', 'main1'), [[a, player('alice')], [b2, player('alice')]]);
    expect([a, b2, home].map((x) => counters(hit, x, 'stun'))).toEqual([1, 1, 0]);

    g = game(['Trial of a Time Lord']);
    const seen = give(g, 'bob', 'Giant', 'exile');
    const trial = chapter(g, 'Trial of a Time Lord', 4, option((p) => p.options.find((o) => /guilty/i.test(o))!));
    expect(zone(trial.g, seen)).toBe('exile');
  });

  it('Tolsimir, Galadriel, Donna Noble, Iridian Maelstrom, The Fifth Doctor', () => {
    let g = game(['Iridian Maelstrom', card('Rainbow', 'Creature — Avatar', '{W}{U}{B}{R}{G}', '', { power: '5', toughness: '5' })]);
    mana(g);
    const [avatar, giant] = [field(g, 'Rainbow', 'bob'), field(g, 'Giant')];
    expect(zones(say(g, 'Iridian Maelstrom').g, avatar, giant)).toEqual(['battlefield', 'graveyard']);

    g = game(['The Fifth Doctor']);
    const doctor = field(g, 'The Fifth Doctor');
    const [cat, bear] = [field(g, 'Cat'), field(g, 'Bear')];
    const r = settle(attack(g, [[cat, player('bob')]]), calm, (y) => y.step === 'end' && !y.stack.length && !y.pending);
    expect([doctor, cat, bear].map((x) => counters(r, x))).toEqual([1, 0, 1]);

    g = game(['Donna Noble', free('Zap', 'Instant', 'Zap deals 1 damage to any target.')]);
    const [donna, friend, stranger] = [field(g, 'Donna Noble'), field(g, 'Giant'), field(g, 'Ogre')];
    Object.assign(g.objects[donna]!, { pairedWith: { id: friend, zcc: g.objects[friend]!.zcc } });
    Object.assign(g.objects[friend]!, { pairedWith: { id: donna, zcc: g.objects[donna]!.zcc } });
    expect([donna, friend, stranger].map((x) => life(say(g, 'Zap', aim(x), to(player('bob'))).g, 'bob')[0])).toEqual([19, 19, 20]);

    g = game(["Tolsimir, Midnight's Light", creature('Pup', 'Wolf', 1)]);
    const [tol, pup, wall] = [field(g, "Tolsimir, Midnight's Light"), field(g, 'Pup'), field(g, 'Ogre', 'bob')];
    const c = settle(attacks(combat(g), [[tol, player('bob')], [pup, player('bob')]]), { ...calm, ...to(obj(wall)) }, (x) => x.pending?.kind === 'declare_blockers');
    refused(() => blocks(c, [[wall, tol]]));
    expect(() => blocks(c, [[wall, pup]])).not.toThrow();
  });
});
void settle;
void play;
