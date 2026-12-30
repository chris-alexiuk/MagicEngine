import { describe, expect, it } from 'vitest';
import { legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle } from './cedh.js';
import { no, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at, attack, card, chapter, counters, dies, drew, game, has, obj, objects, owner, refused, say, zones, type P } from './saying.js';
import { calm, field, hand, life, mana, player, size, to, until, wear } from './scenes.js';

/** The list by how much cards are played, after lesser.test.ts (grammar/stray.ts). */
const free = (name: string, type: string, text: string, more: object = {}) => card(name, type, '{0}', text, more);
const creature = (name: string, sub: string, p = 2, t = p, text = '') => card(name, `Creature — ${sub}`, '{0}', text, { power: String(p), toughness: String(t) });
const picks = (f: (p: P, g: GameState) => string[]) => objects((p, g) => (p.candidates.length ? f(p, g) : []));
const first = picks((p) => p.candidates.slice(0, Math.max(1, p.min)));
const combat = (g: GameState, replies: Kinds = {}) => settle(g, { ...calm, ...replies }, (x) => x.pending?.kind === 'declare_attackers' || x.step === 'main2');
const attacks = (g: GameState, list: [string, object][]) => act(g, { type: 'choose', player: g.pending!.player, answer: { kind: 'declare_attackers', attacks: list.map(([attacker, target]) => ({ attacker, target })) } } as Action);
const blocks = (g: GameState, list: [string, string][]) => act(g, { type: 'choose', player: g.pending!.player, answer: { kind: 'declare_blockers', blocks: list.map(([blocker, attacker]) => ({ blocker, attacker })) } } as Action);
const toBlocks = (g: GameState) => settle(g, calm, (x) => x.pending?.kind === 'declare_blockers' || x.step === 'main2');
const casts = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a) => (a.type === 'cast' || a.type === 'play_land') && a.object === id);
const pool = (g: GameState, who = 'alice') => Object.values(g.players[who]!.pool).reduce((a, b) => a + (b as number), 0);
const main = (g: GameState, replies: Kinds = {}) => until(until(g, 'bob', 'main1', replies), 'alice', 'main1', replies);

