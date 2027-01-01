import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give } from './helpers.js';
import { lands, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at, card, counters, dies, game, has, obj, option, owner, refused, say, zones } from './saying.js';
import { attacking, beast, bob, casts, declare, ending, every, first, free, later, mine, no, none, now, picks, plus, these, upkeep, uses, yard } from './turns.js';
import { calm, field, hand, life, mana, pay, player, size, until, wear } from './scenes.js';

const alice = player('alice');
const carol = player('carol');
type Asked = { modes?: { min: number; max: number; none?: true; options: { text: string; prompts: { candidates: unknown[]; another?: true }[] }[] }; prompts: unknown[] };
/** These modes of a triggered ability, each with its targets. */
const choose = (modes: number[], ...targets: object[][]): Kinds => ({ trigger_targets: { kind: 'trigger_targets', modes, targets } as never });
/** The same, and what was asked. */
const heard = (into: Asked[], modes: number[], ...targets: object[][]): Kinds => ({ trigger_targets: ((p: unknown) => (into.push(p as Asked), { kind: 'trigger_targets', modes, targets })) as never });
/** A spell with these modes. */
const by = (modes: number[], ...targets: object[][]) => ({ modes, targets });
/** The first cards of the hand go. */
const TOSS: Kinds = { discard: (p, g) => ({ kind: 'discard', objects: g.zones.hand[p.player]!.slice(0, (p as unknown as { count: number }).count) }) as never };
const onto_ = (id: string): Kinds => ({ trigger_targets: { kind: 'trigger_targets', targets: [[obj(id)]] } as never });
const grave = (g: GameState, who = 'alice') => g.zones.graveyard[who]!.length;
const combat = (g: GameState, replies: Kinds = {}) => until(g, 'alice', 'declare_attackers', replies);

/** Bulleted choices (CR 700.2): grammar/modes.ts. */
describe('one at random', () => {
  it('Cult of Skaro: nobody is asked, and every one of them comes up', () => {
    const g = game(['Cult of Skaro']);
    mana(g);
    const cult = field(g, 'Cult of Skaro');
    const seen = new Set<string>();
    for (let seed = 1; seed < 40; seed++) {
      const x = structuredClone(g);
      (x as unknown as { rng: number }).rng = seed * 7919;
      const s = attacking(x, [cult], { trigger_targets: () => { throw new Error('asked'); } });
      const what = [counters(s, cult), hand(s) - hand(x), tokens(s, 'alice', 'Dalek Token').length, life(s, 'bob')[0]];
      seen.add(JSON.stringify(what));
    }
    expect([...seen].sort()).toEqual(['[0,0,0,16]', '[0,0,1,20]', '[0,2,0,20]', '[1,0,0,20]']);
  });

  it('Typhoid Mary: once you have discarded, it’s yours to say', () => {
    const g = game(['Typhoid Mary, Fractured', free('Toss', 'Sorcery', 'Discard a card.')]);
    mana(g);
    const mary = field(g, 'Typhoid Mary, Fractured');
    const asked: Asked[] = [];
    attacking(g, [mary], heard(asked, [2]));
    expect(asked.length).toBe(0);
    give(g, 'alice', 'Bear', 'hand');
    const s = attacking(say(g, 'Toss', {}, TOSS).g, [mary], heard(asked, [2]));
    expect([asked.length, life(s, 'alice', 'bob')]).toEqual([1, [22, 18]]);
  });

  it('Umaro, Summon: Magus Sisters: only a mode that could be chosen (CR 700.2b)', () => {
    const g = game(['Umaro, Raging Yeti', 'Summon: Magus Sisters', free('Sands', 'Artifact')]);
    mana(g);
    field(g, 'Umaro, Raging Yeti');
    const s = combat(g, { trigger_targets: (p) => ({ kind: 'trigger_targets', targets: (p as unknown as Asked).prompts.map(() => [bob]) }) as never });
    expect(s.step).toBe('declare_attackers');

    const seen = new Set<string>();
    for (let seed = 1; seed < 30; seed++) {
      const x = structuredClone(g);
      (x as unknown as { rng: number }).rng = seed * 104729;
      const made = say(x, 'Summon: Magus Sisters', {}, { trigger_targets: (p) => ({ kind: 'trigger_targets', targets: (p as unknown as { prompts: { candidates: object[] }[] }).prompts.map((q) => q.candidates.slice(0, 1)) }) as never });
      const at_ = Object.values(made.g.objects).filter((o) => o.zone === 'battlefield');
      seen.add([at_.some((o) => o.counters['+1/+1'] === 3), at_.some((o) => o.counters.shield === 1), life(made.g, 'alice')[0] === 23].join());
    }
    expect([...seen].sort()).toEqual(['false,false,false', 'false,true,true', 'true,false,false']);
  });

  it('Outlaws’ Merriment, Genku: "with those characteristics"', () => {
    const g = game(["Outlaws' Merriment", 'Genku, Future Shaper', free('Ruin', 'Instant', 'Destroy target enchantment.')]);
    mana(g);
    field(g, "Outlaws' Merriment");
    const names = new Set<string>();
    for (let seed = 1; seed < 25; seed++) {
      const x = structuredClone(g);
      (x as unknown as { rng: number }).rng = seed * 15485863;
      const s = upkeep(x, { ...calm, trigger_targets: { kind: 'trigger_targets', targets: [[bob]] } as never });
      const made = Object.values(s.objects).filter((o) => o.zone === 'battlefield' && s.cards[o.card]?.faces[0]?.typeLine.startsWith('Token'));
      expect(made.length).toBe(1);
      const id = made[0]!.id;
      names.add(`${now(s, id).subtypes.join(' ')} ${size(s, id).join('/')} ${now(s, id).colors.join('')} ${['trample', 'lifelink', 'haste'].filter((k) => has(s, id, k)).join()} ${life(s, 'bob')[0]}`);
    }
    expect([...names].sort()).toEqual(['Human Cleric 2/1 RW lifelink,haste 20', 'Human Rogue 1/2 RW haste 19', 'Human Warrior 3/1 RW trample,haste 20']);

    const h = game(['Genku, Future Shaper']);
    mana(h);
    field(h, 'Genku, Future Shaper');
    const [bear, ogre] = [field(h, 'Bear'), field(h, 'Ogre')];
    const fox = dies(h, bear, choose([0]));
    expect(tokens(fox, 'alice', 'Fox Token').map((x) => [size(fox, x), has(fox, x, 'vigilance')])).toEqual([[[2, 2], true]]);
    refused(() => dies(fox, ogre, choose([0])));
    expect(tokens(dies(fox, ogre, choose([2])), 'alice', 'Rat Token').length).toBe(1);
  });
});

