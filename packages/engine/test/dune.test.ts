import { describe, expect, it } from 'vitest';
import type { CardDef } from '@mtg/schema';
import { defaultCastChoice, legalActions, type Action, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give } from './helpers.js';
import { free as gratis, onTop, tap, tokens, zone, type Kinds } from './printed.js';
import { aim, at, card, counters, dies, game, has, obj, option, refused, say as say_ } from './saying.js';
import { beast, blocking, bob, casts, declare, every, first, free, later, mine, no, now, picks, plus, SHARE, these, upkeep, useIts, uses, yard } from './turns.js';
import { calm, field, hand, life, mana, player, size, until, wear } from './scenes.js';

/** The last of the cards people play, one after the other: grammar/dune.ts. */
const BEAR = beast('Bear', 'Bear', '{1}{G}');
const TITAN = beast('Titan', 'Giant', '{0}', { power: '7', toughness: '7' });
const WALL = beast('Wall', 'Wall', '{0}', { power: '0', toughness: '8' });
const TIM = card('Tim', 'Creature — Human Wizard', '{2}{U}', '{T}: This creature deals 1 damage to any target.', { power: '1', toughness: '1' });
const BOLT = free('Bolt', 'Instant', 'Bolt deals 3 damage to any target.');
const GROWTH = free('Growth', 'Instant', 'Target creature gets +3/+3 until end of turn.');
const ZIP = free('Zip', 'Instant', 'You gain 1 life.');
const PLAINS = card('Plains', 'Basic Land — Plains', '', '({T}: Add {W}.)');
const yes: Kinds = {
  may: { kind: 'may', yes: true },
  pay: { kind: 'pay', pay: true } as never,
  cast_free: ((p: { player: string; object: string }, g: GameState) => ({ kind: 'cast_free', cast: true, ...defaultCastChoice(g, p.player, p.object) })) as never,
};
const no_ = { ...no, pay: { kind: 'pay', pay: false } as never };
const play = (...names: (string | CardDef)[]): GameState => game([...names, BEAR, TITAN, WALL, BOLT, GROWTH, ZIP, PLAINS]);
const say = (g: GameState, name: string, more: object = {}, replies: Kinds = {}, who = 'alice') => {
  mana(g, who);
  return say_(g, name, { autoTap: true, ...more }, { ...calm, ...replies }, 'hand', who);
};
const quiet = (x: GameState) => !x.stack.length && !x.pending;