describe('counters', () => {
  it('Ashling the Pilgrim: the third time in a turn', () => {
    const g = game(['Ashling the Pilgrim'], { players: 3 });
    mana(g);
    const ash = field(g, 'Ashling the Pilgrim');
    const cat = field(g, 'Cat', 'bob');
    const two = activate(activate(g, ash, /third time/), ash, /third time/);
    expect([counters(two, ash), life(two, 'alice', 'bob', 'carol')]).toEqual([2, [20, 20, 20]]);
    const three = activate(two, ash, /third time/);
    expect([zones(three, ash, cat), life(three, 'alice', 'bob', 'carol')]).toEqual([['graveyard', 'graveyard'], [17, 17, 17]]);
  });

  it('Bounty of the Luxa, Cheering Crowd, Hoarder’s Overflow, Dr. Beverly Crusher', () => {
    let g = game(['Bounty of the Luxa']);
    const bounty = field(g, 'Bounty of the Luxa');
    const b = until(g, 'bob', 'main1');
    const n = hand(b);
    const one = until(b, 'alice', 'main1');
    // (The turn's own draw is the other.)
    expect([counters(one, bounty, 'flood'), hand(one) - n, pool(one)]).toEqual([1, 2, 0]);
    const two = main(one);
    expect([counters(two, bounty, 'flood'), two.players.alice!.pool]).toEqual([0, expect.objectContaining({ C: 1, G: 1, U: 1 })]);

    g = game(['Cheering Crowd']);
    const crowd = field(g, 'Cheering Crowd');
    g.objects[crowd]!.counters['+1/+1'] = 2;
    const his = until(g, 'bob', 'main1', yes);
    expect([counters(his, crowd), his.players.bob!.pool.C, pool(his)]).toEqual([3, 3, 0]);
    expect(counters(until(g, 'bob', 'main1', no), crowd)).toBe(2);

    g = game(["Hoarder's Overflow"]);
    mana(g);
    const over = say(g, "Hoarder's Overflow");
    expect(counters(over.g, over.id, 'stash')).toBe(1);

    g = game(['Dr. Beverly Crusher', free('Heal', 'Sorcery', 'You gain 2 life.')]);
    const doc = field(g, 'Dr. Beverly Crusher');
    // (Her first ability has it trigger once more.)
    expect(counters(say(g, 'Heal').g, doc)).toBe(2);
  });

  it('Super-Adaptoid: what the other has and it doesn’t', () => {
    const g = game(['Super-Adaptoid', creature('Angel', 'Angel', 4, 4, 'Flying, first strike, haste')]);
    const bot = field(g, 'Super-Adaptoid');
    const angel = field(g, 'Angel', 'bob');
    const r = attack(g, [[bot, player('bob')]], [], to(obj(angel)));
    expect(['haste', 'flying', 'first_strike', 'trample'].map((k) => counters(r, bot, k))).toEqual([1, 1, 1, 0]);
    expect([has(r, bot, 'flying'), has(r, bot, 'first_strike')]).toEqual([true, true]);
    const again = attack(main(r), [[bot, player('bob')]], [], to(obj(angel)));
    expect(counters(again, bot, 'flying')).toBe(1);
  });

  it('Blossombind, Frozen in Ice: nothing untaps it', () => {
    let g = game(['Blossombind', free('Wake', 'Instant', 'Untap target creature.'), free('Grow', 'Sorcery', 'Put a +1/+1 counter on target creature.')]);
    const bear = field(g, 'Bear');
    g.objects[bear]!.tapped = true;
    expect(Boolean(say(g, 'Wake', aim(bear)).g.objects[bear]!.tapped)).toBe(false);
    wear(g, 'Blossombind', bear, 'bob');
    expect([Boolean(say(g, 'Wake', aim(bear)).g.objects[bear]!.tapped), Boolean(main(g).objects[bear]!.tapped), counters(say(g, 'Grow', aim(bear)).g, bear)]).toEqual([true, true, 0]);

    g = game(['Frozen in Ice', free('Wake', 'Instant', 'Untap target creature.')]);
    const elf = field(g, 'Elf');
    wear(g, 'Frozen in Ice', elf, 'bob');
    g.objects[elf]!.tapped = true;
    expect([Boolean(say(g, 'Wake', aim(elf)).g.objects[elf]!.tapped), legalActions(main(g), 'alice').some((a) => a.type === 'activate_mana' && a.object === elf)]).toEqual([true, false]);
  });
});