describe('each mode another player, or "you may choose two"', () => {
  it('Shadrix Silverquill: two or none, and never the same player twice', () => {
    const g = game(['Shadrix Silverquill'], { players: 3 });
    const shadrix = field(g, 'Shadrix Silverquill');
    const bear = field(g, 'Bear', 'bob');
    const asked: Asked[] = [];
    const s = combat(g, heard(asked, [0, 2], [alice], [bob]));
    expect([asked[0]!.modes!.min, asked[0]!.modes!.max, asked[0]!.modes!.none]).toEqual([2, 2, true]);
    expect([tokens(s, 'alice', 'Inkling Token').length, counters(s, bear), counters(s, shadrix)]).toEqual([1, 1, 0]);
    refused(() => combat(g, choose([0, 2], [bob], [bob])));
    refused(() => combat(g, choose([0], [bob])));
    const nothing = combat(g, choose([]));
    expect([tokens(nothing, 'alice', 'Inkling Token').length, counters(nothing, bear), nothing.step]).toEqual([0, 0, 'declare_attackers']);
    const drew = combat(g, choose([0, 1], [alice], [carol]));
    expect([hand(drew, 'carol') - hand(g, 'carol'), life(drew, 'carol')]).toEqual([1, [19]]);
  });

  it('Balor, Vindictive Lich: no more modes than there are opponents', () => {
    const two = game(['Balor', 'Vindictive Lich']);
    mana(two);
    const three = game(['Balor', 'Vindictive Lich', free('Orb', 'Artifact')], { players: 3 });
    mana(three);
    const asked: Asked[] = [];
    const [balor, lich] = [field(two, 'Balor'), field(two, 'Vindictive Lich')];
    const burned = attacking(two, [balor], heard(asked, [2], [bob]));
    expect([asked[0]!.modes!.max, life(burned, 'bob')]).toEqual([1, [20 - hand(two, 'bob')]]);
    expect(life(dies(two, lich, choose([2], [bob])), 'bob')).toEqual([15]);

    const [b3, l3, orb] = [field(three, 'Balor'), field(three, 'Vindictive Lich'), field(three, 'Orb', 'bob')];
    const s = attacking(three, [b3], choose([1, 2], [bob], [carol]));
    expect([zone(s, orb), life(s, 'carol')]).toEqual(['graveyard', [20 - hand(three, 'carol')]]);
    refused(() => attacking(three, [b3], choose([1, 2], [bob], [bob])));
    const over = dies(three, l3, { ...choose([1, 2], [carol], [bob]), ...TOSS });
    expect([hand(three, 'carol') - hand(over, 'carol'), life(over, 'bob')]).toEqual([2, [15]]);
    const drawn = dies(three, b3, choose([0], [bob]));
    expect([hand(drawn, 'bob') - hand(three, 'bob'), grave(drawn, 'bob')]).toEqual([0, 3]);
  });

  it('Splinter & Leo, Donnie & April, Mikey & Mona, Casey & Raph', () => {
    const g = game(['Splinter & Leo, Father & Son', 'Donnie & April, Adorkable Duo', 'Mikey & Mona, Mutant Sitters', 'Casey & Raph, Hotheads']);
    mana(g);
    const [mine_, his] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    const one = say(g, 'Splinter & Leo, Father & Son', {}, choose([0, 1], [bob], [alice]));
    expect([tokens(one.g, 'bob', 'Mutant Token').length, counters(one.g, mine_), counters(one.g, one.id)]).toEqual([1, 1, 0]);
    refused(() => say(g, 'Splinter & Leo, Father & Son', {}, choose([0, 1], [alice], [alice])));

    const back = yard(g, 'Pain', 'bob');
    const two = say(g, 'Donnie & April, Adorkable Duo', {}, { ...choose([0, 1], [alice], [bob]), ...these(back) });
    expect(zone(two.g, back)).toBe('hand');

    const dead = yard(g, 'Bear');
    const three = say(g, 'Mikey & Mona, Mutant Sitters', {}, { ...choose([0, 1], [bob], [alice]), ...these(his, dead) });
    expect([counters(three.g, his), zone(three.g, dead)]).toEqual([2, 'hand']);

    const [top] = onTop(g, 'bob', 'Ogre');
    const four = say(g, 'Casey & Raph, Hotheads', {}, choose([0, 1], [bob], [alice]));
    expect([zone(four.g, top!), tokens(four.g, 'alice', 'Treasure').length, casts(four.g, top!).length]).toEqual(['exile', 2, 0]);
    const his_ = later(four.g);
    expect(casts(his_, top!, 'bob').length).toBeGreaterThan(0);
    const cast = settle(act(his_, casts(his_, top!, 'bob')[0]!));
    expect(zone(cast, top!)).toBe('battlefield');
    expect(casts(later(until(his_, 'bob', 'end')), top!, 'bob')).toEqual([]);
  });
});

describe('how many, as it goes on the stack', () => {
  it('SOLDIER Military Program, Disciple of Perdition, Captain James T. Kirk, Prophetic Titan, Depth Defiler', () => {
    const g = game(['SOLDIER Military Program', 'Disciple of Perdition', 'Captain James T. Kirk', 'Prophetic Titan', 'Depth Defiler', beast('Trooper', 'Soldier')]);
    mana(g);
    field(g, 'SOLDIER Military Program');
    const [a, b] = [field(g, 'Trooper'), field(g, 'Trooper')];
    const asked: Asked[] = [];
    const one = combat(g, { ...heard(asked, [1]), ...these(a, b) });
    expect([asked[0]!.modes!.max, counters(one, a), counters(one, b)]).toEqual([1, 1, 1]);
    refused(() => combat(g, { ...choose([0, 1]), ...these(a) }));
    const led = structuredClone(g);
    led.objects[field(led, 'Bear')]!.commander = true;
    const both = combat(led, { ...choose([0, 1]), ...these(a) });
    expect([tokens(both, 'alice', 'Soldier Token').length, counters(both, a), counters(both, b)]).toEqual([1, 1, 0]);

    const disciple = field(g, 'Disciple of Perdition');
    yard(g, 'Bear', 'bob');
    refused(() => dies(g, disciple, choose([0, 1], [bob])));
    expect(life(dies(g, disciple, choose([0])), 'alice', 'bob')).toEqual([19, 20]);
    const at13 = structuredClone(g);
    at13.players.alice!.life = 13;
    const all = dies(at13, disciple, choose([0, 1], [bob]));
    expect([life(all, 'alice', 'bob'), grave(all, 'bob')]).toEqual([[12, 19], 0]);

    const kirk = say(g, 'Captain James T. Kirk', {}, choose([1]));
    expect(tokens(kirk.g, 'alice', 'Officer Token').length).toBe(1);
    refused(() => say(g, 'Captain James T. Kirk', {}, choose([1, 2])));
    const empty = structuredClone(g);
    empty.zones.hand.alice = [];
    const more = say(empty, 'Captain James T. Kirk', {}, choose([1, 2]));
    expect([tokens(more.g, 'alice', 'Officer Token').length, size(more.g, more.id)]).toEqual([1, [3, 2]]);

    refused(() => say(g, 'Prophetic Titan', {}, { ...choose([0, 1], [bob]), ...first }));
    const rich = structuredClone(g);
    for (const n of ['Bear', 'Forest', 'Pain', 'Trooper']) yard(rich, n);
    const kinds = new Set(rich.zones.graveyard.alice!.flatMap((x) => now(rich, x).types));
    if (kinds.size < 4) for (const [n, t] of [['Orb', 'Artifact']] as const) rich.cards[n] = free(n, t);
    if (kinds.size < 4) yard(rich, 'Orb');
    const titan = say(rich, 'Prophetic Titan', {}, { ...heard(asked, [0, 1], [bob]), ...first });
    expect([asked.at(-1)!.modes!.min, life(titan.g, 'bob'), hand(titan.g) - hand(rich) + 1]).toEqual([2, [16], 1]);

    const foe = field(g, 'Ogre', 'bob');
    expect(zone(say(g, 'Depth Defiler', {}, choose([0], [obj(foe)])).g, foe)).toBe('hand');
    const kicked = say(g, 'Depth Defiler', { kicked: true }, { ...choose([0, 1], [obj(foe)], [alice]), ...TOSS });
    expect([zone(kicked.g, foe), grave(kicked.g)]).toEqual(['hand', grave(g) + 1]);
  });

  it('Bumi, The Ruinous Wrecking Crew: up to as many as that', () => {
    const g = game(['Bumi, King of Three Trials', 'The Ruinous Wrecking Crew', free('Study', 'Sorcery — Lesson')]);
    mana(g);
    const asked: Asked[] = [];
    const none_ = say(g, 'Bumi, King of Three Trials', {}, heard(asked, [0]));
    expect([asked.length, counters(none_.g, none_.id)]).toEqual([0, 0]);
    yard(g, 'Study');
    yard(g, 'Study');
    const land = field(g, 'Forest');
    const bumi = say(g, 'Bumi, King of Three Trials', {}, heard(asked, [0, 2], [obj(land)]));
    expect([asked[0]!.modes!.min, asked[0]!.modes!.max, counters(bumi.g, bumi.id), size(bumi.g, land)]).toEqual([0, 2, 3, [3, 3]]);
    refused(() => say(g, 'Bumi, King of Three Trials', {}, choose([0, 1, 2], [alice], [obj(land)])));

    const crew = say(g, 'The Ruinous Wrecking Crew', { x: 1 }, heard(asked, [1], [bob]));
    expect([asked.at(-1)!.modes!.max, life(crew.g, 'bob'), counters(crew.g, crew.id)]).toEqual([1, [18], 1]);
    refused(() => say(g, 'The Ruinous Wrecking Crew', { x: 1 }, choose([1, 3], [bob])));
  });

  it('Tranquil Frillback, Hawkeye: up to three times, and as many modes', () => {
    const g = game(['Tranquil Frillback', 'Hawkeye, Master Marksman', free('Orb', 'Artifact')]);
    mana(g);
    const orb = field(g, 'Orb', 'bob');
    const asked: Asked[] = [];
    const times = (x: number): Kinds => ({ pay: { kind: 'pay', pay: true, x } as never });
    const two = say(g, 'Tranquil Frillback', {}, { ...times(2), ...heard(asked, [0, 2], [obj(orb)]) });
    expect([asked[0]!.modes!.max, zone(two.g, orb), life(two.g, 'alice')]).toEqual([2, 'graveyard', [24]]);
    refused(() => say(g, 'Tranquil Frillback', {}, { ...times(4), ...choose([2]) }));
    const not = say(g, 'Tranquil Frillback', {}, { ...pay(false), ...heard(asked, [2]) });
    expect([asked.length, life(not.g, 'alice')]).toEqual([1, [20]]);

    const hawk = field(g, 'Hawkeye, Master Marksman');
    lands(g, 'alice', 3);
    const shot = attacking(g, [hawk], { ...times(1), ...choose([1], [bob]) });
    expect(life(shot, 'bob')).toEqual([18]);
  });
});