describe('what lasts a while', () => {
  it('Glittering Lion, Glittering Lynx: anybody may have it lose its protection till the turn ends', () => {
    for (const [name, cost] of [['Glittering Lion', 3], ['Glittering Lynx', 2]] as const) {
      const g = play(name);
      const id = field(g, name);
      expect(zone(say(g, 'Bolt', aim(id)).g, id)).toBe('battlefield');
      mana(g, 'bob', cost);
      const his = act(g, { type: 'pass', player: 'alice' } as Action);
      expect(uses(his, id, 'bob')).toHaveLength(1);
      const s = useIts(his, id, {}, {}, 'bob');
      expect(zone(say(s, 'Bolt', aim(id), {}, s.priority!).g, id)).toBe('graveyard');
      const t = later(s);
      expect(zone(say(t, 'Bolt', aim(id), {}, 'bob').g, id)).toBe('battlefield');
    }
  });
  it('Soul Sculptor: an enchantment until a creature spell is cast', () => {
    const g = play('Soul Sculptor', 'Serra Angel');
    const [id, angel] = [field(g, 'Soul Sculptor'), field(g, 'Serra Angel', 'bob')];
    mana(g);
    const s = useIts(g, id, aim(angel));
    expect([now(s, angel).types, has(s, angel, 'flying')]).toEqual([['Enchantment'], false]);
    expect(now(mine(say(s, 'Zip').g), angel).types).toEqual(['Enchantment']);
    const t = say(s, 'Titan').g;
    expect([now(t, angel).types, has(t, angel, 'flying')]).toEqual([['Creature'], true]);
  });
  it('Whippoorwill: no regeneration, no prevention, and exile instead of the graveyard', () => {
    const FOG = free('Shield', 'Instant', 'Prevent all damage that would be dealt to target creature this turn.');
    const g = play('Whippoorwill', FOG);
    const [id, bear] = [field(g, 'Whippoorwill'), field(g, 'Bear', 'bob')];
    mana(g);
    const s = say(g, 'Shield', aim(bear)).g;
    expect(zone(say(s, 'Bolt', aim(bear)).g, bear)).toBe('battlefield');
    mana(s);
    const t = useIts(s, id, aim(bear));
    expect(zone(say(t, 'Bolt', aim(bear)).g, bear)).toBe('exile');
  });
  it('Halfdane: another creature’s size until the end of your next upkeep', () => {
    const g = play('Halfdane');
    const [id, titan] = [field(g, 'Halfdane'), field(g, 'Titan', 'bob')];
    const s = upkeep(g, { trigger_targets: { kind: 'trigger_targets', targets: [[obj(titan)]] } as never });
    expect(size(s, id)).toEqual([7, 7]);
    const t = dies(s, titan);
    expect(size(until(t, 'bob', 'main1'), id)).toEqual([7, 7]);
    const u = settle(later(t), calm, (x) => x.active === 'alice' && x.step === 'upkeep' && quiet(x));
    expect(size(u, id)).toEqual([7, 7]);
    expect(size(until(u, 'alice', 'draw'), id)).toEqual([3, 3]);
  });
  it('Pearl Collector: lifelink that goes with the card wherever it goes', () => {
    const UP = free('Up', 'Instant', 'Return target permanent to its owner\'s hand.');
    const g = play('Pearl Collector', UP);
    const [id, bear] = [field(g, 'Pearl Collector'), field(g, 'Bear')];
    mana(g);
    const s = useIts(g, id, aim(bear));
    expect(has(s, bear, 'lifelink')).toBe(true);
    const t = mine(say(s, 'Up', aim(bear)).g);
    expect(zone(t, bear)).toBe('hand');
    mana(t);
    const u = settle(act(t, { ...casts(t, bear)[0]!, autoTap: true } as Action), calm, quiet);
    expect([zone(u, bear), has(u, bear, 'lifelink')]).toEqual(['battlefield', true]);
  });
  it('Peace Talks: this turn and the next, nobody attacks and nothing of theirs is a target', () => {
    const g = play('Peace Talks', TIM);
    const [bear, tim] = [field(g, 'Bear'), field(g, 'Tim')];
    const s = say(g, 'Peace Talks').g;
    const bolt = give(s, 'alice', 'Bolt', 'hand');
    expect([casts(s, bolt).length, uses(s, tim).length]).toEqual([0, 0]);
    refused(() => say(s, 'Growth', aim(bear)));
    const his = field(s, 'Titan', 'bob');
    const t = later(s);
    expect(casts(t, give(t, 'bob', 'Bolt', 'hand'), 'bob')).toHaveLength(0);
    expect(settle(t, calm, (x) => x.step === 'main2' || x.pending?.kind === 'declare_attackers').step).toBe('main2');
    const u = mine(t);
    expect([casts(u, bolt).length, uses(u, tim).length, zone(u, his)]).toEqual([1, 1, 'battlefield']);
  });
});