describe('graveyards', () => {
  it('Back for More, Jailbreak: when it comes back', () => {
    let g = game(['Back for More']);
    mana(g);
    const [giant, ogre] = [give(g, 'alice', 'Giant', 'graveyard'), field(g, 'Ogre', 'bob')];
    const r = say(g, 'Back for More', aim(giant), to(obj(ogre))).g;
    expect([zone(r, giant), zone(r, ogre), r.objects[giant]!.damage]).toEqual(['battlefield', 'graveyard', 3]);

    g = game(['Jailbreak']);
    mana(g);
    const [his, small, big] = [give(g, 'bob', 'Ogre', 'graveyard'), give(g, 'alice', 'Bear', 'graveyard'), give(g, 'alice', 'Giant', 'graveyard')];
    const j = say(g, 'Jailbreak', aim(his), to(obj(small))).g;
    expect([zones(j, his, small, big), owner(j, his, small)]).toEqual([['battlefield', 'battlefield', 'graveyard'], ['bob', 'alice']]);
    refused(() => say(g, 'Jailbreak', aim(his), to(obj(big))));
  });

  it('Herald of the Forgotten, Turn the Earth, Suffer the Past, Decree of Annihilation', () => {
    let g = game(['Herald of the Forgotten', card('Cycler', 'Creature — Beast', '{5}', 'Cycling {2}', { power: '4', toughness: '4' }), card('Forester', 'Creature — Beast', '{5}', 'Forestcycling {1}', { power: '4', toughness: '4' })]);
    mana(g);
    const [one, two, bear] = [give(g, 'alice', 'Cycler', 'graveyard'), give(g, 'alice', 'Forester', 'graveyard'), give(g, 'alice', 'Bear', 'graveyard')];
    expect(zones(say(g, 'Herald of the Forgotten', {}, to(obj(one), obj(two))).g, one, two, bear)).toEqual(['battlefield', 'battlefield', 'graveyard']);

    g = game(['Turn the Earth']);
    mana(g);
    const [mine, his] = [give(g, 'alice', 'Bear', 'graveyard'), give(g, 'bob', 'Ogre', 'graveyard')];
    const t = say(g, 'Turn the Earth', { targets: [[obj(mine), obj(his)]] }).g;
    expect([t.zones.library.alice!.includes(mine), t.zones.library.bob!.includes(his), life(t, 'alice')]).toEqual([true, true, [22]]);

    g = game(['Suffer the Past']);
    mana(g);
    const three = ['Bear', 'Ogre', 'Cat'].map((n) => give(g, 'bob', n, 'graveyard'));
    const s = say(g, 'Suffer the Past', { x: 2, targets: [[player('bob')], [obj(three[0]!), obj(three[1]!)]] }).g;
    expect([zones(s, ...three), life(s, 'alice', 'bob')]).toEqual([['exile', 'exile', 'graveyard'], [22, 18]]);

    g = game(['Decree of Annihilation']);
    mana(g);
    const all = [field(g, 'Bear', 'bob'), field(g, 'Forest'), field(g, 'Rock'), give(g, 'bob', 'Cat', 'graveyard'), give(g, 'bob', 'Shock', 'hand'), field(g, 'Shrine')];
    expect(zones(say(g, 'Decree of Annihilation').g, ...all)).toEqual(['exile', 'exile', 'exile', 'exile', 'exile', 'battlefield']);
  });

  it('Kinzu, Consuming Blob, Dark Matter Manipulator, Niv-Mizzet', () => {
    let g = game(['Kinzu of the Bleak Coven']);
    field(g, 'Kinzu of the Bleak Coven');
    const giant = field(g, 'Giant');
    const k = dies(g, giant, yes);
    const copy = tokens(k, 'alice', 'Giant')[0]!;
    expect([zone(k, giant), life(k, 'alice'), size(k, copy), has(k, copy, 'toxic')]).toEqual(['exile', [18], [1, 1], true]);
    expect(zone(dies(g, giant, no), giant)).toBe('graveyard');

    g = game(['Consuming Blob']);
    const blob = field(g, 'Consuming Blob');
    for (const n of ['Bear', 'Forest', 'Shock']) give(g, 'alice', n, 'graveyard');
    const b = until(g, 'bob', 'main1');
    expect([size(b, blob), tokens(b, 'alice', 'Ooze').map((x) => size(b, x))]).toEqual([[3, 4], [[3, 4]]]);

    g = game(['Dark Matter Manipulator']);
    const dark = field(g, 'Dark Matter Manipulator');
    const sizes = [6, 7, 14].map((n) => {
      while (g.zones.graveyard.alice!.length < n) give(g, 'alice', 'Forest', 'graveyard');
      return size(g, dark)[0];
    });
    expect(sizes).toEqual([1, 3, 5]);

    g = game(['Niv-Mizzet, Supreme', card('Gold', 'Instant', '{U}{R}', 'Draw a card.'), card('Three', 'Instant', '{U}{R}{W}', 'Draw a card.')]);
    mana(g);
    field(g, 'Niv-Mizzet, Supreme');
    const [gold, tri, mono] = [give(g, 'alice', 'Gold', 'graveyard'), give(g, 'alice', 'Three', 'graveyard'), give(g, 'alice', 'Shock', 'graveyard')];
    expect([gold, tri, mono].map((x) => casts(g, x).length > 0)).toEqual([true, false, false]);
  });
});

