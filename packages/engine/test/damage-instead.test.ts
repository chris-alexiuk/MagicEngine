import { describe, expect, it } from 'vitest';
import type { Action, GameState, PlayerId } from '../src/index.js';
import { act, give, toStep } from './helpers.js';
import { on, settle, vanilla } from './cedh.js';
import { cast, free, game, hit, lands, tokens, use, zone, type Kinds } from './printed.js';

/** Cards that say what happens instead of damage (CR 614, 615), as printed (one-by-one-cards.json). */
const at = (player: string) => ({ kind: 'player', player }) as never;
const source = (id: string): Kinds => ({ choose_objects: { kind: 'choose_objects', objects: [id] } });
const life = (g: GameState) => [g.players.alice!.life, g.players.bob!.life];
const damage = (g: GameState, id: string) => g.objects[id]!.damage;
/** `player` casts Pain (3 damage, colorless) at that. */
const pain = (g: GameState, player: PlayerId, target: never, replies: Kinds = {}): GameState => settle(cast(g, player, give(g, player, 'Pain', 'hand'), { targets: [[target]] }), replies);

describe('damage prevented', () => {
  it('half of it, rounded down, once (Dark Sphere)', () => {
    let g = game(['Dark Sphere']);
    const [sphere, giant] = [give(g, 'alice', 'Dark Sphere', 'battlefield'), give(g, 'alice', 'Giant', 'battlefield')];
    g = settle(use(g, 'alice', sphere, /Sacrifice/), source(giant));
    // Its own creature is a source like any other; only damage to its controller counts.
    g = pain(g, 'alice', at('alice'));
    expect(life(g)).toEqual([17, 20]);
  });

  it('all but 1 of it, for you and your planeswalkers (Ajani Steadfast)', () => {
    let g = game(['Ajani Steadfast']);
    const [ajani, walker] = [give(g, 'alice', 'Ajani Steadfast', 'battlefield'), give(g, 'alice', 'Walker', 'battlefield')];
    g.objects[ajani]!.counters.loyalty = 7;
    g.objects[walker]!.counters.loyalty = 3;
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    g = settle(use(g, 'alice', ajani, /emblem/));
    g = pain(pain(pain(g, 'alice', at('alice')), 'alice', on(walker) as never), 'alice', on(bear) as never);
    expect(life(g)[0]).toBe(19);
    expect(g.objects[walker]!.counters.loyalty).toBe(2);
    expect(zone(g, bear)).toBe('graveyard');
  });

  it('from spells, and one more to the others from them (Rem Karolus, Stalwart Slayer)', () => {
    let g = game(['Rem Karolus, Stalwart Slayer']);
    const rem = give(g, 'alice', 'Rem Karolus, Stalwart Slayer', 'battlefield');
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    g = pain(pain(pain(g, 'alice', at('alice')), 'alice', at('bob')), 'alice', on(bear) as never);
    expect(life(g)).toEqual([20, 16]);
    expect(zone(g, bear)).toBe('battlefield');
    // "another permanent": not Rem Karolus.
    g = pain(g, 'alice', on(rem) as never);
    expect(zone(g, rem)).toBe('graveyard');
  });

  it('and dealt to something else in an ability of its own (Phyrexian Vindicator)', () => {
    let g = game(['Phyrexian Vindicator']);
    const vindicator = give(g, 'alice', 'Phyrexian Vindicator', 'battlefield');
    let offered: unknown[] = [];
    g = pain(g, 'alice', on(vindicator) as never, { trigger_targets: (p) => { offered = (p as unknown as { prompts: { candidates: unknown[] }[] }).prompts[0]!.candidates; return { kind: 'trigger_targets', targets: [[at('bob')]] } as never; } });
    expect(zone(g, vindicator)).toBe('battlefield');
    expect(damage(g, vindicator)).toBe(0);
    expect(life(g)).toEqual([20, 17]);
    expect(JSON.stringify(offered)).not.toContain(vindicator);
  });

  it("the source's controller draws that many (Swans of Bryn Argoll)", () => {
    let g = game(['Swans of Bryn Argoll']);
    const swans = give(g, 'alice', 'Swans of Bryn Argoll', 'battlefield');
    const giant = give(g, 'bob', 'Giant', 'battlefield');
    const before = g.zones.hand.alice!.length;
    g = pain(g, 'alice', on(swans) as never);
    expect(g.zones.hand.alice!.length).toBe(before + 3);
    expect(damage(g, swans)).toBe(0);
    expect(zone(g, giant)).toBe('battlefield');
  });

  it('and that much life gained (Cho-Arrim Alchemist)', () => {
    let g = game(['Cho-Arrim Alchemist']);
    const alchemist = give(g, 'alice', 'Cho-Arrim Alchemist', 'battlefield');
    Object.assign(g.players.alice!.pool, { W: 3 });
    const first = give(g, 'alice', 'Pain', 'hand');
    g = cast(g, 'alice', first, { targets: [[at('alice')]] });
    g = settle(use(g, 'alice', alchemist, /source of your choice/), { ...source(first), discard: (p, s) => ({ kind: 'discard', objects: [s.zones.hand.alice![0]!] }) as never });
    expect(life(g)).toEqual([23, 20]);
    g = pain(g, 'alice', at('alice'));
    expect(life(g)).toEqual([20, 20]);
  });

  it('for you and your permanents together, the next 3, and dealt back (Refraction Trap)', () => {
    let g = game([free('Refraction Trap')]);
    const cat = give(g, 'alice', 'Cat', 'battlefield');
    const first = give(g, 'alice', 'Pain', 'hand');
    g = cast(g, 'alice', first, { targets: [[at('alice')]] });
    g = settle(cast(g, 'alice', give(g, 'alice', 'Refraction Trap', 'hand'), { targets: [[at('bob')]] }), source(first));
    expect(zone(g, cat)).toBe('battlefield');
    expect(life(g)).toEqual([20, 17]);
  });

  it('a red source answers for it (Honorable Passage)', () => {
    let g = game([free('Honorable Passage')]);
    lands(g, 'alice', 1, 'Mountain');
    const red = give(g, 'alice', 'Red Card', 'hand');
    g = cast(g, 'alice', red, { targets: [[at('bob')]] });
    g = settle(cast(g, 'alice', give(g, 'alice', 'Honorable Passage', 'hand'), { targets: [[at('bob')]] }), source(red));
    expect(life(g)).toEqual([18, 20]);
    // Damage that isn't red is only prevented.
    let h = game([free('Honorable Passage')]);
    const dull = give(h, 'alice', 'Pain', 'hand');
    h = cast(h, 'alice', dull, { targets: [[at('bob')]] });
    h = settle(cast(h, 'alice', give(h, 'alice', 'Honorable Passage', 'hand'), { targets: [[at('bob')]] }), source(dull));
    expect(life(h)).toEqual([20, 20]);
  });

  it("a creature's prevented damage is answered by commanders, a spell's isn't (Judgment of Alexander)", () => {
    let g = game([free('Judgment of Alexander')]);
    const legend = give(g, 'alice', 'Legend', 'battlefield');
    give(g, 'alice', 'Ogre', 'battlefield');
    g.objects[legend]!.commander = true;
    const [giant, spare] = [give(g, 'bob', 'Giant', 'battlefield'), give(g, 'bob', 'Bear', 'battlefield')];
    g = toStep(g, 'main1', 'bob');
    g = act(g, { type: 'pass', player: 'bob' });
    g = settle(cast(g, 'alice', give(g, 'alice', 'Judgment of Alexander', 'hand')), {}, (s) => !s.stack.length && !s.pending && s.priority === 'bob');
    g = pain(g, 'bob', at('alice'));
    expect(life(g)[0]).toBe(20);
    expect([damage(g, giant), damage(g, spare)]).toEqual([0, 0]);
    g = hit(g, 'alice', [giant]);
    expect(life(g)[0]).toBe(20);
    // The Legend's 2, not the Ogre's 3.
    expect([damage(g, giant), damage(g, spare)]).toEqual([2, 0]);
  });
});