describe('"when you do, choose one"', () => {
  it('Caesar, Hylda, Gorbag, Voltstorm Angel: only once it is done', () => {
    const g = game(["Caesar, Legion's Emperor", 'Hylda of the Icy Crown', 'Gorbag of Minas Morgul', 'Voltstorm Angel', beast('Gob', 'Goblin'), free('Chill', 'Instant', 'Tap target creature.')]);
    mana(g);
    const [caesar, bear, foe] = [field(g, "Caesar, Legion's Emperor"), field(g, 'Bear'), field(g, 'Ogre', 'bob')];
    const s = attacking(g, [caesar], { ...yes, ...these(bear), ...choose([0, 2], [bob]) });
    expect([zone(s, bear), tokens(s, 'alice', 'Soldier Token').map((x) => [s.objects[x]!.tapped, Boolean(s.combat!.attackers[x])]), life(s, 'bob')]).toEqual(['graveyard', [[true, true], [true, true]], [18]]);
    const asked: Asked[] = [];
    attacking(g, [caesar], { ...no, ...heard(asked, [0, 1]) });
    expect(asked.length).toBe(0);
    refused(() => attacking(g, [caesar], { ...yes, ...these(bear), ...choose([1]) }));

    const h = structuredClone(g);
    field(h, 'Hylda of the Icy Crown');
    lands(h, 'alice', 3);
    const iced = say(h, 'Chill', aim(foe), { ...pay(true), ...choose([1]) }).g;
    expect([counters(iced, bear), counters(iced, caesar)]).toEqual([1, 1]);
    expect(counters(say(h, 'Chill', aim(foe), { ...pay(false), ...choose([1]) }).g, bear)).toBe(0);
    expect(counters(say(h, 'Chill', aim(bear), { ...pay(true), ...choose([1]) }).g, caesar)).toBe(0);

    const q = structuredClone(g);
    field(q, 'Gorbag of Minas Morgul');
    const gob = field(q, 'Gob');
    const hit = until(attacking(q, [gob], no), 'alice', 'main2', { ...yes, ...choose([1]) });
    expect([zone(hit, gob), tokens(hit, 'alice', 'Treasure').length]).toEqual(['graveyard', 1]);

    const angel = say(g, 'Voltstorm Angel');
    const stormy = combat(angel.g, { ...pay(true), ...choose([0]) });
    expect([has(stormy, angel.id, 'vigilance'), has(stormy, angel.id, 'lifelink'), size(stormy, bear)]).toEqual([true, true, [2, 2]]);
    const shared = combat(angel.g, { ...pay(true), ...choose([1]) });
    expect([has(shared, angel.id, 'lifelink'), size(shared, bear), size(shared, angel.id)]).toEqual([false, [3, 3], size(angel.g, angel.id)]);
  });

  it('Cemetery Desecrator, Immard: the card exiled, the counter removed', () => {
    const g = game(['Cemetery Desecrator', 'Immard, the Stormcleaver', beast('Titan', 'Giant', '{5}'), beast('Hulk', 'Giant', '{9}', { power: '9', toughness: '9' })]);
    mana(g);
    const [dead, foe, loaded] = [yard(g, 'Titan', 'bob'), field(g, 'Hulk', 'bob'), field(g, 'Bear', 'bob')];
    plus(g, loaded, 3);
    plus(g, loaded, 1, 'charge');
    const s = say(g, 'Cemetery Desecrator', {}, { ...these(dead), ...choose([1], [obj(foe)]) });
    expect([zone(s.g, dead), size(s.g, foe)]).toEqual(['exile', [4, 4]]);
    const kinds: Kinds = option((p) => p.options.find((o) => /charge/.test(o)) ?? p.options[0]!);
    const off = say(g, 'Cemetery Desecrator', {}, { ...these(dead), ...choose([0], [obj(loaded)]), ...kinds });
    expect([counters(off.g, loaded), counters(off.g, loaded, 'charge')]).toEqual([0, 0]);
    const none_ = game(['Cemetery Desecrator']);
    mana(none_);
    const asked: Asked[] = [];
    say(none_, 'Cemetery Desecrator', {}, heard(asked, [0]));
    expect(asked.length).toBe(0);
    const twice = dies(g, field(g, 'Cemetery Desecrator'), { ...these(dead), ...choose([1], [obj(foe)]) });
    expect(zone(twice, dead)).toBe('exile');

    const immard = say(g, 'Immard, the Stormcleaver', {}, option((p) => p.options[0]!));
    expect(counters(immard.g, immard.id, 'charge')).toBe(1);
    const ready = mine(immard.g);
    const struck = attacking(ready, [immard.id], { ...option((p) => p.options[1]!), ...choose([0], [bob]) });
    expect([counters(struck, immard.id, 'charge'), life(struck, 'bob')]).toEqual([0, [16]]);
    const dry = attacking(struck.combat ? mine(struck) : struck, [immard.id], { ...option((p) => p.options[1]!), ...heard(asked, [0], [bob]) });
    expect([asked.length, counters(dry, immard.id, 'charge')]).toEqual([0, 0]);
  });

  it('Slight Malfunction: as many as were rolled', () => {
    const g = game(['Slight Malfunction', free('Orb', 'Artifact')]);
    mana(g);
    const foes = ['Bear', 'Bear', 'Bear', 'Bear', 'Bear', 'Bear', 'Bear'].map((n) => field(g, n, 'bob'));
    const orb = field(g, 'Orb');
    expect(zone(say(g, 'Slight Malfunction', by([0], [obj(orb)])).g, orb)).toBe('graveyard');
    const seen = new Set<string>();
    for (let seed = 1; seed < 30; seed++) {
      const x = structuredClone(g);
      (x as unknown as { rng: number }).rng = seed * 32452843;
      let most = 0;
      const s = say(x, 'Slight Malfunction', by([1]), {
        trigger_targets: ((p: { prompts: { count: number; candidates: object[] }[] }) => ((most = p.prompts[0]!.count), { kind: 'trigger_targets', targets: [p.prompts[0]!.candidates.slice(0, most)] })) as never,
      }).g;
      expect(foes.filter((f) => s.objects[f]!.damage === 1).length).toBe(most);
      seen.add(String(most));
    }
    expect([...seen].sort()).toEqual(['1', '2', '3', '4', '5', '6']);
  });
});