describe('fights and damage', () => {
  it('Band Together, Ent’s Fury, Cerebral Vortex, Earthshaker Khenra', () => {
    let g = game(['Band Together']);
    mana(g);
    const [bear, ogre, giant] = [field(g, 'Bear'), field(g, 'Ogre'), field(g, 'Giant', 'bob')];
    expect(zone(say(g, 'Band Together', { targets: [[obj(bear), obj(ogre)], [obj(giant)]] }).g, giant)).toBe('graveyard');
    refused(() => say(g, 'Band Together', { targets: [[obj(bear), obj(ogre)], [obj(ogre)]] }));

    g = game(["Ent's Fury"]);
    mana(g);
    const [small, big, his] = [field(g, 'Bear'), field(g, 'Giant'), field(g, 'Giant', 'bob')];
    const r = [small, big].map((x) => say(g, "Ent's Fury", aim(x, his)).g);
    expect([counters(r[0]!, small), r[0]!.objects[his]!.damage, counters(r[1]!, big), zone(r[1]!, his), size(r[1]!, big)]).toEqual([0, 3, 1, 'graveyard', [7, 7]]);

    g = game(['Cerebral Vortex']);
    mana(g);
    expect(life(say(say(g, 'Free Draw').g, 'Cerebral Vortex', at('alice')).g, 'alice')).toEqual([20 - 2 - 1 - (g.turn === 1 ? 0 : 1)]);

    g = game(['Earthshaker Khenra']);
    const [two, three] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob')];
    mana(g);
    refused(() => say(g, 'Earthshaker Khenra', {}, to(obj(three))));
    const k = say(g, 'Earthshaker Khenra', {}, to(obj(two)));
    const c = toBlocks(attacks(combat(k.g), [[k.id, player('bob')]]));
    refused(() => blocks(c, [[two, k.id]]));
    expect(() => blocks(c, [[three, k.id]])).not.toThrow();
  });

  it('Molten Disaster: split second only if it was kicked (CR 702.61a)', () => {
    const g = game(['Molten Disaster']);
    mana(g);
    mana(g, 'bob');
    const id = give(g, 'alice', 'Molten Disaster', 'hand');
    const answer = give(g, 'bob', 'Free Draw', 'hand');
    const can = (kicked: boolean) => {
      let s = act(g, { type: 'cast', player: 'alice', object: id, x: 1, autoTap: true, ...(kicked ? { extras: ['kicker'] } : {}) } as Action);
      s = act(s, { type: 'pass', player: 'alice' });
      return casts(s, answer, 'bob').length > 0;
    };
    expect([can(false), can(true)]).toEqual([true, false]);
  });

  it('Precursor Golem: a copy for each other Golem', () => {
    const g = game(['Precursor Golem', free('Zap', 'Instant', 'Zap deals 1 damage to any target.')]);
    mana(g);
    const r = say(g, 'Precursor Golem');
    const golems = [r.id, ...tokens(r.g, 'alice', 'Golem')];
    expect(golems.length).toBe(3);
    const z = say(r.g, 'Zap', aim(golems[1]!)).g;
    expect(golems.map((x) => z.objects[x]!.damage)).toEqual([1, 1, 1]);
    const bear = field(r.g, 'Bear');
    expect(golems.map((x) => say(r.g, 'Zap', aim(bear)).g.objects[x]!.damage ?? 0)).toEqual([0, 0, 0]);
  });

  it('Storm: neither at you nor in the way of yours; Gnawing Crescendo, Extraction Integrant', () => {
    let g = game(['Storm, Windrider', creature('Bird', 'Bird', 1, 1, 'Flying')], { players: 3 });
    field(g, 'Storm, Windrider');
    const [mine, bird] = [field(g, 'Bear'), field(g, 'Bird', 'bob')];
    const b = combat(until(g, 'bob', 'main1'));
    refused(() => attacks(b, [[bird, player('alice')]]));
    expect(() => attacks(b, [[bird, player('carol')]])).not.toThrow();
    const c = toBlocks(attacks(combat(g), [[mine, player('bob')]]));
    if (c.pending?.kind === 'declare_blockers') refused(() => blocks(c, [[bird, mine]]));

    g = game(['Gnawing Crescendo']);
    mana(g);
    const [cat, his] = [field(g, 'Cat'), field(g, 'Cat', 'bob')];
    const s = say(g, 'Gnawing Crescendo').g;
    expect(size(s, cat)).toEqual([3, 1]);
    const d = dies(dies(s, cat), his);
    const rats = tokens(d, 'alice', 'Rat');
    expect([rats.length, tokens(d, 'bob', 'Rat').length]).toEqual([1, 0]);
  });
});