describe('texts, names and the top of a graveyard', () => {
  it('Volrath’s Shapeshifter: the full text of the top card of your graveyard, as long as it is a creature card', () => {
    const g = play("Volrath's Shapeshifter", 'Serra Angel');
    const id = field(g, "Volrath's Shapeshifter");
    expect([size(g, id), now(g, id).name, uses(g, id).length]).toEqual([[0, 1], "Volrath's Shapeshifter", 0]);
    mana(g);
    expect(uses(g, id)).toHaveLength(1);
    const angel = give(g, 'alice', 'Serra Angel', 'hand');
    const s = useIts(g, id, {}, { discard: { kind: 'discard', objects: [angel] } as never });
    expect(zone(s, angel)).toBe('graveyard');
    expect([size(s, id), now(s, id).name, has(s, id, 'flying'), now(s, id).colors]).toEqual([[4, 4], 'Serra Angel', true, ['W']]);
    mana(s);
    expect(uses(s, id)).toHaveLength(1);
    yard(s, 'Zip');
    const t = mine(s);
    expect([size(t, id), has(t, id, 'flying')]).toEqual([[0, 1], false]);
  });
  it('… and it goes to the graveyard, and anywhere else, as itself', () => {
    const g = play("Volrath's Shapeshifter");
    const id = field(g, "Volrath's Shapeshifter");
    yard(g, 'Titan');
    expect(size(g, id)).toEqual([7, 7]);
    const s = dies(g, id);
    expect([zone(s, id), now(s, id).name]).toEqual(['graveyard', "Volrath's Shapeshifter"]);
    // (Two of them: the second is the first now, whose text is a Shapeshifter's.)
    const two = field(s, "Volrath's Shapeshifter");
    expect(size(mine(s), two)).toEqual([0, 1]);
  });
  it('Spy Kit: every nonlegendary creature card’s name as well as its own', () => {
    const CUT = free('Cut', 'Instant', 'Destroy target creature and all other creatures with the same name as that creature.');
    const g = play('Spy Kit', CUT, 'Serra Angel');
    const [kit, bear, titan, angel] = [field(g, 'Spy Kit'), field(g, 'Bear'), field(g, 'Titan', 'bob'), field(g, 'Serra Angel', 'bob')];
    g.objects[kit]!.attachedTo = { id: bear, zcc: g.objects[bear]!.zcc };
    expect(size(g, bear)).toEqual([3, 3]);
    const s = say(g, 'Cut', aim(titan)).g;
    expect([zone(s, bear), zone(s, titan), zone(s, angel)]).toEqual(['graveyard', 'graveyard', 'battlefield']);
  });
  it('Thijarian Witness: only one that attacked or blocked alone', () => {
    const g = play('Thijarian Witness');
    const [, a, b, w] = [field(g, 'Thijarian Witness'), field(g, 'Bear'), field(g, 'Bear'), field(g, 'Titan', 'bob')];
    const s = blocking(g, [a], [[w, a]], SHARE);
    const t = settle(s, { ...calm, ...SHARE }, (x) => x.step === 'main2');
    expect([zone(t, a), tokens(t, 'alice', 'Clue').length]).toEqual(['exile', 1]);
    const u = settle(blocking(g, [a, b], [[w, a]], SHARE), { ...calm, ...SHARE }, (x) => x.step === 'main2');
    expect([zone(u, a), tokens(u, 'alice', 'Clue').length]).toEqual(['graveyard', 0]);
    expect(zone(dies(g, a), a)).toBe('graveyard');
  });
});

