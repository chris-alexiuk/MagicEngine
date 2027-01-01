import { describe, expect, it } from 'vitest';
import { legalActions, viewFor, type Action, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give } from './helpers.js';
import { CARD, lands, zone, type Kinds } from './printed.js';
import { aim, card, counters, dies, game, has, obj, option, refused, say as say_, type P } from './saying.js';
import { attacking, beast, blocking, bob, casts, free, mine, pass, useIts, uses, yard } from './turns.js';
import { calm, field, life, mana, player, size, until, wear } from './scenes.js';

/** The most played cards that were still by hand, thirteenth round: grammar/amber.ts. */
const alice = player('alice');
const BEAR = beast('Bear', 'Bear');
const TITAN = beast('Titan', 'Giant', '{0}', { power: '7', toughness: '7' });
const ZIP = free('Zip', 'Instant', 'You gain 1 life.');
const BURN = card('Scorch', 'Instant', '{R}', 'Scorch deals 2 damage to any target.');
const say = (g: GameState, name: string, more: object = {}, replies: Kinds = {}, who = 'alice') => {
  mana(g, who);
  return say_(g, name, { autoTap: true, ...more }, { ...calm, ...replies }, 'hand', who);
};
const rich = (g: GameState, who = 'alice') => (mana(g, who), g);
const damage = (g: GameState, id: string) => g.objects[id]!.damage ?? 0;
const open = (g: GameState, id: string, who = 'alice') => casts(rich(g, who), id, who).length > 0;
const choosing = (f: (p: P & { chooser?: string }) => string): Kinds => ({ as_enters: ((p: P) => ({ kind: 'as_enters', choice: f(p) })) as never });
const manaOf = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a) => a.type === 'activate_mana' && a.object === id);

describe('names first printed in a set (CR 206.3)', () => {
  const APE = free('Kird Ape', 'Creature — Ape', '', { power: '1', toughness: '1' });
  const ATOG = free('Atog', 'Creature — Atog', '', { power: '1', toughness: '2' });
  it('City in a Bottle: they are sacrificed, and can’t be cast', () => {
    const g = game(['City in a Bottle', APE, BEAR]);
    const [theirs, bear] = [field(g, 'Kird Ape', 'bob'), field(g, 'Bear', 'bob')];
    const s = say(g, 'City in a Bottle');
    expect([zone(s.g, theirs), zone(s.g, bear), zone(s.g, s.id)]).toEqual(['graveyard', 'battlefield', 'battlefield']);
    expect([open(s.g, give(s.g, 'alice', 'Kird Ape', 'hand')), open(s.g, give(s.g, 'alice', 'Bear', 'hand'))]).toEqual([false, true]);
  });
  it('Golgothian Sylex and Apocalypse Chime: all of them, whoever’s', () => {
    const PONY = free('Dwarven Pony', 'Creature — Horse', '', { power: '1', toughness: '1' });
    const g = game(['Golgothian Sylex', 'Apocalypse Chime', ATOG, PONY, BEAR]);
    const [atog, pony, bear] = [field(g, 'Atog', 'bob'), field(g, 'Dwarven Pony'), field(g, 'Bear')];
    const s = useIts(rich(g), field(g, 'Golgothian Sylex'));
    expect([atog, pony, bear].map((x) => zone(s, x))).toEqual(['graveyard', 'battlefield', 'battlefield']);
    const t = useIts(rich(g), field(g, 'Apocalypse Chime'));
    expect([atog, pony, bear].map((x) => zone(t, x))).toEqual(['battlefield', 'graveyard', 'battlefield']);
  });
  it('Null Chamber: a name chosen by you, and one by an opponent', () => {
    const g = game(['Null Chamber', BEAR, TITAN, ZIP]);
    let n = 0;
    const s = say(g, 'Null Chamber', {}, choosing(() => ['Bear', 'Titan'][n++]!)).g;
    expect(['Bear', 'Titan', 'Zip'].map((x) => open(s, give(s, 'alice', x, 'hand')))).toEqual([false, false, true]);
  });
});