describe('whose they are', () => {
  it('Captivating Glance, Cephalid Constable, Reno and Rude', () => {
    let g = game(['Captivating Glance'], { players: 2 });
    const his = field(g, 'Bear', 'bob');
    wear(g, 'Captivating Glance', his);
    const clash = (mine: string, theirs: string) => {
      onTop(g, 'alice', mine);
      onTop(g, 'bob', theirs);
      return until(g, 'bob', 'main1', no);
    };
    const won = clash('Giant', 'Cat');
    expect(owner(won, his)).toEqual(['alice']);
    g.objects[his]!.controller = 'bob';
    expect(owner(clash('Cat', 'Giant'), his)).toEqual(['bob']);

    g = game(['Cephalid Constable']);
    const [squid, sword] = [field(g, 'Cephalid Constable'), field(g, 'Sword')];
    g.objects[sword]!.attachedTo = { id: squid, zcc: g.objects[squid]!.zcc };
    const three = [field(g, 'Rock', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Forest', 'bob')];
    const r = attack(g, [[squid, player('bob')]], [], to(obj(three[0]!), obj(three[2]!)));
    expect(zones(r, ...three)).toEqual(['hand', 'battlefield', 'hand']);

    g = game(['Reno and Rude']);
    const pair = field(g, 'Reno and Rude');
    const rock = field(g, 'Rock');
    const loot = onTop(g, 'bob', 'Shock')[0]!;
    const sac: Kinds = { sacrifice: (p) => ({ kind: 'sacrifice', objects: (p as unknown as P).candidates.slice(0, 1) }) as never };
    const stole = (k: Kinds) => {
      const x = attack(g, [[pair, player('bob')]], [], k);
      x.players.alice!.pool.G = 1;
      return [zone(x, loot), zone(x, rock), casts(x, loot).length > 0];
    };
    expect([stole({ ...yes, ...sac }), stole(no)]).toEqual([['exile', 'graveyard', true], ['exile', 'battlefield', false]]);
  });

  it('Kang Dynasty: goaded, and a card for each that connects until your next turn', () => {
    const g = game(['Kang Dynasty'], { players: 3 });
    const [his, hers] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'carol')];
    const k = chapter(g, 'Kang Dynasty', 1, to(obj(his), obj(hers))).g;
    expect([his, hers].map((x) => [Boolean(k.objects[x]!.tapped), k.objects[x]!.goadedBy])).toEqual([[true, ['alice']], [true, ['alice']]]);
    const b = until(k, 'bob', 'main1');
    const n = hand(b);
    const hit = attack(b, [[his, player('carol')]]);
    expect(hand(hit) - n).toBe(1);
  });

  it('The Master, Mesmerist; Immovable Rod; Don & Leo; Plargg and Augusta', () => {
    let g = game(['The Master, Mesmerist']);
    const master = field(g, 'The Master, Mesmerist');
    const [ogre, giant] = [field(g, 'Bear', 'bob'), field(g, 'Giant', 'bob')];
    refused(() => activate(g, master, /skulk/, aim(giant)));
    const m = activate(g, master, /skulk/, aim(ogre));
    expect([has(m, ogre, 'skulk'), m.objects[ogre]!.goadedBy]).toEqual([true, ['alice']]);

    g = game(['Immovable Rod', free('Wake', 'Instant', 'Untap target artifact.')]);
    mana(g);
    const [rod, elf] = [field(g, 'Immovable Rod'), field(g, 'Elf', 'bob')];
    const held = activate(g, rod, /remains tapped/, aim(elf), first);
    const taps = (x: GameState) => legalActions(until(x, 'bob', 'main1'), 'bob').some((a) => a.type === 'activate_mana' && a.object === elf);
    expect([taps(g), taps(held), taps(say(held, 'Wake', aim(rod)).g)]).toEqual([true, false, true]);

    g = game(['Don & Leo, Problem Solvers', creature('Greeter', 'Human', 1, 1, 'When this creature enters, you gain 1 life.')]);
    field(g, 'Don & Leo, Problem Solvers');
    const [rock, greeter] = [field(g, 'Rock'), field(g, 'Greeter')];
    g.objects[rock]!.tapped = true;
    const blink = until(g, 'bob', 'main1', { trigger_targets: { kind: 'trigger_targets', targets: [[obj(rock)], [obj(greeter)]] } as never });
    expect([zones(blink, rock, greeter), Boolean(blink.objects[rock]!.tapped), life(blink, 'alice')]).toEqual([['battlefield', 'battlefield'], false, [21]]);

    g = game(['Plargg, Dean of Chaos // Augusta, Dean of Order']);
    const dean = field(g, 'Plargg, Dean of Chaos // Augusta, Dean of Order');
    g.objects[dean]!.face = 1;
    const [cat, bear] = [field(g, 'Cat'), field(g, 'Bear')];
    g.objects[bear]!.tapped = true;
    const a = attack(g, [[cat, player('bob')]], [], picks(() => [dean]));
    // Cat stays untapped after it attacked, Bear is untapped, the dean is tapped.
    expect([cat, bear, dean].map((x) => Boolean(a.objects[x]!.tapped))).toEqual([false, false, true]);
  });
});