describe('dice, infection and mana', () => {
  it('Eelectrocute: from the graveyard once you’ve rolled a 6 this turn, and exiled after', () => {
    const ROLL = free('Tumble', 'Instant', 'Roll a six-sided die. You gain life equal to the result.');
    const g = play('Eelectrocute', ROLL);
    let s = g;
    const id = yard(s, 'Eelectrocute');
    expect(casts(mine(s), id)).toHaveLength(0);
    for (let n = 0; n < 60; n++) {
      const before = life(s, 'alice')[0]!;
      s = say(s, 'Tumble').g;
      mana(s);
      const six = life(s, 'alice')[0]! - before === 6;
      expect(casts(s, id).length > 0).toBe(six);
      if (six) break;
    }
    const t = settle(act(s, { ...casts(s, id)[0]!, ...at('bob'), autoTap: true } as Action), calm, quiet);
    expect([life(t, 'bob')[0], zone(t, id)]).toEqual([life(s, 'bob')[0]! - 2, 'exile']);
  });
  it('Diseased Vermin: damage to an opponent it has hurt before, as many as its infection counters', () => {
    const g = play('Diseased Vermin');
    const id = field(g, 'Diseased Vermin');
    const s = upkeep(g);
    expect(life(s, 'bob')).toEqual([20]);
    const t = settle(declare(s, [id]), { ...calm, ...SHARE }, (x) => x.step === 'main2' && quiet(x));
    expect([counters(t, id, 'infection'), life(t, 'bob')[0]]).toEqual([1, 20 - size(t, id)[0]!]);
    const asked = { trigger_targets: { kind: 'trigger_targets', targets: [[player('bob')]] } as never };
    expect(life(upkeep(t, asked), 'bob')[0]).toBe(life(t, 'bob')[0]! - 1);
  });
  it('False Dawn: colored mana comes as white, and white pays for any color', () => {
    const g = play('False Dawn');
    const forest = field(g, 'Forest');
    const s = say(g, 'False Dawn').g;
    for (const c of ['W', 'U', 'B', 'R', 'G', 'C']) (s.players.alice!.pool as Record<string, number>)[c] = 0;
    const t = tap(s, 'alice', forest);
    expect(t.players.alice!.pool).toMatchObject({ W: 1, G: 0 });
    const [x, y] = [field(s, 'Forest'), field(s, 'Forest')];
    const bear = give(s, 'alice', 'Bear', 'hand');
    const u = settle(act(s, { ...casts(s, bear)[0]!, autoTap: true } as Action), calm, quiet);
    expect([zone(u, bear), [forest, x, y].filter((l) => u.objects[l]!.tapped).length]).toEqual(['battlefield', 2]);
    expect(tap(mine(s), 'alice', forest).players.alice!.pool).toMatchObject({ W: 0, G: 1 });
  });
  it('Break the Ice: a snow land, or one that could produce {C}; overloaded, all of them', () => {
    const SNOW = card('Snow Forest', 'Basic Snow Land — Forest', '', '({T}: Add {G}.)');
    const ROCK = card('Rock', 'Land', '', '{T}: Add {C}.');
    const g = play('Break the Ice', SNOW, ROCK);
    const [snow, rock, plain] = [field(g, 'Snow Forest', 'bob'), field(g, 'Rock', 'bob'), field(g, 'Forest', 'bob')];
    refused(() => say(g, 'Break the Ice', aim(plain)));
    expect(zone(say(g, 'Break the Ice', aim(snow)).g, snow)).toBe('graveyard');
    expect(zone(say(g, 'Break the Ice', aim(rock)).g, rock)).toBe('graveyard');
    const s = say(g, 'Break the Ice', { alt: 'overload' }).g;
    expect([snow, rock, plain].map((x) => zone(s, x))).toEqual(['graveyard', 'graveyard', 'battlefield']);
  });
});