describe('what bullets say', () => {
  it('Verdant Command: a loyalty ability, and no other (CR 606.1)', () => {
    const g = game(['Verdant Command', free('Walker', 'Legendary Planeswalker — Jace', '+1: Draw a card.\n{1}: You gain 1 life.', { loyalty: '3' })]);
    mana(g);
    mana(g, 'bob');
    const jace = field(g, 'Walker');
    const [up, gain] = [uses(g, jace).find((a) => /Draw/.test(JSON.stringify(g.cards.Walker!.faces[0]!.abilities[(a as { ability: number }).ability]))), uses(g, jace).find((a) => /gain/.test(JSON.stringify(g.cards.Walker!.faces[0]!.abilities[(a as { ability: number }).ability])))];
    const s = act(g, up!);
    const entry = (x: GameState) => ({ kind: 'ability', entry: (x.stack[0] as { id: string }).id });
    const bobs = act(s, { type: 'pass', player: 'alice' } as never);
    const off = say(bobs, 'Verdant Command', by([1, 3], [entry(s)], [bob]), {}, 'hand', 'bob').g;
    expect([off.stack.length, life(off, 'bob'), hand(settle(off)) - hand(g)]).toEqual([0, [23], 0]);
    const t = act(act(g, { ...gain!, autoTap: true } as never), { type: 'pass', player: 'alice' } as never);
    refused(() => say(t, 'Verdant Command', by([1, 3], [entry(t)], [bob]), {}, 'hand', 'bob'));
  });

  it('Getaway Glamer, Szat’s Will: the greatest power, ties and all', () => {
    const g = game(['Getaway Glamer', "Szat's Will"], { players: 3 });
    mana(g);
    const [bear, giant, twin, small] = [field(g, 'Bear', 'bob'), field(g, 'Giant', 'bob'), field(g, 'Giant', 'carol'), field(g, 'Bear', 'carol')];
    expect(zone(say(g, 'Getaway Glamer', by([1], [obj(giant)])).g, giant)).toBe('graveyard');
    expect(zone(say(g, 'Getaway Glamer', by([1], [obj(bear)])).g, bear)).toBe('battlefield');
    const s = say(g, "Szat's Will", by([0]), these(twin, giant)).g;
    expect(zones(s, bear, giant, twin, small)).toEqual(['battlefield', 'graveyard', 'graveyard', 'battlefield']);
  });

  it('Erebos’s Intervention, Thassa’s Intervention, Confront the Past: twice X', () => {
    const g = game(["Erebos's Intervention", "Thassa's Intervention", 'Confront the Past', free('Walker', 'Legendary Planeswalker — Jace', '', { loyalty: '7' })]);
    mana(g);
    const dead = ['Bear', 'Ogre', 'Forest', 'Pain'].map((n) => yard(g, n, 'bob'));
    const s = say(g, "Erebos's Intervention", { x: 2, ...by([1], dead.map(obj)) }).g;
    expect(zones(s, ...dead)).toEqual(['exile', 'exile', 'exile', 'exile']);
    refused(() => say(g, "Erebos's Intervention", { x: 1, ...by([1], dead.map(obj)) }));

    const jace = field(g, 'Walker', 'bob');
    g.objects[jace]!.counters.loyalty = 7;
    expect(counters(say(g, 'Confront the Past', { x: 2, ...by([1], [obj(jace)]) }).g, jace, 'loyalty')).toBe(3);

    const bear = give(g, 'alice', 'Bear', 'hand');
    const cast = act(g, casts(g, bear)[0]!);
    const spell = (cast.stack[0] as { object: string }).object;
    const asked: string[] = [];
    const countered = say(cast, "Thassa's Intervention", { x: 3, ...by([1], [obj(spell)]) }, { pay: ((p: { cost: string }) => (asked.push(p.cost), { kind: 'pay', pay: false })) as never }).g;
    expect([asked, zone(countered, bear)]).toEqual([['{6}'], 'graveyard']);
  });

  it('Unbury, Raise the Draugr, Return from Extinction: two that share a type', () => {
    const names = ['Unbury', 'Raise the Draugr', 'Return from Extinction'];
    const g = game([...names, beast('Sheep', 'Sheep'), beast('Wolf', 'Wolf'), beast('Pack', 'Wolf')]);
    mana(g);
    const [sheep, wolf, pack] = ['Sheep', 'Wolf', 'Pack'].map((n) => yard(g, n));
    for (const n of names) {
      expect(zones(say(g, n, by([1], [obj(wolf!), obj(pack!)])).g, wolf!, pack!)).toEqual(['hand', 'hand']);
      refused(() => say(g, n, by([1], [obj(wolf!), obj(sheep!)])));
      expect(zone(say(g, n, by([0], [obj(sheep!)])).g, sheep!)).toBe('hand');
    }
  });

  it('Vannifar, What Must Be Done, Choreographed Sparks', () => {
    const g = game(['Vannifar, Evolved Enigma', 'What Must Be Done', 'Choreographed Sparks', free('Relic', 'Artifact'), free('Golem', 'Artifact Creature — Golem', '', { power: '2', toughness: '2' })]);
    mana(g);
    field(g, 'Vannifar, Evolved Enigma');
    const held = give(g, 'alice', 'Ogre', 'hand');
    const s = combat(g, { ...choose([0]), ...these(held) });
    expect([zone(s, held), size(s, held), has(s, held, 'ward'), s.objects[held]!.faceDown !== undefined]).toEqual(['battlefield', [2, 2], true, true]);

    const [relic, golem, bear] = [yard(g, 'Relic'), yard(g, 'Golem'), yard(g, 'Bear')];
    const back = say(g, 'What Must Be Done', by([1], [obj(golem)])).g;
    expect([zone(back, golem), counters(back, golem)]).toEqual(['battlefield', 2]);
    const plain = say(g, 'What Must Be Done', by([1], [obj(relic)])).g;
    expect([zone(plain, relic), counters(plain, relic)]).toEqual(['battlefield', 0]);
    refused(() => say(g, 'What Must Be Done', by([1], [obj(bear)])));

    const cub = give(g, 'alice', 'Bear', 'hand');
    const cast = act(g, casts(g, cub)[0]!);
    const two = settle(say(cast, 'Choreographed Sparks', by([1], [obj((cast.stack[0] as { object: string }).object)])).g);
    const bears = Object.values(two.objects).filter((o) => o.zone === 'battlefield' && o.controller === 'alice' && now(two, o.id).name === 'Bear');
    expect(bears.map((o) => has(two, o.id, 'haste')).sort()).toEqual([false, true]);
    const copy = bears.find((o) => o.id !== cub)!.id;
    const over = until(ending(two, choose([1])), 'bob', 'main1', calm);
    expect([zone(over, cub), zone(over, copy)]).toEqual(['battlefield', undefined]);
  });

  it('Rankle and Torbran, Dimir Charm, You Look Upon… and the rest that do damage', () => {
    const g = game(['Rankle and Torbran', 'Dimir Charm', 'Splatter Technique', "Megaton's Fate", 'Choose Your Weapon', 'Encounter the Unknown', "Klauth's Will", 'You Hear Something on Watch', 'Set Phasers to . . .', free('Crow', 'Creature — Bird', 'Flying', { power: '1', toughness: '1' }), free('Bolt', 'Instant', 'Bolt deals 3 damage to any target.')]);
    mana(g);
    mana(g, 'bob');
    const [torbran, crow, giant] = [field(g, 'Rankle and Torbran'), field(g, 'Crow', 'bob'), field(g, 'Giant', 'bob')];
    const hit = until(attacking(g, [torbran], { ...choose([2]) }), 'alice', 'main2', choose([2]));
    expect(life(say(hit, 'Bolt', at('bob')).g, 'bob')[0]! - life(hit, 'bob')[0]!).toBe(-5);
    expect(say(hit, 'Bolt', aim(giant)).g.objects[giant]!.damage).toBe(3);

    const [a, b, c] = onTop(g, 'bob', 'Bear', 'Ogre', 'Forest');
    const charm = say(g, 'Dimir Charm', by([2], [bob]), these(b!)).g;
    expect([zones(charm, a!, b!, c!), charm.zones.library.bob![0]]).toEqual([['graveyard', 'library', 'graveyard'], b]);

    expect(zones(say(g, 'Splatter Technique', by([1])).g, crow, giant, torbran)).toEqual(['graveyard', 'battlefield', 'graveyard']);
    const boom = say(g, "Megaton's Fate", by([1])).g;
    expect([zone(boom, giant), boom.players.bob!.counters?.rad, boom.players.alice!.counters?.rad]).toEqual(['graveyard', 4, 4]);
    expect(zone(say(g, 'Choose Your Weapon', by([1], [obj(crow)])).g, crow)).toBe('graveyard');
    refused(() => say(g, 'Choose Your Weapon', by([1], [obj(giant)])));
    expect(life(say(g, 'Encounter the Unknown', by([1])).g, 'alice', 'bob')).toEqual([18, 18]);
    const will = say(g, "Klauth's Will", { x: 2, ...by([0]) }).g;
    expect([will.objects[giant]!.damage, will.objects[crow]!.damage]).toEqual([2, 0]);
    const ready = act(declare(g, [torbran]), { type: 'pass', player: 'alice' } as never);
    mana(ready, 'bob');
    expect(zone(say(ready, 'You Hear Something on Watch', by([1], [obj(torbran)]), {}, 'hand', 'bob').g, torbran)).toBe('graveyard');
    expect(say(ready, 'Set Phasers to . . .', by([1], [obj(torbran)]), {}, 'hand', 'bob').g.objects[torbran]!.damage).toBe(3);
    refused(() => say(g, 'Set Phasers to . . .', by([1], [obj(giant)])));
  });
});

