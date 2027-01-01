import { describe, expect, it } from 'vitest';
import { chars, legalActions, power, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle, vanilla } from './cedh.js';
import { game, lands as lands_, no, onTop, pickNamed, tokens, use, yes, zone, type Kinds } from './printed.js';
import { calm, field, fight, hand, life, mana, pay, pick, play, player, size, to, until, walker, wear } from './scenes.js';

/** Cards from further down the list, and the rules they set up for a player or a game. */
const named = (...names: string[]): Kinds => ({ choose_objects: pickNamed(...names) });
const obj = (object: string) => ({ kind: 'object', object });
const aim = (...ids: string[]) => ({ targets: ids.map((object) => [obj(object)]) });
const many = (...ids: string[]) => ({ targets: [ids.map(obj)] });
const at = (...ps: string[]) => ({ targets: ps.map((p) => [player(p)]) });
const zones = (g: GameState, ...ids: string[]) => ids.map((id) => zone(g, id));
const has = (g: GameState, id: string, k: string) => chars(g, g.objects[id]!).keywords.some((x) => x.id === k);
const casts = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a): a is Extract<Action, { type: 'cast' }> => a.type === 'cast' && a.object === id);
const none = (g: GameState, who = 'alice') => void (g.players[who]!.pool = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
const pool = (g: GameState, who = 'alice') => Object.entries(g.players[who]!.pool).filter(([, n]) => n).map(([c, n]) => `${n}${c}`).join('');
const loyal = (g: GameState, name: string, n: number, who = 'alice') => {
  const id = field(g, name, who);
  g.objects[id]!.counters = { loyalty: n };
  return id;
};
const card = vanilla;
const cost = (g: GameState, id: string, who = 'alice') => {
  // The least mana it takes: added a {C} at a time.
  for (let n = 0; n <= 20; n++) {
    none(g, who);
    g.players[who]!.pool.C = n;
    if (casts(g, id, who).length) return n;
  }
  return -1;
};

describe('what a player is spared or subject to', () => {
  it('Liesa: two life, not two mana, for each time before (CR 903.8)', () => {
    let g = game(['Liesa, Shroud of Dusk']);
    const liesa = give(g, 'alice', 'Liesa, Shroud of Dusk', 'command');
    Object.assign(g.objects[liesa]!, { commander: true });
    g.commanderCasts = { [liesa]: 2 };
    none(g);
    Object.assign(g.players.alice!.pool, { W: 2, B: 1, C: 2 });
    const ways = casts(g, liesa);
    expect(ways.length).toBeGreaterThan(0);
    g = settle(act(g, ways[0]!));
    // Four for the tax. She isn't there yet to trigger for herself.
    expect([zone(g, liesa), ...life(g, 'alice')]).toEqual(['battlefield', 16]);
    // Any spell, any player.
    mana(g);
    g = play(g, 'Cat');
    expect(life(g, 'alice')).toEqual([14]);
  });

  it('Sigarda: opponents can’t make you sacrifice; you still may', () => {
    let g = game(['Sigarda, Host of Herons', card('Their Edict', 'Sorcery', '{0}', 'Target player sacrifices a creature.'), card('Altar', 'Artifact', '{0}', 'Sacrifice a creature: Add {C}{C}.')]);
    const [angel, cat, theirs] = [field(g, 'Sigarda, Host of Herons'), field(g, 'Cat'), field(g, 'Cat', 'bob')];
    // Your own Edict takes one of yours, too.
    g = play(g, 'Edict', {}, { sacrifice: { kind: 'sacrifice', objects: [cat] } as never });
    expect(zones(g, angel, cat, theirs)).toEqual(['battlefield', 'graveyard', 'graveyard']);
    const altar = field(g, 'Altar');
    const ogre = field(g, 'Ogre');
    g = until(g, 'bob', 'main1');
    g = play(g, 'Their Edict', at('alice'), {}, 'bob');
    expect(zones(g, angel, ogre)).toEqual(['battlefield', 'battlefield']);
    g = act(g, { type: 'activate_mana', player: 'bob', object: field(g, 'Altar', 'bob'), ability: 0, costs: { sacrifice: [field(g, 'Bear', 'bob')] } } as Action);
    expect(pool(g, 'bob')).toBe('2C');
    void altar;
  });

  it('Tamiyo, Collector of Tales: nor discard', () => {
    let g = game(['Tamiyo, Collector of Tales', card('Rot', 'Sorcery', '{0}', 'Each player discards a card.')]);
    loyal(g, 'Tamiyo, Collector of Tales', 5);
    g = until(g, 'bob', 'main1');
    const [mine, theirs] = [hand(g), hand(g, 'bob')];
    g = play(g, 'Rot', {}, { discard: (p, x) => ({ kind: 'discard', objects: x.zones.hand[(p as { player: string }).player]!.slice(0, 1) }) }, 'bob');
    expect([hand(g) - mine, hand(g, 'bob') - theirs]).toEqual([0, -1]);
  });

  it('Carth: a loyalty more for each ability (CR 606.4)', () => {
    let g = game(['Carth the Lion', 'Sorin, Lord of Innistrad']);
    g = settle(g);
    field(g, 'Carth the Lion');
    const sorin = loyal(g, 'Sorin, Lord of Innistrad', 5);
    // −6 is −5 for him.
    const targets = many(field(g, 'Cat', 'bob'));
    g = settle(use(g, 'alice', sorin, /Destroy up to three/, targets), named());
    expect(zone(g, sorin)).toBe('graveyard');
    const second = loyal(g, 'Sorin, Lord of Innistrad', 5);
    g = settle(use(g, 'alice', second, /Vampire/));
    expect(g.objects[second]!.counters.loyalty).toBe(7);
  });

  it('Altar of the Pantheon: one more to each devotion (CR 700.5)', () => {
    const g = game(['Altar of the Pantheon', card('Devotee', 'Creature — Cleric', '{B}{B}', "Devotee's power and toughness are each equal to your devotion to black.", { power: '*', toughness: '*' })]);
    const it_ = field(g, 'Devotee');
    expect(size(g, it_)).toEqual([2, 2]);
    field(g, 'Altar of the Pantheon');
    expect(size(g, it_)).toEqual([3, 3]);
  });

  it('Phyrexian Unlife: below nothing, poison', () => {
    let g = game(['Phyrexian Unlife']);
    field(g, 'Phyrexian Unlife');
    g.players.alice!.life = 3;
    g = play(g, 'Pain', at('alice'));
    expect([...life(g, 'alice'), g.players.alice!.poison]).toEqual([0, 0]);
    g = play(g, 'Pain', at('alice'));
    expect([...life(g, 'alice'), g.players.alice!.poison]).toEqual([0, 3]);
    expect(g.players.alice!.lost ?? false).toBe(false);
  });

  it('Strong: life from radiation', () => {
    let g = game(['Strong, the Brutish Thespian']);
    const strong = field(g, 'Strong, the Brutish Thespian');
    mana(g);
    g = play(g, 'Shock', aim(strong), pay(true));
    expect([g.players.alice!.counters?.rad, g.objects[strong]!.counters['+1/+1']]).toEqual([3, 3]);
    g = until(until(g, 'bob', 'main1'), 'alice', 'draw');
    onTop(g, 'alice', 'Cat', 'Shock', 'Ogre');
    g = until(g, 'alice', 'main1');
    expect(g.players.alice!.counters?.rad ?? 0).toBeLessThan(3);
    expect(life(g, 'alice')[0]).toBeGreaterThan(20);
  });

  it('Enhanced Surveillance: up to two more, as you like', () => {
    let g = game(['Enhanced Surveillance', card('Look', 'Sorcery', '{0}', 'Surveil 1.')]);
    field(g, 'Enhanced Surveillance');
    const three = onTop(g, 'alice', 'Cat', 'Ogre', 'Giant');
    let seen = 0;
    g = play(g, 'Look', {}, { ...yes, surveil: (p) => ((seen = (p as { objects: string[] }).objects.length), { kind: 'surveil', top: [], graveyard: (p as { objects: string[] }).objects }) as never, ...pick(/3/) });
    expect(seen).toBe(3);
    expect(zones(g, ...three)).toEqual(['graveyard', 'graveyard', 'graveyard']);
  });
});

describe('costs', () => {
  it('Cemetery Prowler: a mana less for each type in common with what it exiled', () => {
    let g = game(['Cemetery Prowler', card('Golem', 'Artifact Creature — Golem', '{7}', '', { power: '1', toughness: '1' })]);
    give(g, 'bob', 'Rock', 'graveyard');
    mana(g);
    const golem = give(g, 'alice', 'Golem', 'hand');
    const giant = give(g, 'alice', 'Rock', 'hand');
    g = play(g, 'Cemetery Prowler', {}, named('Rock'));
    expect([cost(g, golem), cost(g, giant)]).toEqual([6, 1]);
    give(g, 'bob', 'Cat', 'graveyard');
    const prowler = g.zones.battlefield.find((x) => g.cards[g.objects[x]!.card]!.name === 'Cemetery Prowler')!;
    g.objects[prowler]!.sick = false;
    g = fight(g, [[prowler, player('bob')]], [], named('Cat'));
    expect([cost(g, golem), cost(g, giant)]).toEqual([5, 1]);
  });

  it('Radiant Lotus: as many as were sacrificed, at least one', () => {
    let g = game(['Radiant Lotus']);
    const lotus = field(g, 'Radiant Lotus');
    const rocks = [field(g, 'Rock'), field(g, 'Rock')];
    expect(legalActions(g, 'alice').filter((a) => a.type === 'activate' && a.object === lotus && a.x === 0)).toHaveLength(0);
    g = settle(use(g, 'alice', lotus, /Sacrifice one or more/, { ...at('bob'), x: 2, costs: { sacrifice: rocks } }), pick(/G/));
    expect([pool(g, 'bob'), ...zones(g, ...rocks)]).toEqual(['6G', 'graveyard', 'graveyard']);
  });

  it('Retribution of the Ancients: X counters from among your creatures', () => {
    let g = game(['Retribution of the Ancients']);
    const it_ = field(g, 'Retribution of the Ancients');
    const [cat, ogre, giant] = [field(g, 'Cat'), field(g, 'Ogre'), field(g, 'Giant', 'bob')];
    g.objects[cat]!.counters = { '+1/+1': 1 };
    g.objects[ogre]!.counters = { '+1/+1': 2 };
    mana(g);
    g = settle(use(g, 'alice', it_, /Remove X/, { ...aim(giant), x: 3, costs: { removed: [{ object: cat, counter: '+1/+1', n: 1 }, { object: ogre, counter: '+1/+1', n: 2 }] } }));
    expect([size(g, giant), g.objects[cat]!.counters['+1/+1'] ?? 0, g.objects[ogre]!.counters['+1/+1'] ?? 0]).toEqual([[2, 2], 0, 0]);
  });

  it('Hatchery Sliver: replicate for its mana cost, given to Slivers', () => {
    let g = game(['Hatchery Sliver', card('Small Sliver', 'Creature — Sliver', '{1}{G}', '', { power: '1', toughness: '1' })]);
    field(g, 'Hatchery Sliver');
    mana(g);
    const small = give(g, 'alice', 'Small Sliver', 'hand');
    const twice = casts(g, small);
    expect(twice.length).toBeGreaterThan(0);
    none(g);
    g.players.alice!.pool.G = 6;
    g = settle(act(g, { type: 'cast', player: 'alice', object: small, extras: ['replicate', 'replicate'] } as Action));
    expect(tokens(g, 'alice', 'Small Sliver')).toHaveLength(2);
    expect(pool(g)).toBe('');
  });
});

describe('attacks', () => {
  it('Jace, Multiverse Architect: creatures can’t attack him unless their controller pays', () => {
    for (const paid of [true, false]) {
      let g = game(['Jace, Multiverse Architect']);
      const jace = loyal(g, 'Jace, Multiverse Architect', 4);
      const ogre = field(g, 'Ogre', 'bob');
      lands_(g, 'bob', 2);
      g = until(g, 'bob', 'main1');
      const go = () => fight(g, [[ogre, walker(jace)]], [], pay(paid));
      if (!paid) expect(go).toThrow();
      else expect(go().objects[jace]!.counters.loyalty).toBe(1);
      // You are another matter.
      expect(life(fight(g, [[ogre, player('alice')]], [], pay(paid)), 'alice')).toEqual([17]);
    }
  });

  it('Onakke Oathkeeper: a mana for each creature that attacks a planeswalker of yours', () => {
    let g = game(['Onakke Oathkeeper', 'Jace, Multiverse Architect']);
    field(g, 'Onakke Oathkeeper');
    const walkers = loyal(g, 'Walker', 3);
    const ogre = field(g, 'Ogre', 'bob');
    g = until(g, 'bob', 'main1');
    expect(() => fight(g, [[ogre, walker(walkers)]])).toThrow();
    expect(life(fight(g, [[ogre, player('alice')]]), 'alice')).toEqual([17]);
    lands_(g, 'bob', 1);
    expect(zone(fight(g, [[ogre, walker(walkers)]], [], pay(true)), walkers)).toBe('graveyard');
  });

  it('Varchild: Survivors for the other player, who can’t use them against you', () => {
    let g = game(['Varchild, Betrayer of Kjeldor'], { players: 3 });
    const varchild = field(g, 'Varchild, Betrayer of Kjeldor');
    g = fight(g, [[varchild, player('bob')]]);
    const all = tokens(g, 'bob', 'Survivor');
    expect(all).toHaveLength(3);
    g = until(g, 'bob', 'main1');
    expect(() => fight(g, [[all[0]!, player('alice')]])).toThrow();
    expect(life(fight(g, [[all[0]!, player('carol')]]), 'carol')).toEqual([19]);
    mana(g);
    g = settle(act(g, { type: 'pass', player: 'bob' } as Action), calm);
    g = until(g, 'alice', 'main1');
    mana(g);
    g = play(g, 'Pain', aim(varchild));
    expect(tokens(g, 'alice', 'Survivor')).toHaveLength(3);
  });

  it('Medomai: not in the turn he gives', () => {
    let g = game(['Medomai the Ageless']);
    const medomai = field(g, 'Medomai the Ageless');
    g = fight(g, [[medomai, player('bob')]]);
    const turn = g.turn;
    g = settle(g, calm, (x) => x.turn === turn + 1 && x.step === 'main1' && !x.pending && !x.stack.length);
    expect(g.active).toBe('alice');
    g = settle(g, {}, (x) => x.pending?.kind === 'declare_attackers' || x.step === 'main2');
    expect(((g.pending as { attackers?: string[] } | null)?.attackers ?? []).includes(medomai)).toBe(false);
    g = until(g, 'bob', 'main1');
    g = settle(g, calm, (x) => x.active === 'alice' && x.pending?.kind === 'declare_attackers');
    expect((g.pending as unknown as { attackers: string[] }).attackers).toContain(medomai);
  });

  it('Mocking Doppelganger: the ones it copied must attack somebody else', () => {
    let g = game(['Mocking Doppelganger'], { players: 3 });
    const ogre = field(g, 'Ogre', 'bob');
    const other = field(g, 'Cat', 'bob');
    mana(g);
    g = play(g, 'Mocking Doppelganger', {}, { ...yes, as_enters: { kind: 'as_enters', copy: ogre } as never });
    g = until(g, 'bob', 'main1');
    expect(() => fight(g, [])).toThrow();
    expect(() => fight(g, [[ogre, player('alice')]])).toThrow();
    expect(life(fight(g, [[ogre, player('carol')]]), 'carol')).toEqual([17]);
    void other;
  });

  it('Roar of Resistance: whoever attacks, if it isn’t you', () => {
    let g = game(['Roar of Resistance'], { players: 3 });
    field(g, 'Roar of Resistance');
    const [ogre, cat] = [field(g, 'Ogre', 'bob'), field(g, 'Cat', 'bob')];
    g = until(g, 'bob', 'main1');
    mana(g);
    lands_(g, 'alice', 1);
    field(g, 'Mountain');
    g = fight(g, [[ogre, player('carol')], [cat, player('alice')]], [], pay(true));
    expect(life(g, 'alice', 'carol')).toEqual([19, 15]);
  });

  it('Kratos: for the creatures that stayed at home', () => {
    let g = game(['Kratos, God of War']);
    const kratos = field(g, 'Kratos, God of War');
    const [ogre] = [field(g, 'Ogre'), field(g, 'Cat')];
    g = fight(g, [[ogre!, player('bob')]]);
    g = settle(g, calm, (x) => x.active === 'bob');
    expect(life(g, 'alice')).toEqual([18]);
    void kratos;
  });
});

describe('what is done to each', () => {
  it('Killing Wave: a creature and a payment at a time', () => {
    let g = game(['Killing Wave']);
    const all = [field(g, 'Cat'), field(g, 'Ogre'), field(g, 'Giant', 'bob')];
    mana(g);
    let n = 0;
    // The first is paid for; the second isn't; nor is Bob's.
    g = play(g, 'Killing Wave', { x: 2 }, { pay: () => ({ kind: 'pay', pay: n++ === 0 }) });
    expect(n).toBe(3);
    expect([zones(g, ...all).filter((z) => z === 'battlefield').length, ...life(g, 'alice', 'bob')]).toEqual([1, 18, 20]);
    expect(zone(g, all[2]!)).toBe('graveyard');
  });

  it('Sadistic Shell Game: each player a creature you don’t control, you last', () => {
    let g = game(['Sadistic Shell Game'], { players: 3 });
    const mine = field(g, 'Cat');
    const all = [field(g, 'Cat', 'bob'), field(g, 'Ogre', 'bob'), field(g, 'Giant', 'carol')];
    const order: string[] = [];
    mana(g);
    g = play(g, 'Sadistic Shell Game', {}, {
      choose_objects: (p) => {
        const { player: who, candidates } = p as { player: string; candidates: string[] };
        order.push(who);
        expect(candidates).not.toContain(mine);
        return { kind: 'choose_objects', objects: [who === 'carol' ? all[1]! : all[2]!] };
      },
    });
    expect(order).toEqual(['bob', 'carol', 'alice']);
    expect(zones(g, mine, ...all)).toEqual(['battlefield', 'battlefield', 'graveyard', 'graveyard']);
  });

  it('Acererak: a Zombie for each opponent who keeps their creatures', () => {
    let g = game(['Acererak the Archlich'], { players: 3 });
    const lich = field(g, 'Acererak the Archlich');
    const cat = field(g, 'Cat', 'bob');
    // Carol has nothing to sacrifice.
    g = fight(g, [[lich, player('bob')]], [], { ...pay(true), sacrifice: { kind: 'sacrifice', objects: [cat] } as never });
    expect([tokens(g, 'alice', 'Zombie').length, zone(g, cat)]).toEqual([1, 'graveyard']);
  });

  it('Vraska, the Silencer: theirs is your Treasure', () => {
    let g = game(['Vraska, the Silencer']);
    field(g, 'Vraska, the Silencer');
    const legend = field(g, 'Legend', 'bob');
    mana(g);
    g = play(g, 'Pain', aim(legend), pay(true));
    const c = chars(g, g.objects[legend]!);
    expect([zone(g, legend), g.objects[legend]!.controller, g.objects[legend]!.tapped, [...c.types].join(), [...c.subtypes].join(), [...c.supertypes].join()]).toEqual(['battlefield', 'alice', true, 'Artifact', 'Treasure', 'Legendary']);
    g.objects[legend]!.tapped = false;
    none(g);
    g = act(g, legalActions(g, 'alice').find((a) => a.type === 'activate_mana' && a.object === legend)!);
    expect([pool(g).length, zone(g, legend)]).toEqual([2, 'graveyard']);
  });

  it('Grimoire of the Dead: all of them, black Zombies too', () => {
    let g = game(['Grimoire of the Dead']);
    const book = field(g, 'Grimoire of the Dead');
    const all = [give(g, 'alice', 'Cat', 'graveyard'), give(g, 'bob', 'Ogre', 'graveyard')];
    const other = give(g, 'bob', 'Shock', 'graveyard');
    g.objects[book]!.counters = { study: 3 };
    g = settle(use(g, 'alice', book, /Remove three/));
    expect(zones(g, book, ...all, other)).toEqual(['graveyard', 'battlefield', 'battlefield', 'graveyard']);
    const ogre = chars(g, g.objects[all[1]!]!);
    expect([g.objects[all[1]!]!.controller, [...ogre.colors].sort().join(''), [...ogre.subtypes].sort().join()]).toEqual(['alice', 'BR', 'Ogre,Zombie']);
  });

  it('Rakdos, the Showstopper: a coin for each but Demons, Devils and Imps', () => {
    let g = game(['Rakdos, the Showstopper', card('Fiend', 'Creature — Devil', '{R}', '', { power: '1', toughness: '1' })]);
    const fiend = field(g, 'Fiend');
    const cats = Array.from({ length: 12 }, () => field(g, 'Cat', 'bob'));
    mana(g);
    g = play(g, 'Rakdos, the Showstopper');
    const left = cats.filter((c) => zone(g, c) === 'battlefield').length;
    expect(zone(g, fiend)).toBe('battlefield');
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThan(12);
  });

  it('Chaos Defiler: one of the chosen, at random', () => {
    let g = game(['Chaos Defiler'], { players: 3 });
    const all = [field(g, 'Cat', 'bob'), field(g, 'Ogre', 'bob'), field(g, 'Giant', 'carol')];
    mana(g);
    g = play(g, 'Chaos Defiler', {}, { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(-1) }) });
    expect(zone(g, all[0]!)).toBe('battlefield');
    expect(zones(g, all[1]!, all[2]!).sort()).toEqual(['battlefield', 'graveyard']);
  });

  it('Lost in the Maze: X of them, and stun counters on what isn’t yours', () => {
    let g = game(['Lost in the Maze']);
    const [mine, theirs] = [field(g, 'Cat'), field(g, 'Ogre', 'bob')];
    mana(g);
    g = play(g, 'Lost in the Maze', { x: 2 }, { trigger_targets: { kind: 'trigger_targets', targets: [[obj(mine), obj(theirs)]] } as never });
    expect([mine, theirs].map((x) => [g.objects[x]!.tapped, g.objects[x]!.counters.stun ?? 0])).toEqual([[true, 0], [true, 1]]);
    expect([has(g, mine, 'hexproof'), has(g, theirs, 'hexproof')]).toEqual([true, false]);
  });

  it('The Master of Lake-town: as much as was lost, and a card for each full graveyard', () => {
    let g = game(['The Master of Lake-town'], { players: 3 });
    const master = field(g, 'The Master of Lake-town');
    const n = g.zones.graveyard.bob!.length;
    g = play(g, 'Pain', at('bob'));
    expect(g.zones.graveyard.bob!.length - n).toBe(3);
    for (let i = 0; i < 6; i++) give(g, 'bob', 'Cat', 'graveyard'), give(g, 'carol', 'Cat', 'graveyard');
    const cards = hand(g);
    const edict = give(g, 'alice', 'Edict', 'hand');
    g = settle(act(g, { type: 'cast', player: 'alice', object: edict } as Action), { sacrifice: { kind: 'sacrifice', objects: [master] } as never });
    // Bob's has nine; Carol's has six.
    expect([zone(g, master), hand(g) - cards]).toEqual(['graveyard', 1]);
  });

  it('Biorhythm: a life for a creature', () => {
    let g = game(['Biorhythm', 'Shaman of Forgotten Ways']);
    field(g, 'Cat'), field(g, 'Ogre'), field(g, 'Giant', 'bob');
    mana(g);
    g = play(g, 'Biorhythm');
    expect(life(g, 'alice', 'bob')).toEqual([2, 1]);
  });
});