describe('damage dealt to something else instead (CR 614.9)', () => {
  it('to another target creature, from the source chosen (Kor Chant)', () => {
    let g = game([free('Kor Chant')]);
    const [bear, giant] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'bob', 'Giant', 'battlefield')];
    const first = give(g, 'alice', 'Pain', 'hand');
    g = cast(g, 'alice', first, { targets: [[on(bear)]] });
    g = settle(cast(g, 'alice', give(g, 'alice', 'Kor Chant', 'hand'), { targets: [[on(bear)], [on(giant)]] }), source(first));
    expect(zone(g, bear)).toBe('battlefield');
    expect(damage(g, giant)).toBe(3);
    // Another source isn't the one chosen.
    g = pain(g, 'alice', on(bear) as never);
    expect(zone(g, bear)).toBe('graveyard');
  });

  it('the next 1 of it, and the rest where it was going (Carom)', () => {
    let g = game([free('Carom')]);
    const [ogre, giant] = [give(g, 'alice', 'Ogre', 'battlefield'), give(g, 'bob', 'Giant', 'battlefield')];
    g = settle(cast(g, 'alice', give(g, 'alice', 'Carom', 'hand'), { targets: [[on(ogre)], [on(giant)]] }));
    g = pain(g, 'alice', on(ogre) as never);
    expect([damage(g, ogre), damage(g, giant)]).toEqual([2, 1]);
    expect(zone(g, ogre)).toBe('battlefield');
  });

  it('to another target, which has to be another (Captain’s Maneuver, CR 115.3)', () => {
    let g = game(["Captain's Maneuver"]);
    lands(g, 'alice', 3, 'Mountain');
    const plains = lands(g, 'alice', 2);
    expect(plains).toHaveLength(2);
    Object.assign(g.players.alice!.pool, { R: 3, W: 2, C: 2 });
    const maneuver = give(g, 'alice', "Captain's Maneuver", 'hand');
    expect(() => cast(g, 'alice', maneuver, { x: 2, targets: [[at('alice')], [at('alice')]] })).toThrow();
    g = settle(cast(g, 'alice', maneuver, { x: 2, targets: [[at('alice')], [at('bob')]] }));
    g = pain(g, 'alice', at('alice'));
    expect(life(g)).toEqual([19, 18]);
  });

  it("to the attacker's controller (Mirror Strike)", () => {
    let g = game([free('Mirror Strike')]);
    const [giant, bear] = [give(g, 'alice', 'Giant', 'battlefield'), give(g, 'alice', 'Bear', 'battlefield')];
    const strike = give(g, 'bob', 'Mirror Strike', 'hand');
    g = settle(g, {}, (s) => s.pending?.kind === 'declare_attackers');
    g = act(g, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [giant, bear].map((attacker) => ({ attacker, target: { kind: 'player', player: 'bob' } })) } } as Action);
    g = settle(g, { declare_blockers: { kind: 'declare_blockers', blocks: [] } }, (s) => s.step === 'declare_blockers' && s.priority === 'alice' && !s.pending);
    g = act(g, { type: 'pass', player: 'alice' });
    g = settle(cast(g, 'bob', strike, { targets: [[on(giant)]] }), {}, (s) => s.step === 'main2');
    expect(life(g)).toEqual([15, 18]);
  });

  it('to this creature, from a source chosen now, once (Beacon of Destiny)', () => {
    let g = game(['Beacon of Destiny']);
    const beacon = give(g, 'alice', 'Beacon of Destiny', 'battlefield');
    const giant = give(g, 'alice', 'Giant', 'battlefield');
    g = settle(use(g, 'alice', beacon, /source of your choice/), source(giant));
    g = pain(g, 'alice', at('alice'));
    expect(life(g)[0]).toBe(17);
    expect(damage(g, beacon)).toBe(0);
  });

  it('1 at a time, as often as it was paid for (Nomads en-Kor)', () => {
    let g = game(['Nomads en-Kor']);
    const [nomads, giant] = [give(g, 'alice', 'Nomads en-Kor', 'battlefield'), give(g, 'alice', 'Giant', 'battlefield')];
    for (let i = 0; i < 3; i++) g = settle(use(g, 'alice', nomads, /next 1 damage/, { targets: [[on(giant)]] }));
    g = pain(g, 'alice', on(nomads) as never);
    expect([damage(g, nomads), damage(g, giant)]).toEqual([0, 3]);
    expect(zone(g, nomads)).toBe('battlefield');
  });

  it('all of it to one creature you chose, while it is there (Gideon’s Sacrifice)', () => {
    let g = game([free("Gideon's Sacrifice")]);
    const [giant, bear] = [give(g, 'alice', 'Giant', 'battlefield'), give(g, 'alice', 'Bear', 'battlefield')];
    g = settle(cast(g, 'alice', give(g, 'alice', "Gideon's Sacrifice", 'hand')), source(giant));
    g = pain(g, 'alice', at('alice'));
    expect(life(g)[0]).toBe(20);
    expect(damage(g, giant)).toBe(3);
    g = pain(g, 'alice', on(bear) as never);
    expect([zone(g, giant), zone(g, bear)]).toEqual(['graveyard', 'battlefield']);
    g = pain(g, 'alice', at('alice'));
    expect(life(g)[0]).toBe(17);
  });
});