describe('what more bullets say', () => {
  it('Fury Charm, Timecrafting, Shivan Sand-Mage, Timebender, Dust of Moments: a suspended card too (CR 702.62b)', () => {
    const g = game(['Fury Charm', 'Timecrafting', 'Shivan Sand-Mage', 'Timebender', 'Dust of Moments', free('Rift', 'Enchantment', 'Vanishing 5')]);
    mana(g);
    const rift = field(g, 'Rift');
    plus(g, rift, 5, 'time');
    const waiting = give(g, 'alice', 'Shivan Sand-Mage', 'exile');
    Object.assign(g.objects[waiting]!, { suspended: true });
    plus(g, waiting, 4, 'time');
    const bear = field(g, 'Bear');
    const time = (x: GameState) => [rift, waiting].map((id) => counters(x, id, 'time'));
    expect(time(say(g, 'Fury Charm', by([2], [obj(rift)])).g)).toEqual([3, 4]);
    expect(time(say(g, 'Fury Charm', by([2], [obj(waiting)])).g)).toEqual([5, 2]);
    expect(time(say(g, 'Timecrafting', { x: 3, ...by([1], [obj(waiting)]) }).g)).toEqual([5, 7]);
    refused(() => say(g, 'Timecrafting', { x: 3, ...by([1], [obj(bear)]) }));
    expect(time(say(g, 'Shivan Sand-Mage', {}, choose([1], [obj(rift)])).g)).toEqual([7, 4]);
    expect(time(say(g, 'Dust of Moments', by([0])).g)).toEqual([3, 2]);
    expect(time(say(g, 'Dust of Moments', by([1])).g)).toEqual([7, 6]);
    // The last one goes: it is cast (CR 702.62a).
    const out = say(g, 'Timecrafting', { x: 4, ...by([0], [obj(waiting)]) }, { ...yes, ...choose([1], [obj(rift)]) }).g;
    expect(zone(out, waiting)).toBe('battlefield');

    const down = field(g, 'Timebender');
    Object.assign(g.objects[down]!, { faceDown: true });
    lands(g, 'alice', 1, 'Island');
    const up = settle(act(g, { type: 'turn_face_up', player: 'alice', object: down, autoTap: true } as never), choose([0], [obj(rift)]));
    expect(time(up)).toEqual([3, 4]);
  });

  it('Mishra’s Command, Sunder the Gateway, Grub’s Command, Plunge into Darkness, Rise of the Deathbringer', () => {
    const g = game(["Mishra's Command", 'Sunder the Gateway', "Grub's Command", 'Plunge into Darkness', 'Rise of the Deathbringer', beast('Gob', 'Goblin')]);
    mana(g);
    const bear = field(g, 'Bear', 'bob');
    for (const n of ['Bear', 'Ogre', 'Forest']) give(g, 'bob', n, 'hand');
    const held = hand(g, 'bob');
    const s = say(g, "Mishra's Command", { x: 2, ...by([0, 1], [bob], [obj(bear)]) }, { ...every, ...TOSS, ...yes }).g;
    expect([hand(s, 'bob'), grave(s, 'bob'), zone(s, bear)]).toEqual([held, 3, 'graveyard']);

    const made = say(g, 'Sunder the Gateway', by([1]), first).g;
    const [egg] = Object.values(made.objects).filter((o) => o.zone === 'battlefield' && o.controller === 'alice');
    expect([now(made, egg!.id).types, size(made, egg!.id)]).toEqual([['Artifact', 'Creature'], [2, 2]]);

    const top = onTop(g, 'alice', 'Gob', 'Bear', 'Gob', 'Forest', 'Pain', 'Ogre');
    const grubs = say(g, "Grub's Command", by([1, 3], [bob], [alice])).g;
    expect(zones(grubs, ...top)).toEqual(['hand', 'graveyard', 'hand', 'graveyard', 'graveyard', 'library']);

    const plunge = say(g, 'Plunge into Darkness', by([1]), { pay: { kind: 'pay', pay: true, x: 3 } as never, ...these(top[2]!) }).g;
    expect([life(plunge, 'alice'), zones(plunge, ...top)]).toEqual([[17], ['exile', 'exile', 'hand', 'library', 'library', 'library']]);

    field(g, 'Giant');
    const n = size(g, field(g, 'Giant'))[0]!;
    const rise = say(g, 'Rise of the Deathbringer', by([0])).g;
    expect([hand(rise) - hand(g) + 1, life(rise, 'alice')]).toEqual([n + 0, [20 - n]]);
  });

  it('Survivor’s Med Kit, Leeches, Mister Hyde, Auditore Ambush', () => {
    const g = game(["Survivor's Med Kit", 'Leeches', 'Mister Hyde, Monster Within', 'Auditore Ambush', free('Ezio, Blade of Vengeance', 'Legendary Creature — Human', '', { power: '1', toughness: '1' })]);
    mana(g);
    const kit = field(g, "Survivor's Med Kit");
    Object.assign((g.players.bob!.counters ??= {}), { rad: 3, energy: 2 });
    (g.players.bob as unknown as { poison: number }).poison = 4;
    const s = activate(g, kit, /Choose one/, by([2], [bob]));
    expect([s.players.bob!.counters, (s.players.bob as unknown as { poison: number }).poison, zone(s, kit)]).toEqual([{ energy: 2, rad: 0 }, 4, 'graveyard']);
    const bled = say(g, 'Leeches', at('bob')).g;
    expect([life(bled, 'bob'), (bled.players.bob as unknown as { poison?: number }).poison ?? 0, bled.players.bob!.counters?.rad]).toEqual([[16], 0, 3]);

    const hyde = field(g, 'Mister Hyde, Monster Within');
    const bear = field(g, 'Bear');
    const bare = upkeep(g, { ...calm, ...choose([1]), ...first });
    plus(g, bear, 1);
    const fed = upkeep(g, { ...calm, ...choose([1]), ...first });
    expect([hand(fed) - hand(bare), counters(fed, bear)]).toEqual([1, 0]);
    expect(counters(upkeep(g, { ...calm, ...choose([0]) }), hyde)).toBe(1);

    const ezio = yard(g, 'Ezio, Blade of Vengeance', 'bob');
    const found: Kinds = { search: (p) => ({ kind: 'search', objects: (p as unknown as { candidates: string[] }).candidates.filter((x) => x === ezio) }) as never, ...yes, ...these(ezio) };
    expect(zone(say(g, 'Auditore Ambush', by([1], [bob]), found).g, ezio)).toBe('hand');
  });

  it('Marath, Atalya, Gnostro, Triassic Egg: what is said of every mode', () => {
    const g = game(['Marath, Will of the Wild', 'Atalya, Samite Master', 'Gnostro, Voice of the Crags', 'Triassic Egg', free('Nothing', 'Instant')]);
    mana(g);
    const [marath, bear] = [field(g, 'Marath, Will of the Wild'), field(g, 'Bear')];
    plus(g, marath, 5);
    const s = activate(g, marath, /Choose one/, { x: 2, ...by([0], [obj(bear)]) });
    expect([counters(s, marath), counters(s, bear)]).toEqual([3, 2]);
    refused(() => activate(g, marath, /Choose one/, { x: 0, ...by([0], [obj(bear)]) }));
    expect(life(activate(g, marath, /Choose one/, { x: 3, ...by([1], [bob]) }), 'bob')).toEqual([17]);

    const atalya = field(g, 'Atalya, Samite Master');
    const white = structuredClone(g);
    white.players.alice!.pool = { W: 2, U: 5, B: 0, R: 0, G: 0, C: 0 } as never;
    expect(life(activate(white, atalya, /Choose one/, { x: 2, ...by([1]) }), 'alice')).toEqual([22]);
    refused(() => activate(white, atalya, /Choose one/, { x: 3, ...by([1]) }));

    const gnostro = field(g, 'Gnostro, Voice of the Crags');
    const two = say(say(g, 'Nothing').g, 'Nothing').g;
    expect(life(activate(two, gnostro, /Choose one/, by([2])), 'alice')).toEqual([22]);
    expect(activate(two, gnostro, /Choose one/, by([1], [obj(bear)])).objects[bear]!.zone).toBe('graveyard');

    const egg = field(g, 'Triassic Egg');
    const dead = yard(g, 'Ogre');
    refused(() => activate(g, egg, /Choose one/, by([1], [obj(dead)])));
    plus(g, egg, 2, 'hatchling');
    expect(zone(activate(g, egg, /Choose one/, by([1], [obj(dead)])), dead)).toBe('battlefield');
  });

  it('Sentinel of Lost Lore, Blade of the Swarm, Ravager Wurm, Tetsuo, Compel Brutality', () => {
    const g = game(['Sentinel of Lost Lore', 'Blade of the Swarm', 'Ravager Wurm', 'Tetsuo, Imperial Champion', 'Compel Brutality', free('Drifter', 'Creature — Spirit', 'Warp {1}', { power: '1', toughness: '1' }), free('Mill', 'Land', '{T}: Add {C}.\n{2}, {T}: Draw a card.'), card('Blade', 'Artifact — Equipment', '{4}', 'Equip {1}'), free('Walker', 'Legendary Planeswalker — Jace', '', { loyalty: '4' })]);
    mana(g);
    const [drifter, plain] = [give(g, 'bob', 'Drifter', 'exile'), give(g, 'bob', 'Bear', 'exile')];
    const s = say(g, 'Blade of the Swarm', {}, choose([1], [obj(drifter)])).g;
    expect([zone(s, drifter), s.zones.library.bob!.at(-1)]).toEqual(['library', drifter]);
    refused(() => say(g, 'Blade of the Swarm', {}, choose([1], [obj(plain)])));

    const [mill, forest] = [field(g, 'Mill', 'bob'), field(g, 'Forest', 'bob')];
    const riot: Kinds = { as_enters: { kind: 'as_enters', yes: true } as never };
    expect(zone(say(g, 'Ravager Wurm', {}, { ...riot, ...choose([1], [obj(mill)]) }).g, mill)).toBe('graveyard');
    refused(() => say(g, 'Ravager Wurm', {}, { ...riot, ...choose([1], [obj(forest)]) }));

    const [tetsuo, sword] = [field(g, 'Tetsuo, Imperial Champion'), field(g, 'Blade')];
    g.objects[sword]!.attachedTo = { id: tetsuo, zcc: g.objects[tetsuo]!.zcc };
    expect(life(attacking(g, [tetsuo], choose([0], [bob])), 'bob')).toEqual([16]);

    const [jace, foe] = [field(g, 'Walker'), field(g, 'Giant', 'bob')];
    g.objects[jace]!.counters.loyalty = 4;
    expect(say(g, 'Compel Brutality', by([1], [obj(jace)], [obj(foe)])).g.objects[foe]!.damage).toBe(4);
  });
});