describe('fighting', () => {
  it('Flowering Lumberknot: neither attacks nor blocks unless a creature with soulbond is paired with it', () => {
    const g = play('Flowering Lumberknot', 'Trusted Forcemage');
    const [id, titan] = [field(g, 'Flowering Lumberknot'), field(g, 'Titan', 'bob')];
    void titan;
    const open = (x: GameState) => settle(x, calm, (y) => y.pending?.kind === 'declare_attackers' || y.step === 'main2');
    expect(open(g).pending?.kind).toBeUndefined();
    const s = say(g, 'Trusted Forcemage', {}, { ...yes, choose_objects: these(id).choose_objects! }).g;
    expect([size(s, id), (open(s).pending as unknown as { attackers: string[] }).attackers]).toEqual([[6, 6], [id]]);
  });
  it('Dread Wight: paralyzed until the counter is gone, which {4} removes', () => {
    const g = play('Dread Wight');
    const [id, titan] = [field(g, 'Dread Wight'), field(g, 'Wall', 'bob')];
    const t = settle(blocking(g, [id], [[titan, id]]), { ...calm, ...SHARE }, (x) => x.step === 'main2' && quiet(x));
    expect([counters(t, titan, 'paralyzation'), t.objects[titan]!.tapped]).toEqual([1, true]);
    const u = later(t);
    expect(u.objects[titan]!.tapped).toBe(true);
    mana(u, 'bob');
    const v = useIts(u, titan, {}, {}, 'bob');
    expect(counters(v, titan, 'paralyzation')).toBe(0);
    expect(later(mine(v)).objects[titan]!.tapped).toBe(false);
  });
  it('Bone Shaman: what it deals damage to can’t be regenerated', () => {
    const TROLL = card('Troll', 'Creature — Troll', '{2}', '{0}: Regenerate this creature.', { power: '1', toughness: '1' });
    const g = play('Bone Shaman', TROLL);
    const [id, troll] = [field(g, 'Bone Shaman'), field(g, 'Troll', 'bob')];
    const fight = (x: GameState) => {
      const s = blocking(x, [id], [[troll, id]], SHARE);
      const his = s.priority === 'bob' ? s : act(s, { type: 'pass', player: 'alice' } as Action);
      const t = act(his, uses(his, troll, 'bob')[0]!);
      return zone(settle(t, { ...calm, ...SHARE }, (y) => y.step === 'main2'), troll);
    };
    expect(fight(g)).toBe('battlefield');
    mana(g);
    expect(fight(useIts(g, id))).toBe('graveyard');
  });
  it('Hipparion: {1} to block a creature with power 3 or greater', () => {
    const g = play('Hipparion');
    const [bear, titan, id] = [field(g, 'Bear'), field(g, 'Titan'), field(g, 'Hipparion', 'bob')];
    const blocked = (x: GameState, by: string) => blocking(x, [bear, titan], [[id, by]], yes);
    expect(blocked(g, bear).combat!.attackers[bear]!.blocked).toBe(true);
    expect(() => blocked(g, titan)).toThrow();
    give(g, 'bob', 'Forest', 'battlefield');
    const s = blocked(g, titan);
    expect(s.combat!.attackers[titan]!.blocked).toBe(true);
    expect(s.zones.battlefield.filter((x) => s.objects[x]!.controller === 'bob' && s.objects[x]!.tapped)).toHaveLength(1);
  });
  it('Heat Wave: no blue blockers, and a life for each other one', () => {
    const BLUE = beast('Fish', 'Fish', '{U}');
    const g = play('Heat Wave', BLUE);
    field(g, 'Heat Wave');
    const [a, b, fish, bear, titan] = [field(g, 'Bear'), field(g, 'Bear'), field(g, 'Fish', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob')];
    expect(() => blocking(g, [a], [[fish, a]])).toThrow();
    expect(life(blocking(g, [a, b], [[bear, a], [titan, b]]), 'bob')).toEqual([18]);
    g.players.bob!.life = 1;
    expect(() => blocking(g, [a, b], [[bear, a], [titan, b]])).toThrow(/can’t pay/);
  });
  it('Imprison: {1} or the Aura goes: no tapping it for anything, no fighting', () => {
    const g = play('Imprison', TIM);
    const tim = field(g, 'Tim', 'bob');
    const id = wear(g, 'Imprison', tim);
    mana(g);
    const his = act(g, { type: 'pass', player: 'alice' } as Action);
    const shot = (x: Kinds) => settle(act(his, { ...uses(his, tim, 'bob')[0]!, ...at('alice') } as Action), { ...calm, ...x }, quiet);
    const s = shot(yes);
    expect([life(s, 'alice')[0], zone(s, id)]).toEqual([20, 'battlefield']);
    const t = shot(no_);
    expect([life(t, 'alice')[0], zone(t, id)]).toEqual([19, 'graveyard']);
  });
  it('Imprison: taken out of combat, and what it alone had blocked is unblocked again', () => {
    const g = play('Imprison');
    const [bear, titan] = [field(g, 'Bear'), field(g, 'Titan', 'bob')];
    const id = wear(g, 'Imprison', titan);
    give(g, 'alice', 'Forest', 'battlefield');
    const s = settle(blocking(g, [bear], [[titan, bear]], yes), { ...calm, ...SHARE, ...yes }, (x) => x.step === 'main2');
    expect([life(s, 'bob')[0], zone(s, bear), zone(s, id), s.objects[titan]!.tapped]).toEqual([18, 'battlefield', 'battlefield', true]);
  });
});

describe('spells, piles and turns', () => {
  it('Bill Potts: a spell or an ability that targets only her, once each turn', () => {
    const PUMP = card('Pump', 'Artifact', '{2}', '{0}: Target creature gets +1/+1 until end of turn.');
    const g = play('Bill Potts', PUMP);
    const [id, pump, bear] = [field(g, 'Bill Potts'), field(g, 'Pump'), field(g, 'Bear')];
    const same: Kinds = { copy_targets: { kind: 'copy_targets' } as never };
    const s = say(g, 'Growth', aim(id), same).g;
    expect(size(s, id)).toEqual([8, 10]);
    expect(size(say(s, 'Growth', aim(id), same).g, id)).toEqual([11, 13]);
    expect(size(useIts(g, pump, aim(id), same), id)).toEqual([4, 6]);
    expect(size(say(g, 'Growth', aim(bear), same).g, bear)).toEqual([5, 5]);
  });
  it('Quantum Reduction: any time with teamwork, otherwise only when a sorcery could be cast', () => {
    const g = play('Quantum Reduction', 'Serra Angel');
    const [bear, angel] = [field(g, 'Bear'), field(g, 'Serra Angel', 'bob')];
    const id = give(g, 'alice', 'Quantum Reduction', 'hand');
    mana(g);
    const s = act(later(g), { type: 'pass', player: 'bob' } as Action);
    mana(s);
    const ways = casts(s, id) as unknown as { costs?: object }[];
    expect(ways.length).toBeGreaterThan(0);
    expect(ways.every((w) => JSON.stringify(w).includes('teamwork'))).toBe(true);
    const t = settle(act(s, { ...ways[0]!, ...aim(angel), autoTap: true } as unknown as Action), calm, quiet);
    expect([size(t, angel), has(t, angel, 'flying'), t.objects[bear]!.tapped]).toEqual([[-1, 4], false, true]);
  });
  it('Jötun Grunt: two cards from one graveyard for each age counter, or it goes', () => {
    const g = play('Jötun Grunt');
    const id = field(g, 'Jötun Grunt');
    const mineToo = [yard(g, 'Bear'), yard(g, 'Titan')];
    const his = [yard(g, 'Bear', 'bob'), yard(g, 'Titan', 'bob'), yard(g, 'Wall', 'bob')];
    const from = (who: string): Kinds => ({ ...yes, ...option((p) => p.options.find((o) => o === who) ?? p.options[0]!), choose_objects: every.choose_objects! });
    // (So that nobody discards down to seven.)
    for (const who of ['alice', 'bob']) g.zones.library[who]!.push(...g.zones.hand[who]!.splice(0).map((x) => ((g.objects[x]!.zone = 'library'), x)));
    const s = upkeep(g, from('Bob'));
    expect([counters(s, id, 'age'), s.zones.graveyard.bob!.length, s.zones.library.bob!.slice(-2)]).toEqual([1, 1, his.slice(0, 2)]);
    expect(mineToo.map((x) => zone(s, x))).toEqual(['graveyard', 'graveyard']);
    // Two age counters, and one pair left.
    const t = upkeep(s, from('Alice'));
    expect([zone(t, id), mineToo.map((x) => zone(t, x))]).toEqual(['graveyard', ['graveyard', 'graveyard']]);
  });
  it('Kylox’s Voltstrider: a spell from among the evidence, to the bottom of the library after', () => {
    const BIG = free('Big', 'Sorcery', 'You gain 4 life.');
    const SIX = card('Six', 'Sorcery', '{6}', 'You gain 6 life.');
    const g = play("Kylox's Voltstrider", BIG, SIX);
    const id = field(g, "Kylox's Voltstrider");
    const [six, big] = [yard(g, 'Six'), yard(g, 'Big')];
    const a = uses(g, id)[0]!;
    const s = settle(act(g, { ...a, costs: { ...(a as unknown as { costs?: object }).costs, exile: [six, big] } } as unknown as Action), calm, quiet);
    expect([zone(s, six), zone(s, big), now(s, id).types.includes('Creature')]).toEqual(['exile', 'exile', true]);
    const t = settle(declare(s, [id]), { ...calm, ...SHARE, ...yes, choose_objects: these(big).choose_objects! }, (x) => x.step === 'main2' && quiet(x));
    expect([life(t, 'alice')[0], zone(t, big), t.zones.library.alice!.at(-1)]).toEqual([24, 'library', big]);
  });
  it('Reflecting Mirror: X is twice the mana value, and only a spell aimed at you alone', () => {
    const SHOCK = card('Shock', 'Instant', '{1}{R}', 'Shock deals 2 damage to any target.');
    const g = play('Reflecting Mirror', SHOCK);
    const [id, bear] = [field(g, 'Reflecting Mirror'), field(g, 'Bear')];
    const aimed = (to: object) => {
      const s = act(g, { type: 'pass', player: 'alice' } as Action);
      const shock = give(s, 'bob', 'Shock', 'hand');
      mana(s, 'bob');
      const t = act(s, { type: 'cast', player: 'bob', object: shock, autoTap: true, ...to } as Action);
      return { t: t.priority === 'alice' ? t : act(t, { type: 'pass', player: 'bob' } as Action), shock };
    };
    const { t, shock } = aimed(at('alice'));
    mana(t);
    const turn = (x: number) => settle(act(t, { type: 'activate', player: 'alice', object: id, ability: 0, x, autoTap: true, ...aim(shock) } as unknown as Action), { ...calm, copy_targets: { kind: 'copy_targets', targets: [[player('bob')]] } as never }, quiet);
    const u = turn(4);
    expect(life(u, 'alice', 'bob')).toEqual([20, 18]);
    refused(() => turn(3));
    refused(() => turn(2));
    const other = aimed(aim(bear));
    mana(other.t);
    refused(() => act(other.t, { type: 'activate', player: 'alice', object: id, ability: 0, x: 4, autoTap: true, ...aim(other.shock) } as unknown as Action));
  });
  it('Thought Dissector: the first artifact among X cards, and it goes itself', () => {
    const ROCK = card('Rock', 'Artifact', '{2}', '{T}: Add {C}.');
    const g = play('Thought Dissector', ROCK);
    const id = field(g, 'Thought Dissector');
    const [a, b, rock] = onTop(g, 'bob', 'Bear', 'Titan', 'Rock');
    mana(g);
    const go = (x: number) => useIts(g, id, { x, ...at('bob') });
    const s = go(5);
    expect([a!, b!, rock!, id].map((x) => zone(s, x))).toEqual(['graveyard', 'graveyard', 'battlefield', 'graveyard']);
    expect(s.objects[rock!]!.controller).toBe('alice');
    const t = go(2);
    expect([a!, b!, rock!, id].map((x) => zone(t, x))).toEqual(['graveyard', 'graveyard', 'library', 'battlefield']);
  });
  it('Reap Intellect: up to X nonland cards, and every other of each name', () => {
    const g = play('Reap Intellect');
    const inHand = [give(g, 'bob', 'Bear', 'hand'), give(g, 'bob', 'Titan', 'hand')];
    const [top] = onTop(g, 'bob', 'Bear');
    const dead = yard(g, 'Bear', 'bob');
    const s = say(g, 'Reap Intellect', { x: 1, ...at('bob') }, { choose_objects: picks((p) => (p.candidates.includes(inHand[0]!) && p.max === 1 ? [inHand[0]!] : p.candidates)).choose_objects!, search: ((p: { candidates: string[]; count: number }) => ({ kind: 'search', objects: p.candidates.slice(0, p.count) })) as never }).g;
    expect([inHand[0]!, top!, dead].map((x) => zone(s, x))).toEqual(['exile', 'exile', 'exile']);
    expect(zone(s, inHand[1]!)).toBe('hand');
  });
  it('Mangara’s Tome: cards of the pile in place of draws', () => {
    const g = play('Mangara\'s Tome');
    onTop(g, 'alice', 'Bear', 'Titan', 'Wall', 'Bolt', 'Growth');
    const s = say(g, "Mangara's Tome", {}, { ...yes, search: ((p: { candidates: string[]; count: number }) => ({ kind: 'search', objects: p.candidates.slice(0, p.count) })) as never }).g;
    const id = s.zones.battlefield.find((x) => s.objects[x]!.card === "Mangara's Tome")!;
    expect(s.zones.exile).toHaveLength(5);
    mana(s);
    const t = useIts(s, id);
    const [n, left] = [hand(t), t.zones.library.alice!.length];
    const DRAW = say(t, 'Free Draw').g;
    expect([hand(DRAW), DRAW.zones.exile.length, DRAW.zones.library.alice!.length]).toEqual([n + 1, 4, left]);
    expect(say(DRAW, 'Free Draw').g.zones.library.alice).toHaveLength(left - 1);
  });
  it('Phyrexian Portal: an opponent makes the piles, you exile one and search the other', () => {
    const g = play('Phyrexian Portal');
    const id = field(g, 'Phyrexian Portal');
    const top = onTop(g, 'alice', 'Bear', 'Titan', 'Wall', 'Bolt', 'Growth', 'Zip', 'Bear', 'Titan', 'Wall', 'Bolt');
    mana(g);
    const n = hand(g);
    const s = useIts(g, id, at('bob'), {
      choose_objects: picks((p) => (p.player === 'bob' ? top.slice(0, 4) : p.candidates.slice(0, 1))).choose_objects!,
      ...option((p) => p.options[0]!),
    });
    const [exiled, kept] = [top.filter((x) => zone(s, x) === 'exile'), top.filter((x) => zone(s, x) === 'library')];
    expect([exiled.length, kept.length, hand(s)]).toEqual([4, 5, n + 1]);
  });
  it('Call to Arms: while the chosen color is the most common one and not tied', () => {
    const WHITE = beast('Knight', 'Knight', '{W}');
    const g = play('Call to Arms', WHITE, BEAR);
    const [knight, a] = [field(g, 'Knight'), field(g, 'Bear', 'bob')];
    const s = say(g, 'Call to Arms', {}, { as_enters: ((p: object) => ({ kind: 'as_enters', choice: JSON.stringify(p).includes('bob') ? 'bob' : 'G' })) as never }).g;
    const id = s.zones.battlefield.find((x) => s.objects[x]!.card === 'Call to Arms');
    expect([size(s, knight), zone(s, id!)]).toEqual([[3, 3], 'battlefield']);
    const t = dies(s, a);
    expect([size(t, knight), zone(t, id!)]).toEqual([[2, 2], 'graveyard']);
    field(s, 'Knight', 'bob');
    expect(zone(say(s, 'Zip').g, id!)).toBe('graveyard');
  });
  it('Captain Rex Nebula: a Vehicle with crew 2 that may crash', () => {
    const g = play('Captain Rex Nebula');
    const [, bear, pilot] = [field(g, 'Captain Rex Nebula'), field(g, 'Bear'), field(g, 'Titan')];
    const s = settle(g, { ...calm, trigger_targets: { kind: 'trigger_targets', targets: [[obj(bear)]] } as never }, (x) => x.step === 'beginning_of_combat' && quiet(x) && now(x, bear).subtypes.includes('Vehicle'));
    expect([now(s, bear).types, size(s, bear)]).toEqual([['Artifact'], [2, 2]]);
    const t = settle(act(s, { ...uses(s, bear)[0]!, costs: { crew: [pilot] } } as unknown as Action), calm, (x) => quiet(x) && !!x.objects[pilot]!.tapped);
    expect(now(t, bear).types).toContain('Creature');
    expect(now(mine(t), bear).types).toEqual(['Creature']);
  });
  it('Time Vault: a turn skipped untaps it, and an extra one taps it', () => {
    const g = play('Time Vault');
    const s = say(g, 'Time Vault').g;
    const id = s.zones.battlefield.find((x) => s.objects[x]!.card === 'Time Vault')!;
    expect(s.objects[id]!.tapped).toBe(true);
    const t = mine(s, no_);
    expect([t.turn, t.objects[id]!.tapped, uses(t, id).length]).toEqual([3, true, 0]);
    // Bob's turn, hers (skipped), bob's again.
    const u = until(until(s, 'bob', 'main1'), 'bob', 'end', yes);
    const v = settle(u, { ...calm, ...yes }, (x) => x.turn > u.turn && x.step === 'main1' && quiet(x));
    expect([v.active, v.objects[id]!.tapped]).toEqual(['bob', false]);
    const w = mine(v, no_);
    const x = useIts(w, id);
    const y = settle(x, { ...calm, ...no_ }, (z) => z.turn > x.turn && z.step === 'main1' && quiet(z));
    expect([y.active, y.turn, y.objects[id]!.tapped]).toEqual(['alice', x.turn + 1, true]);
  });
  it('Temple of Khonshu, Susan Foreman: no Dimensions and no planes here', () => {
    const g = play('Temple of Khonshu', 'Susan Foreman');
    const land = give(g, 'alice', 'Temple of Khonshu', 'hand');
    const s = act(g, { type: 'play_land', player: 'alice', object: land } as Action);
    expect(s.objects[land]!.tapped).toBe(true);
    const susan = field(s, 'Susan Foreman');
    const before = s.players.alice!.pool.G;
    expect(tap(s, 'alice', susan).players.alice!.pool.G).toBe(before + 1);
  });
});