describe('more or fewer targets', () => {
  it('Primitive Justice is offered with each cost, the targets that go with it chosen', () => {
    const g = game(['Primitive Justice', free('Rock', 'Artifact')]);
    const id = give(g, 'alice', 'Primitive Justice', 'hand');
    for (const who of ['alice', 'bob', 'bob']) field(g, 'Rock', who);
    lands(g, 'alice', 3, 'Mountain'); lands(g, 'alice', 1);
    const offered = casts(g, id) as { extras?: string[]; targets: object[][] }[];
    expect(offered.map((a) => [a.extras ?? [], a.targets.map((t) => t.length)])).toEqual([[[], [1, 0, 0]], [['red'], [1, 1, 0]], [['green'], [1, 0, 1]]]);
  });
  it('Candelabra of Tawnos: its X chosen as ever beside a cost that looks at one target', () => {
    const g = game(['Candelabra of Tawnos', 'Ghostfire Blade']);
    const lamp = field(g, 'Candelabra of Tawnos');
    field(g, 'Ghostfire Blade', 'bob');
    lands(g, 'alice', 2);
    expect(uses(g, lamp)[0]).toMatchObject({ xMax: 2 });
    for (const x of g.zones.battlefield) g.objects[x]!.tapped = g.objects[x]!.card === 'Forest';
    expect(uses(g, lamp)[0]).toMatchObject({ x: 0, xMax: 0 });
  });
  it('Reap: as many as the black permanents that opponent has', () => {
    const DARK = card('Dark One', 'Creature — Shade', '{B}', '', { power: '1', toughness: '1' });
    const g = game(['Reap', DARK]);
    field(g, 'Dark One', 'bob'); field(g, 'Dark One', 'bob'); field(g, 'Dark One');
    const ids = ['Bear', 'Bear', 'Giant'].map((n) => yard(g, n));
    const s = say(g, 'Reap', { targets: [[bob], ids.slice(0, 2).map(obj)] }).g;
    expect(ids.map((x) => zone(s, x))).toEqual(['hand', 'hand', 'graveyard']);
    refused(() => say(g, 'Reap', { targets: [[bob], ids.map(obj)] }));
  });
  it('Primitive Justice: one for each {1}{R} and each {1}{G} paid', () => {
    const TOY = free('Toy', 'Artifact');
    const g = game(['Primitive Justice', TOY]);
    const ids = [0, 1, 2, 3].map(() => field(g, 'Toy', 'bob'));
    const t = (k: number) => [obj(ids[k]!)];
    const s = say(g, 'Primitive Justice', { extras: ['red', 'green', 'green'], targets: [t(0), t(1), [...t(2), ...t(3)]] }).g;
    expect([ids.map((x) => zone(s, x)), life(s, 'alice')[0]! - life(g, 'alice')[0]!]).toEqual([['graveyard', 'graveyard', 'graveyard', 'graveyard'], 2]);
    const one = say(g, 'Primitive Justice', { targets: [t(0), [], []] }).g;
    expect(ids.map((x) => zone(one, x))).toEqual(['graveyard', 'battlefield', 'battlefield', 'battlefield']);
    refused(() => say(g, 'Primitive Justice', { extras: ['red'], targets: [t(0), t(0), []] }));
  });
});