describe('and the rest of them', () => {
  it('Cloud’s Limit Break, Vincent’s Limit Break: tiered (CR 702.183a)', () => {
    const g = game(["Cloud's Limit Break", "Vincent's Limit Break"], { players: 3 });
    mana(g);
    const [a, b, c, up] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob'), field(g, 'Bear', 'carol'), field(g, 'Bear', 'carol')];
    for (const id of [a, b, c]) g.objects[id]!.tapped = true;
    const s = say(g, "Cloud's Limit Break", by([1], [obj(a), obj(c)])).g;
    expect(zones(s, a, b, c)).toEqual(['graveyard', 'battlefield', 'graveyard']);
    refused(() => say(g, "Cloud's Limit Break", by([1], [obj(a), obj(b)])));
    refused(() => say(g, "Cloud's Limit Break", by([1], [obj(up)])));
    expect(zones(say(g, "Cloud's Limit Break", by([2])).g, a, b, c, up)).toEqual(['graveyard', 'graveyard', 'graveyard', 'battlefield']);

    const bear = field(g, 'Bear');
    const poor = structuredClone(g);
    poor.players.alice!.pool = { W: 0, U: 0, B: 2, R: 0, G: 0, C: 2 } as never;
    const large = say(poor, "Vincent's Limit Break", by([1], [obj(bear)])).g;
    expect([size(large, bear), large.players.alice!.pool.C + large.players.alice!.pool.B]).toEqual([[5, 2], 1]);
    refused(() => say(poor, "Vincent's Limit Break", by([2], [obj(bear)])));
    const back = dies(large, bear);
    expect([zone(back, bear), back.objects[bear]!.tapped, size(back, bear)]).toEqual(['battlefield', true, [2, 2]]);
  });

  it('Season of Gathering, Moment of Reckoning, Obscura Confluence: the same mode more than once', () => {
    const g = game(['Season of Gathering', 'Moment of Reckoning', 'Obscura Confluence', free('Orb', 'Artifact'), free('Aura', 'Enchantment')]);
    mana(g);
    const [bear, orb, aura, foe] = [field(g, 'Bear'), field(g, 'Orb', 'bob'), field(g, 'Aura', 'bob'), field(g, 'Ogre', 'bob')];
    const s = say(g, 'Season of Gathering', { modes: [0, 0, 0, 1] }, { ...these(bear), ...option((p) => p.options.find((o) => /Enchantment/.test(o))!) }).g;
    expect([counters(s, bear), has(s, bear, 'trample'), zones(s, orb, aura)]).toEqual([3, true, ['battlefield', 'graveyard']]);

    const dead = yard(g, 'Orb');
    const m = say(g, 'Moment of Reckoning', by([0, 0, 1], [obj(orb)], [obj(foe)], [obj(dead)])).g;
    expect(zones(m, orb, foe, dead)).toEqual(['graveyard', 'graveyard', 'battlefield']);
    expect(zones(say(g, 'Moment of Reckoning', by([1], [obj(dead)])).g, dead)).toEqual(['battlefield']);

    const [b1, b2] = [yard(g, 'Bear', 'bob'), yard(g, 'Ogre', 'bob')];
    const o = say(g, 'Obscura Confluence', by([0, 2, 2], [obj(foe)], [bob], [bob]), { choose_objects: ((p: { candidates: string[] }) => ({ kind: 'choose_objects', objects: [p.candidates.includes(b1) ? b1 : b2] })) as never }).g;
    expect([size(o, foe), zones(o, b1, b2)]).toEqual([[1, 1], ['hand', 'hand']]);
  });

  it('Let’s Play a Game, Wail of the Forgotten: one, or more of them', () => {
    const g = game(["Let's Play a Game", 'Wail of the Forgotten', free('Orb', 'Artifact'), free('Ring', 'Enchantment')]);
    mana(g);
    const foe = field(g, 'Bear', 'bob');
    expect(life(say(g, "Let's Play a Game", by([2])).g, 'alice', 'bob')).toEqual([23, 17]);
    refused(() => say(g, "Let's Play a Game", by([0, 2])));
    for (const n of ['Orb', 'Ring', 'Forest', 'Bear']) yard(g, n);
    const s = say(g, "Let's Play a Game", by([0, 2])).g;
    expect([size(s, foe), life(s, 'alice', 'bob')]).toEqual([[1, 1], [23, 17]]);

    refused(() => say(g, 'Wail of the Forgotten', by([0, 1], [obj(foe)], [bob]), TOSS));
    for (const n of ['Orb', 'Ring', 'Forest', 'Bear']) yard(g, n);
    give(g, 'bob', 'Bear', 'hand');
    const w = say(g, 'Wail of the Forgotten', by([0, 1], [obj(foe)], [bob]), { discard: ((p: { player: string }, x: GameState) => ({ kind: 'discard', objects: [x.zones.hand[p.player]![0]!] })) as never }).g;
    expect([zone(w, foe) !== 'battlefield', grave(w, 'bob')]).toEqual([true, 1]);
  });

  it('The Vision, The Fantastic Four, Glorfindel, Zuko, Sol’Kanar: not the same one again', () => {
    const g = game(['The Vision', 'The Fantastic Four', 'Glorfindel, Dauntless Rescuer', 'Zuko, Conflicted', "Sol'Kanar the Tainted", free('Nothing', 'Instant'), beast('Four', 'Beast', '{0}', { power: '1', toughness: '4' }), free('Look', 'Instant', 'Scry 1.')]);
    mana(g);
    const vision = field(g, 'The Vision');
    const one = say(g, 'Nothing', {}, choose([0])).g;
    expect(has(one, vision, 'double_strike')).toBe(true);
    refused(() => say(one, 'Nothing', {}, choose([0])));
    expect(has(say(one, 'Nothing', {}, choose([1])).g, vision, 'indestructible')).toBe(true);

    const h = game(['The Fantastic Four', beast('Four', 'Beast', '{0}', { power: '1', toughness: '4' }), free('Nothing', 'Instant')]);
    mana(h);
    const four = say(h, 'The Fantastic Four', {}, choose([1]));
    expect(life(four.g, 'bob')).toEqual([17]);
    const asked: Asked[] = [];
    say(four.g, 'Nothing', {}, heard(asked, [3]));
    expect(asked.length).toBe(0);
    refused(() => say(four.g, 'Four', {}, choose([1])));
    expect(tokens(say(four.g, 'Four', {}, choose([0])).g, 'alice', 'Wall Token').length).toBe(1);

    const elf = field(g, 'Glorfindel, Dauntless Rescuer');
    const seen = settle(say(g, 'Look', {}, { ...choose([1]), scry: ((p: { objects: string[] }) => ({ kind: 'scry', top: p.objects, bottom: [] })) as never }).g, choose([2]));
    expect(size(seen, elf)).toEqual([4, 3]);

    const z = game(['Zuko, Conflicted', "Sol'Kanar the Tainted"]);
    mana(z);
    const zuko = field(z, 'Zuko, Conflicted');
    const gone = until(later(z), 'alice', 'main1', { ...calm, ...choose([3]) });
    const over = settle(gone, { ...calm, ...choose([3]) }, (x) => !x.stack.length && !x.pending && !x.triggers.length);
    expect([owner(over, zuko), life(over, 'alice')]).toEqual([['bob'], [18]]);

    const y = game(["Sol'Kanar the Tainted"], { players: 3 });
    const sol = field(y, "Sol'Kanar the Tainted");
    const passed = until(ending(y, { ...choose([3]), ...option((p) => p.options.find((o) => /carol/i.test(o)) ?? p.options[0]!) }), 'bob', 'upkeep', { ...calm, ...choose([3]), ...option((p) => p.options.find((o) => /carol/i.test(o)) ?? p.options[0]!) });
    expect(owner(passed, sol)).toEqual(['carol']);
  });

  it('Yavimaya Dryad: the Forest is the other player’s', () => {
    const g = game(['Yavimaya Dryad']);
    mana(g);
    const [forest] = onTop(g, 'alice', 'Forest');
    const s = say(g, 'Yavimaya Dryad', {}, { ...yes, ...onto_('x'), trigger_targets: { kind: 'trigger_targets', targets: [[bob]] } as never, search: { kind: 'search', objects: [forest!] } as never }).g;
    expect([zone(s, forest!), owner(s, forest!), s.objects[forest!]!.tapped]).toEqual(['battlefield', ['bob'], true]);
  });

  it('Triskaidekaphobia: all of them at once', () => {
    const g = game(['Triskaidekaphobia'], { players: 3 });
    field(g, 'Triskaidekaphobia');
    g.players.bob!.life = 13;
    g.players.carol!.life = 14;
    const s = until(later(g), 'alice', 'draw', { ...calm, ...choose([1]) });
    expect([s.players.bob!.lost, s.players.carol!.lost ?? false, life(s, 'alice', 'carol')]).toEqual([true, false, [19, 13]]);
    g.players.carol!.life = 13;
    g.players.alice!.life = 13;
    const all = settle(later(g), { ...calm, ...choose([0]) }, (x) => x.over || (x.active === 'alice' && x.step === 'draw'));
    expect([all.over, all.winner ?? null]).toEqual([true, null]);
  });

  it('Orcus, Orzhov Pontiff, Phenomenon Investigators, Suncleanser', () => {
    const g = game(['Orcus, Prince of Undeath', 'Orzhov Pontiff', 'Phenomenon Investigators', 'Suncleanser', free('Grow', 'Instant', 'Put a +1/+1 counter on target creature.'), free('Spark', 'Instant', 'Target player gets {E}.'), beast('Three', 'Beast', '{3}'), beast('Two', 'Beast', '{2}')]);
    mana(g);
    const [three, two, twin] = [yard(g, 'Three'), yard(g, 'Two'), yard(g, 'Two')];
    const [bear, foe] = [field(g, 'Bear'), field(g, 'Giant', 'bob')];
    const s = say(g, 'Orcus, Prince of Undeath', { x: 4 }, choose([1], [obj(two), obj(twin)]));
    expect([zones(s.g, two, twin), has(s.g, two, 'haste')]).toEqual([['battlefield', 'battlefield'], true]);
    refused(() => say(g, 'Orcus, Prince of Undeath', { x: 4 }, choose([1], [obj(three), obj(two)])));
    const burnt = say(g, 'Orcus, Prince of Undeath', { x: 2 }, choose([0]));
    expect([zone(burnt.g, bear), life(burnt.g, 'alice'), size(burnt.g, burnt.id)]).toEqual(['graveyard', [18], [5, 3]]);

    const pontiff = say(g, 'Orzhov Pontiff', {}, choose([0]));
    expect(size(pontiff.g, bear)).toEqual([3, 3]);
    const haunted = dies(pontiff.g, pontiff.id, onto_(foe));
    expect(zone(haunted, pontiff.id)).toBe('exile');
    const weak = field(haunted, 'Bear', 'bob');
    const over = dies(haunted, foe, choose([1]));
    expect([zone(over, weak), size(over, weak)]).toEqual(['battlefield', [1, 1]]);

    const believe = say(g, 'Phenomenon Investigators', {}, { as_enters: { kind: 'as_enters', choice: 'Believe', name: 'Believe', word: 'Believe' } as never });
    expect(tokens(dies(believe.g, bear), 'alice', 'Horror Token').length).toBe(1);
    const doubt = say(g, 'Phenomenon Investigators', {}, { as_enters: { kind: 'as_enters', choice: 'Doubt', name: 'Doubt', word: 'Doubt' } as never });
    expect(tokens(dies(doubt.g, bear), 'alice', 'Horror Token').length).toBe(0);
    doubt.g.zones.hand.alice = [];
    const night = until(doubt.g, 'bob', 'upkeep', { ...calm, ...yes, ...these(bear) });
    expect(zone(night, bear)).toBe('hand');

    plus(g, foe, 2);
    const sun = say(g, 'Suncleanser', {}, choose([0], [obj(foe)]));
    expect(counters(sun.g, foe)).toBe(0);
    const grow = say(sun.g, 'Grow', aim(foe)).g;
    expect(counters(grow, foe)).toBe(0);
    expect(counters(say(dies(sun.g, sun.id), 'Grow', aim(foe)).g, foe)).toBe(1);
    Object.assign((g.players.bob!.counters ??= {}), { energy: 2 });
    const his = say(g, 'Suncleanser', {}, choose([1], [bob]));
    expect(his.g.players.bob!.counters?.energy ?? 0).toBe(0);
    expect(say(his.g, 'Spark', at('bob')).g.players.bob!.counters?.energy ?? 0).toBe(0);
    expect(say(dies(his.g, his.id), 'Spark', at('bob')).g.players.bob!.counters?.energy ?? 0).toBe(1);
  });

  it('Wild Shape, Thermal Flux, Pestilent Haze, Deadly Complication, Aerith Rescue Mission', () => {
    const g = game(['Wild Shape', 'Thermal Flux', 'Pestilent Haze', 'Deadly Complication', 'Aerith Rescue Mission', free('Peak', 'Snow Land'), free('Walker', 'Legendary Planeswalker — Jace', '', { loyalty: '4' })]);
    mana(g);
    const [bear, peak, jace] = [field(g, 'Bear'), field(g, 'Peak'), field(g, 'Walker', 'bob')];
    const turtle = say(g, 'Wild Shape', by([0], [obj(bear)])).g;
    expect([size(turtle, bear), now(turtle, bear).subtypes, has(turtle, bear, 'hexproof')]).toEqual([[1, 3], ['Turtle'], true]);
    const cold = say(g, 'Thermal Flux', by([0], [obj(bear)])).g;
    expect([now(cold, bear).supertypes, now(say(g, 'Thermal Flux', by([1], [obj(peak)])).g, peak).supertypes]).toEqual([['Snow'], []]);
    refused(() => say(g, 'Thermal Flux', by([1], [obj(bear)])));
    expect(now(later(cold), bear).supertypes).toEqual([]);
    g.objects[jace]!.counters.loyalty = 4;
    expect(counters(say(g, 'Pestilent Haze', by([1])).g, jace, 'loyalty')).toBe(2);

    refused(() => say(g, 'Deadly Complication', by([1], [obj(bear)]), yes));
    g.objects[bear]!.suspected = 1;
    const clean = say(g, 'Deadly Complication', by([1], [obj(bear)]), yes).g;
    expect([counters(clean, bear), clean.objects[bear]!.suspected ?? false]).toEqual([1, false]);
    expect(Boolean(say(g, 'Deadly Complication', by([1], [obj(bear)]), no).g.objects[bear]!.suspected)).toBe(true);

    const foes = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob')];
    const s = say(g, 'Aerith Rescue Mission', by([1], foes.map(obj)), these(foes[1]!)).g;
    expect([foes.map((f) => s.objects[f]!.tapped), foes.map((f) => counters(s, f, 'stun'))]).toEqual([[true, true], [0, 1]]);
  });

  it('Rules of Acquisition, You Find Some Prisoners, Brilliance Unleashed, You Look Upon the Tarrasque, Bones', () => {
    const g = game(['Rules of Acquisition', 'You Find Some Prisoners', 'Brilliance Unleashed', 'You Look Upon the Tarrasque', 'Dr. Leonard "Bones" McCoy', free('Orb', 'Artifact'), free('Golem', 'Artifact Creature — Golem', '', { power: '1', toughness: '1' })], { players: 3 });
    mana(g);
    const theirs = field(g, 'Orb', 'bob');
    const s = say(g, 'Rules of Acquisition', by([0], [obj(theirs)])).g;
    expect([owner(s, theirs), hand(s, 'bob') - hand(g, 'bob'), hand(s) - hand(g)]).toEqual([['alice'], 3, -1]);

    const [a, b, c] = onTop(g, 'bob', 'Bear', 'Ogre', 'Forest');
    const found = say(g, 'You Find Some Prisoners', by([1], [bob]), these(b!)).g;
    expect([zones(found, a!, b!, c!), casts(found, a!).length, casts(found, b!).length > 0]).toEqual([['exile', 'exile', 'exile'], 0, true]);

    const [orb, golem] = [yard(g, 'Orb'), yard(g, 'Golem')];
    const robot = say(g, 'Brilliance Unleashed', by([1], [obj(orb)])).g;
    expect([zone(robot, orb), size(robot, orb), has(robot, orb, 'flying'), now(robot, orb).subtypes]).toEqual(['battlefield', [3, 3], true, ['Robot']]);
    const plain = say(g, 'Brilliance Unleashed', by([1], [obj(golem)])).g;
    expect([size(plain, golem), has(plain, golem, 'flying')]).toEqual([[1, 1], false]);

    const [bear, wall, other] = [field(g, 'Bear'), field(g, 'Ogre', 'bob'), field(g, 'Giant', 'bob')];
    const lured = say(g, 'You Look Upon the Tarrasque', by([1], [obj(bear)])).g;
    expect(size(lured, bear)).toEqual([7, 7]);
    const met = settle(declare(lured, [bear]), {}, (x) => x.pending?.kind === 'declare_blockers');
    const block = (l: string[]) => act(met, { type: 'choose', player: 'bob', answer: { kind: 'declare_blockers', blocks: l.map((blocker) => ({ blocker, attacker: bear })) } } as never);
    refused(() => block([wall]));
    expect(Object.keys(block([wall, other]).combat!.blockers).length).toBe(2);

    const bones = say(g, 'Dr. Leonard "Bones" McCoy', {}, choose([1], [obj(bear)]));
    const later_ = until(dies(bones.g, bear), 'bob', 'upkeep', calm);
    expect([zone(later_, bear), counters(later_, bear)]).toEqual(['battlefield', 1]);
  });
});