describe('damage and what follows', () => {
  it('Froghemoth: as many cards as it dealt, a counter or a life for each', () => {
    let g = game(['Froghemoth']);
    const frog = field(g, 'Froghemoth');
    const all = [give(g, 'bob', 'Cat', 'graveyard'), give(g, 'bob', 'Ogre', 'graveyard'), give(g, 'bob', 'Shock', 'graveyard')];
    g = fight(g, [[frog, player('bob')]], [], { trigger_targets: { kind: 'trigger_targets', targets: [all.map(obj)] } as never });
    expect([...zones(g, ...all), g.objects[frog]!.counters['+1/+1'], ...life(g, 'alice')]).toEqual(['exile', 'exile', 'exile', 2, 21]);
  });

  it('Zagras and Vraska: which of the two is meant', () => {
    let g = game(['Zagras, Thief of Heartbeats']);
    field(g, 'Zagras, Thief of Heartbeats');
    const cat = field(g, 'Cat');
    const theirs = loyal(g, 'Walker', 9, 'bob');
    g = fight(g, [[cat, walker(theirs)]]);
    expect(zones(g, cat, theirs)).toEqual(['battlefield', 'graveyard']);
    g = game(["Vraska, Swarm's Eminence", card('Adder', 'Creature — Snake', '{B}', 'Deathtouch', { power: '1', toughness: '1' })]);
    loyal(g, "Vraska, Swarm's Eminence", 5);
    const [one, two] = [field(g, 'Adder'), field(g, 'Adder')];
    const other = loyal(g, 'Walker', 9, 'bob');
    g = fight(g, [[one, walker(other)], [two, player('bob')]]);
    expect([one, two, other].map((x) => g.objects[x]!.counters)).toEqual([{ '+1/+1': 1 }, { '+1/+1': 1 }, { loyalty: 8 }]);
  });

  it('Combustion Man: its controller may take the damage', () => {
    for (const takes of [true, false]) {
      let g = game(['Combustion Man']);
      const man = field(g, 'Combustion Man');
      const [p] = size(g, man);
      const rock = field(g, 'Rock', 'bob');
      g = fight(g, [[man, player('bob')]], [], { ...to(obj(rock)), ...pick(takes ? /^deal/ : /^Neither/) });
      expect([zone(g, rock), ...life(g, 'bob')]).toEqual([takes ? 'battlefield' : 'graveyard', 20 - p! * (takes ? 2 : 1)]);
    }
  });

  it('Self-Destruct: its power to another, and to itself', () => {
    let g = game(['Self-Destruct']);
    const ogre = field(g, 'Ogre');
    mana(g);
    g = play(g, 'Self-Destruct', { targets: [[obj(ogre)], [player('bob')]] });
    expect([zone(g, ogre), ...life(g, 'bob')]).toEqual(['graveyard', 17]);
  });

  it('Inferno of the Star Mounts: twenty power, twenty damage, that once', () => {
    let g = game(['Inferno of the Star Mounts']);
    const dragon = field(g, 'Inferno of the Star Mounts');
    const [was] = size(g, dragon);
    g.objects[dragon]!.counters = { '+1/+1': 18 - was! };
    mana(g);
    g = settle(use(g, 'alice', dragon, /gets \+1/));
    expect(life(g, 'bob')).toEqual([20]);
    g = settle(use(g, 'alice', dragon, /gets \+1/), to(player('bob')));
    expect(life(g, 'bob')).toEqual([0]);
    expect(g.objects[dragon] && size(g, dragon)[0]).toBe(20);
  });

  it('Ravenloft Adventurer: hit counters, and life for them', () => {
    let g = game(['Ravenloft Adventurer']);
    const he = field(g, 'Ravenloft Adventurer');
    const [ogre, cat] = [field(g, 'Ogre', 'bob'), field(g, 'Cat')];
    g = play(g, 'Pain', aim(ogre));
    g = play(g, 'Pain', aim(cat));
    expect([zone(g, ogre), g.objects[ogre]!.counters.hit, zone(g, cat)]).toEqual(['exile', 1, 'graveyard']);
    g.players.alice!.completed = ['Lost Mine of Phandelver'];
    const before = g.players.bob!.life;
    const hit = fight(g, [[he, player('bob')]]);
    // Its own damage, and one for the Ogre.
    expect(before - hit.players.bob!.life).toBe(power(hit, hit.objects[he]!) + 1);
  });
});