describe('damage and life', () => {
  it('Silhouette: what targets it deals it nothing; what doesn’t, does', () => {
    const SWEEP = free('Sweep', 'Sorcery', 'Sweep deals 1 damage to each creature.');
    const g = game(['Silhouette', BURN, SWEEP, TITAN]);
    const id = field(g, 'Titan');
    const s = say(g, 'Silhouette', aim(id)).g;
    expect([damage(say(s, 'Scorch', aim(id)).g, id), damage(say(g, 'Scorch', aim(id)).g, id), damage(say(s, 'Sweep').g, id)]).toEqual([0, 2, 1]);
  });
  it('Guardian Angel: and {1} for 1 more, to that same one', () => {
    const g = game(['Guardian Angel', BURN]);
    const s = say(g, 'Guardian Angel', { x: 1, targets: [[alice]] }).g;
    expect(life(say(s, 'Scorch', { targets: [[alice]] }).g, 'alice')[0]).toBe(life(s, 'alice')[0]! - 1);
    const rule = s.zones.command.find((x) => uses(rich(s), x).length)!;
    const t = useIts(rich(s), rule);
    expect([life(say(t, 'Scorch', { targets: [[alice]] }).g, 'alice')[0], t.stack.length]).toEqual([life(s, 'alice')[0]!, 0]);
  });
  it('Suffocation: only after a red spell hurt you, and at whoever cast the last one', () => {
    const g = game(['Suffocation', BURN]);
    expect(open(g, give(g, 'alice', 'Suffocation', 'hand'))).toBe(false);
    const hurt = say(act(g, { type: 'pass', player: 'alice' } as Action), 'Scorch', { targets: [[alice]] }, {}, 'bob').g;
    expect(open(hurt, give(hurt, 'alice', 'Suffocation', 'hand'))).toBe(true);
    expect(life(say(hurt, 'Suffocation').g, 'bob')[0]).toBe(life(hurt, 'bob')[0]! - 4);
  });
  it('Soul Burn: life for the black mana spent on X alone', () => {
    const go = (pool: Record<string, number>, x: number) => {
      const g = game(['Soul Burn']);
      const id = give(g, 'alice', 'Soul Burn', 'hand');
      Object.assign(g.players.alice!.pool, pool);
      const s = settle(act(g, { type: 'cast', player: 'alice', object: id, x, targets: [[bob]], autoTap: true } as Action), calm);
      return [life(s, 'bob')[0]! - 20, life(s, 'alice')[0]! - 20];
    };
    expect([go({ B: 3, R: 2, C: 2 }, 4), go({ B: 1, R: 4, C: 2 }, 4)]).toEqual([[-4, 2], [-4, 0]]);
    expect(() => go({ B: 1, G: 4, C: 2 }, 4)).toThrow();
  });
  it('Rain of Gore: a spell’s or ability’s life is lost; a lifelinker’s in combat isn’t', () => {
    const LINK = free('Link', 'Creature — Cat', 'Lifelink', { power: '2', toughness: '2' });
    const g = game(['Rain of Gore', ZIP, LINK]);
    field(g, 'Rain of Gore');
    const id = field(g, 'Link');
    expect(life(say(g, 'Zip').g, 'alice')[0]).toBe(life(g, 'alice')[0]! - 1);
    expect(life(until(attacking(g, [id], calm), 'alice', 'main2', calm), 'alice')[0]).toBe(life(g, 'alice')[0]! + 2);
  });
  it('Pyramids: damage is removed, and the land stays as it is', () => {
    const MELT = free('Melt', 'Sorcery', 'Destroy target land.');
    const g = game(['Pyramids', MELT]);
    const [id, land] = [field(g, 'Pyramids'), field(g, 'Forest')];
    const s = settle(act(rich(g), { ...uses(g, id)[0]!, modes: [1], targets: [[obj(land)]], autoTap: true } as Action), calm);
    const t = say(s, 'Melt', aim(land)).g;
    expect([zone(t, land), t.objects[land]!.tapped ?? false]).toEqual(['battlefield', false]);
    expect(zone(say(t, 'Melt', aim(land)).g, land)).toBe('graveyard');
  });
});

describe('costs', () => {
  it('Marooned, and Scotty: beam me up, by another creature that can be', () => {
    const g = game(['Scotty, Miracle Worker', 'Marooned', ZIP, BEAR]);
    const scotty = field(g, 'Scotty, Miracle Worker');
    const spell = yard(g, 'Zip');
    expect(open(g, spell)).toBe(false);
    const bear = field(g, 'Bear');
    const way = casts(rich(g), spell)[0]!;
    const s = settle(act(g, { ...way, autoTap: true } as Action), calm);
    expect([zone(s, bear), zone(s, scotty), zone(s, spell), life(s, 'alice')[0]]).toEqual(['hand', 'battlefield', 'exile', life(g, 'alice')[0]! + 1]);
    wear(g, 'Marooned', bear);
    expect(open(g, spell)).toBe(false);
  });
  it('Benthic Explorers: what the land it untaps could make', () => {
    const g = game(['Benthic Explorers']);
    const id = field(g, 'Benthic Explorers');
    const [hill, wood] = [field(g, 'Mountain', 'bob'), field(g, 'Forest', 'bob')];
    expect(manaOf(g, id)).toEqual([]);
    for (const x of [hill, wood]) g.objects[x]!.tapped = true;
    const ways = manaOf(g, id) as unknown as { choice: string; costs: { crew: string[] } }[];
    expect(ways.map((w) => [w.choice, w.costs.crew[0]]).sort()).toEqual([['G', wood], ['R', hill]]);
    const s = act(g, ways.find((w) => w.choice === 'R') as never);
    expect([s.players.alice!.pool.R, !!s.objects[hill]!.tapped, !!s.objects[wood]!.tapped, s.objects[id]!.tapped]).toEqual([1, false, true, true]);
  });
  it('Rhystic Cave: mana, unless somebody pays', () => {
    const g = game(['Rhystic Cave']);
    const id = field(g, 'Rhystic Cave');
    const go = (paid: boolean) => useIts(g, id, {}, { ...option((p) => (p.options.includes('Red') ? 'Red' : p.options[0]!)), pay: ((p: P) => ({ kind: 'pay', pay: paid && p.player === 'bob' })) as never });
    mana(g, 'bob', 2);
    g.players.alice!.pool.R = 0;
    expect([go(false).players.alice!.pool.R, go(true).players.alice!.pool.R]).toEqual([1, 0]);
  });
  it('Drought: a Swamp for each black mana symbol', () => {
    const DUSK = card('Dusk', 'Sorcery', '{1}{B}{B}', 'You gain 3 life.');
    const PUMP = free('Pump', 'Artifact', '{B}: You gain 1 life.');
    const g = game(['Drought', DUSK, PUMP, ZIP, card('Swamp', 'Basic Land — Swamp', '', '({T}: Add {B}.)')]);
    field(g, 'Drought');
    const dusk = give(g, 'alice', 'Dusk', 'hand');
    const [one, pump] = [field(g, 'Swamp'), field(g, 'Pump')];
    expect([open(g, dusk), open(g, give(g, 'alice', 'Zip', 'hand'))]).toEqual([false, true]);
    const s = useIts(rich(g), pump);
    expect(zone(s, one)).toBe('graveyard');
    const two = field(g, 'Swamp');
    const t = settle(act(rich(g), { ...casts(g, dusk)[0]!, autoTap: true } as Action), calm);
    expect([zone(t, one), zone(t, two), life(t, 'alice')[0]]).toEqual(['graveyard', 'graveyard', life(g, 'alice')[0]! + 3]);
  });
});