describe('something else instead of damage', () => {
  it('+1/+1 counters, and it is not prevention (Phytohydra)', () => {
    let g = game(['Phytohydra', 'Insult // Injury']);
    const hydra = give(g, 'alice', 'Phytohydra', 'battlefield');
    g = pain(g, 'alice', on(hydra) as never);
    expect(g.objects[hydra]!.counters['+1/+1']).toBe(3);
    // "Damage can't be prevented this turn", and twice as much: the counters are put all the same (CR 615.12).
    Object.assign(g.players.alice!.pool, { R: 3 });
    g = settle(cast(g, 'alice', give(g, 'alice', 'Insult // Injury', 'hand')));
    g = pain(g, 'alice', on(hydra) as never);
    expect(g.objects[hydra]!.counters['+1/+1']).toBe(9);
    expect(damage(g, hydra)).toBe(0);
  });

  it("-1/-1 counters on opponents' creatures, not from combat (Soul-Scar Mage)", () => {
    let g = game(['Soul-Scar Mage']);
    const mage = give(g, 'alice', 'Soul-Scar Mage', 'battlefield');
    const [giant, mine] = [give(g, 'bob', 'Giant', 'battlefield'), give(g, 'alice', 'Giant', 'battlefield')];
    g = pain(pain(g, 'alice', on(giant) as never), 'alice', on(mine) as never);
    expect(g.objects[giant]!.counters['-1/-1']).toBe(3);
    expect([damage(g, giant), damage(g, mine)]).toEqual([0, 3]);
    expect(g.objects[mage]!.counters).toEqual({});
  });
});