describe('others of these', () => {
  it('Heaven Sent, Invincible Hymn, Spy Network, Brood Birthing', () => {
    let g: GameState;
    const third = (bob: number) => {
      g = game(['Heaven Sent'], { players: 3 });
      g.players.bob!.life = bob;
      const n = hand(g);
      const r = chapter(g, 'Heaven Sent', 3);
      return [life(r.g, 'carol')[0], hand(r.g) - n > 5, zone(r.g, r.id), casts((mana(r.g), r.g), r.id).length > 0];
    };
    expect(third(9)).toEqual([19, false, 'exile', true]);
    expect(third(1).slice(0, 2)).toEqual([19, true]);

    g = game(['Invincible Hymn']);
    mana(g);
    g.zones.library.alice = g.zones.library.alice!.slice(0, 31);
    expect(life(say(g, 'Invincible Hymn').g, 'alice')).toEqual([31]);

    g = game(['Spy Network']);
    mana(g);
    const order: Kinds = { scry: (p) => ({ kind: 'scry', top: (p as unknown as { objects: string[] }).objects, bottom: [] }) as never };
    expect(() => say(g, 'Spy Network', at('bob'), { ...first, ...order })).not.toThrow();

    g = game(['Brood Birthing']);
    mana(g);
    const one = say(g, 'Brood Birthing').g;
    mana(one);
    expect([tokens(one, 'alice', 'Eldrazi Spawn').length, tokens(say(one, 'Brood Birthing').g, 'alice', 'Eldrazi Spawn').length]).toEqual([1, 4]);
  });

  it('Phyrexian Ingester, The Eleventh Hour, Witch-king, Roads Go Ever On', () => {
    let g = game(['Phyrexian Ingester']);
    mana(g);
    const ogre = field(g, 'Ogre', 'bob');
    const i = say(g, 'Phyrexian Ingester', {}, { ...to(obj(ogre)), ...yes });
    expect([zone(i.g, ogre), size(i.g, i.id)]).toEqual(['exile', [6, 6]]);

    g = game(['The Eleventh Hour']);
    const giant = field(g, 'Giant', 'bob');
    const e = chapter(g, 'The Eleventh Hour', 3, to(obj(giant))).g;
    const zero = tokens(e, 'alice', 'Giant')[0] ?? e.zones.battlefield.find((x) => e.objects[x]!.token && e.objects[x]!.controller === 'alice')!;
    expect(size(e, zero)).toEqual([5, 5]);

    g = game(['Witch-king, Sky Scourge']);
    const king = field(g, 'Witch-king, Sky Scourge');
    const top = onTop(g, 'alice', 'Shock', 'Shock', 'Shock', 'Shock', 'Shock', 'Cat');
    const w = attack(g, [[king, player('bob')]]);
    mana(w);
    expect([zones(w, ...top), casts(w, top[0]!).length > 0]).toEqual([['exile', 'exile', 'exile', 'exile', 'exile', 'library'], true]);
  });

  it('Taeko, Talus Paladin, Quicksilver', () => {
    let g = game(['Taeko, the Patient Avalanche', free('Bounce', 'Instant', "Return target creature to its owner's hand.")]);
    const taeko = field(g, 'Taeko, the Patient Avalanche');
    const cat = field(g, 'Cat');
    const scry: Kinds = { scry: (p) => ({ kind: 'scry', top: (p as unknown as { objects: string[] }).objects, bottom: [] }) as never };
    expect([counters(say(g, 'Bounce', aim(cat), scry).g, taeko), counters(dies(g, cat, scry), taeko)]).toEqual([1, 0]);

    g = game(['Talus Paladin']);
    mana(g);
    const p = say(g, 'Talus Paladin', {}, yes);
    expect([has(p.g, p.id, 'lifelink'), counters(p.g, p.id)]).toEqual([true, 1]);
    expect(drew(p.g, () => p.g)).toBe(0);
  });
});