describe('for as long, or for a turn', () => {
  it('Giant Oyster: a counter each draw step while it is tapped; gone when it isn’t', () => {
    const g = game(['Giant Oyster', TITAN]);
    const [id, prey] = [field(g, 'Giant Oyster'), field(g, 'Titan', 'bob')];
    g.objects[prey]!.tapped = true;
    const keep: Kinds = { keep_tapped: { kind: 'keep_tapped', objects: [id] } as never };
    const s = useIts(g, id, aim(prey));
    const t = mine(s, { ...calm, ...keep });
    expect([counters(t, prey, '-1/-1'), !!t.objects[prey]!.tapped, !!t.objects[id]!.tapped]).toEqual([1, true, true]);
    const u = settle(act(t, { type: 'manual', player: 'alice', op: { kind: 'tap', object: id, tapped: false } } as never), calm);
    expect(counters(u, prey, '-1/-1')).toBe(0);
    expect(counters(dies(t, id), prey, '-1/-1')).toBe(0);
    expect(counters(mine(u, { ...calm, ...keep }), prey, '-1/-1')).toBe(0);
  });
  it('Runesword: what it hurts is exiled; the sword goes when it does', () => {
    const g = game(['Runesword', TITAN, BEAR]);
    const [sword, big, small] = [field(g, 'Runesword'), field(g, 'Titan'), field(g, 'Bear', 'bob')];
    const s = attacking(g, [big], calm);
    const t = useIts(rich(s), sword, aim(big));
    expect(size(t, big)).toEqual([9, 7]);
    const fought = until(settle(t, { ...calm, declare_blockers: { kind: 'declare_blockers', blocks: [{ blocker: small, attacker: big }] } as never }, (x) => x.step === 'main2'), 'alice', 'main2', calm);
    expect([zone(fought, small), zone(fought, sword), zone(dies(fought, big), sword)]).toEqual(['exile', 'battlefield', 'graveyard']);
  });
  it('Tawnos’s Coffin: back tapped, with its counters and Auras, when it untaps', () => {
    const CLOAK = free('Cloak', 'Enchantment — Aura', 'Enchant creature\nEnchanted creature gets +1/+1.');
    const g = game(["Tawnos's Coffin", TITAN, CLOAK]);
    const [box, body] = [field(g, "Tawnos's Coffin"), field(g, 'Titan', 'bob')];
    const cloak = wear(g, 'Cloak', body);
    g.objects[body]!.counters['+1/+1'] = 2;
    const s = useIts(rich(g), box, aim(body));
    expect([zone(s, body), zone(s, cloak)]).toEqual(['exile', 'exile']);
    const t = settle(act(s, { type: 'manual', player: 'alice', op: { kind: 'tap', object: box, tapped: false } } as never), calm);
    expect([zone(t, body), !!t.objects[body]!.tapped, counters(t, body), t.objects[cloak]!.attachedTo?.id, size(t, body), t.objects[body]!.controller]).toEqual(['battlefield', true, 2, body, [10, 10], 'bob']);
    expect(zone(say(s, 'Smash', aim(box)).g, body)).toBe('battlefield');
  });
  it('Firestorm Phoenix: back to the hand, shown, and not castable until its owner’s next turn', () => {
    const g = game(['Firestorm Phoenix']);
    const id = field(g, 'Firestorm Phoenix');
    const s = dies(g, id);
    expect([zone(s, id), open(s, id), !!viewFor(s, 'bob').objects[id]]).toEqual(['hand', false, true]);
    const t = mine(s, calm);
    expect([open(t, id), !!viewFor(t, 'bob').objects[id]]).toEqual([true, false]);
  });
});