describe('more damage', () => {
  it('double from a red instant or sorcery spell (Fire Servant)', () => {
    let g = game(['Fire Servant']);
    give(g, 'alice', 'Fire Servant', 'battlefield');
    lands(g, 'alice', 1, 'Mountain');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Red Card', 'hand'), { targets: [[at('bob')]] }));
    g = pain(g, 'alice', at('bob'));
    expect(life(g)[1]).toBe(20 - 4 - 3);
  });

  it('one more from its own kinds, itself among them (Valley Flamecaller)', () => {
    let g = game(['Valley Flamecaller']);
    const [caller, bear] = [give(g, 'alice', 'Valley Flamecaller', 'battlefield'), give(g, 'alice', 'Bear', 'battlefield')];
    g = hit(g, 'bob', [caller, bear]);
    expect(life(g)[1]).toBe(20 - 4 - 2);
  });

  it('double from creatures with counters on them (Raphael, the Muscle)', () => {
    let g = game(['Raphael, the Muscle']);
    give(g, 'alice', 'Raphael, the Muscle', 'battlefield');
    const [bear, cat] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Cat', 'battlefield')];
    g.objects[bear]!.counters['+1/+1'] = 1;
    g = hit(g, 'bob', [bear, cat]);
    expect(life(g)[1]).toBe(20 - 6 - 1);
    expect(tokens(g, 'alice', 'Mutagen')).toHaveLength(0);
  });

  it('double from creatures that came this turn (Neriv, Heart of the Storm)', () => {
    let g = game(['Neriv, Heart of the Storm', vanilla('Racer', 'Creature — Horse', '{0}', 'Haste')]);
    const neriv = give(g, 'alice', 'Neriv, Heart of the Storm', 'battlefield');
    const racer = give(g, 'alice', 'Racer', 'hand');
    g = settle(cast(g, 'alice', racer));
    g = hit(g, 'bob', [neriv, racer]);
    expect(life(g)[1]).toBe(20 - 4 - 4);
  });
});