describe('as something enters', () => {
  it('Frankenstein’s Monster: X creature cards, a counter of a kind for each; or it never comes', () => {
    const g = game(["Frankenstein's Monster"]);
    const ids = ['Bear', 'Giant'].map((n) => yard(g, n));
    const kinds = ['A +2/+0 counter', 'A +0/+2 counter'];
    let n = 0;
    const s = say(g, "Frankenstein's Monster", { x: 2 }, { ...option(() => kinds[n++]!), choose_objects: ((p: P) => ({ kind: 'choose_objects', objects: p.candidates.slice(0, p.max) })) as never });
    expect([ids.map((x) => zone(s.g, x)), size(s.g, s.id)]).toEqual([['exile', 'exile'], [2, 3]]);
    const t = say(g, "Frankenstein's Monster", { x: 3 });
    expect([zone(t.g, t.id), ids.map((x) => zone(t.g, x))]).toEqual(['graveyard', ['graveyard', 'graveyard']]);
  });
  it('Land Equilibrium: a land for a land, for who has as many as you', () => {
    const g = game(['Land Equilibrium']);
    field(g, 'Land Equilibrium');
    lands(g, 'alice', 2);
    lands(g, 'bob', 1);
    const s = until(g, 'bob', 'main1', calm);
    const drop = (x: GameState) => settle(act(x, { type: 'play_land', player: 'bob', object: give(x, 'bob', 'Mountain', 'hand') } as Action), { ...calm, sacrifice: ((p: P) => ({ kind: 'sacrifice', objects: p.candidates.slice(0, p.count) })) as never });
    const count = (x: GameState) => x.zones.battlefield.filter((i) => x.objects[i]!.controller === 'bob').length;
    expect(count(drop(s))).toBe(2);
    lands(s, 'bob', 1);
    expect(count(drop(s))).toBe(2);
  });
});

describe('combat', () => {
  const WALL = free('Wall', 'Creature — Wall', '', { power: '0', toughness: '9' });
  const BIRD = free('Bird', 'Creature — Bird', 'Flying', { power: '1', toughness: '1' });
  const fighting = (x: GameState) => Object.fromEntries(Object.entries(x.combat!.attackers).map(([a, s]) => [a, s.blockers.map((b) => b.id)]));
  it('General Jarkeld: blockers change places, if they could', () => {
    const go = (second: string) => {
      const g = game(['General Jarkeld', WALL, TITAN, BIRD, BEAR]);
      const [jar, a, b] = [field(g, 'General Jarkeld'), field(g, 'Titan'), field(g, second)];
      const [x, y] = [field(g, 'Wall', 'bob'), field(g, 'Bird', 'bob')];
      const s = blocking(g, [a, b], [[x, a], [y, b]], calm);
      const t = useIts(s, jar, { targets: [[obj(a), obj(b)]] }, calm);
      const f = fighting(t);
      return [f[a]![0] === y && f[b]![0] === x, f[a]!.length, f[b]!.length];
    };
    expect([go('Bear'), go('Bird')]).toEqual([[true, 1, 1], [false, 1, 1]]);
  });
  it('Sorrow’s Path: two blockers of one opponent', () => {
    const g = game(["Sorrow's Path", WALL, TITAN]);
    const [path, a, b] = [field(g, "Sorrow's Path"), field(g, 'Titan'), field(g, 'Titan')];
    const [x, y] = [field(g, 'Wall', 'bob'), field(g, 'Titan', 'bob')];
    const s = blocking(g, [a, b], [[x, a], [y, b]], calm);
    const t = useIts(s, path, { targets: [[obj(x), obj(y)]] }, calm);
    const f = fighting(t);
    expect([f[a], f[b]]).toEqual([[y], [x]]);
    expect(life(t, 'alice')[0]).toBe(life(g, 'alice')[0]! - 2);
  });
  it('Sorrow’s Path: what one of them blocked has left combat (CR 506.4)', () => {
    const MOUSE = free('Mice', 'Sorcery', 'Create a 1/1 white Mouse creature token with haste.');
    const g = game(["Sorrow's Path", WALL, TITAN, MOUSE, BURN]);
    const made = say(g, 'Mice').g;
    const mouse = Object.values(made.objects).find((o) => o.token)!.id;
    const [path, b] = [field(made, "Sorrow's Path"), field(made, 'Titan')];
    const [x, y] = [field(made, 'Wall', 'bob'), field(made, 'Titan', 'bob')];
    const s = say(blocking(made, [mouse, b], [[x, mouse], [y, b]], calm), 'Scorch', { targets: [[obj(mouse)]] }).g;
    expect(s.objects[mouse]).toBeUndefined();
    const t = useIts(s, path, { targets: [[obj(x), obj(y)]] }, calm);
    const f = fighting(t);
    expect([f[b], Object.values(f).flat().includes(y)]).toEqual([[x], false]);
  });
});

describe('spells', () => {
  it('Minamo’s Meddling: cards named like one spliced onto it', () => {
    const SPIRAL = card('Small Kami', 'Instant — Arcane', '{1}', 'You gain 1 life.\nSplice onto Arcane {1}');
    const BASE = card('Base Kami', 'Instant — Arcane', '{1}', 'You gain 2 life.');
    const g = game(["Minamo's Meddling", SPIRAL, BASE, ZIP]);
    const s = rich(act(g, { type: 'pass', player: 'alice' } as Action), 'bob');
    const [base, one, two, other] = ['Base Kami', 'Small Kami', 'Small Kami', 'Zip'].map((n) => give(s, 'bob', n, 'hand'));
    const t = act(s, { type: 'cast', player: 'bob', object: base, autoTap: true, costs: { splice: [one] } } as Action);
    const u = say(pass(t, 'bob'), "Minamo's Meddling", aim(base!), { choose_objects: { kind: 'choose_objects', objects: [] } as never }).g;
    expect([base, one, two, other].map((x) => zone(u, x!))).toEqual(['graveyard', 'graveyard', 'graveyard', 'hand']);
  });
  it('Spellweaver Volute: a copy of the card it enchants, and on to another', () => {
    const SONG = free('Song', 'Sorcery', 'You gain 5 life.');
    const g = game(['Spellweaver Volute', SONG, ZIP]);
    const [zip, next] = [yard(g, 'Zip'), yard(g, 'Free Draw')];
    const aura = wear(g, 'Spellweaver Volute', zip);
    const go = (cast: boolean) => say(g, 'Song', {}, { cast_free: { kind: 'cast_free', cast } as never, choose_objects: ((p: P) => ({ kind: 'choose_objects', objects: p.candidates.slice(0, 1) })) as never }).g;
    const s = go(true);
    expect([life(s, 'alice')[0], zone(s, zip), s.objects[aura]!.attachedTo?.id, zone(s, aura)]).toEqual([life(g, 'alice')[0]! + 6, 'exile', next, 'battlefield']);
    const t = go(false);
    expect([life(t, 'alice')[0], zone(t, zip), t.objects[aura]!.attachedTo?.id]).toEqual([life(g, 'alice')[0]! + 5, 'graveyard', zip]);
  });
});
describe('read, with little to do', () => {
  it('Those Old Scientists: a reminder that the data breaks in two lines', () => {
    expect([CARD['Those Old Scientists']!.automation, CARD['Those Old Scientists']!.faces[0]!.abilities.length]).toEqual(['full', 3]);
  });
  it('Steamflogger Boss: the other Riggers; Marooned: it stays tapped', () => {
    const RIG = free('Rig Hand', 'Creature — Goblin Rigger', '', { power: '1', toughness: '1' });
    const g = game(['Steamflogger Boss', 'Marooned', RIG]);
    const [boss, rig] = [field(g, 'Steamflogger Boss'), field(g, 'Rig Hand')];
    expect([size(g, rig), has(g, rig, 'haste'), size(g, boss)]).toEqual([[2, 1], true, [3, 3]]);
    wear(g, 'Marooned', rig);
    g.objects[rig]!.tapped = true;
    expect(!!mine(g, calm).objects[rig]!.tapped).toBe(true);
  });
});
