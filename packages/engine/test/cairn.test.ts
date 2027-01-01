import { describe, expect, it } from 'vitest';
import { legalActions, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give } from './helpers.js';
import { lands, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at as at_, card, chapter, counters, dies, firsts, game, has, obj, option, owner, refused, say, zones } from './saying.js';
import { attacking, beast, blocking, bob, casts, ending, every, first, free, later, mine, now, onto, pass, picks, plus, these, upkeep, useIts, uses, yard } from './turns.js';
import { calm, field, hand, life, mana, pay, player, size, to, until, wear } from './scenes.js';

const alice = player('alice');
const carol = player('carol');
const BEAR = beast('Bear', 'Bear');
const TITAN = beast('Titan', 'Giant', '{0}', { power: '7', toughness: '7' });
const ZIP = free('Zip', 'Instant', 'You gain 1 life.');
const GROW = free('Grow', 'Instant', 'Put a +1/+1 counter on target creature.');
const deck = (g: GameState, who = 'alice') => g.zones.library[who]!;
const again = (x: string): Kinds => ({ copy_targets: { kind: 'copy_targets', targets: [[obj(x)]] } as never });
const KEEP: Kinds = { copy_targets: { kind: 'copy_targets' } as never };
const bin: Kinds = { discard: ((p: { player: string; count: number }, g: GameState) => ({ kind: 'discard', objects: g.zones.hand[p.player]!.slice(0, p.count) })) as never };
const find = (...ids: string[]): Kinds => ({ search: ((p: { candidates: string[] }) => ({ kind: 'search', objects: ids.filter((x) => p.candidates.includes(x)) })) as never });
/** With a turn or two gone by. */
const spent = (g: GameState, who = 'alice') => Object.values(g.players[who]!.pool).reduce((a, b) => a + (b as number), 0);
/** Bob attacks with these, and nobody blocks. */
const raid = (g: GameState, ids: string[], target: object = alice, replies: Kinds = {}) => {
  const t = settle(until(g, 'bob', 'main1'), {}, (x) => x.pending?.kind === 'declare_attackers');
  return settle(act(t, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: ids.map((attacker) => ({ attacker, target })) } } as never), { ...calm, ...replies }, (x) => x.step === 'main2');
};

/** The most played cards, from 200 on: grammar/cairn.ts. */
const SEE: Kinds = { ...yes, choose_objects: { kind: 'choose_objects', objects: [] } as never };
const NO: Kinds = { may: { kind: 'may', yes: false }, pay: { kind: 'pay', pay: false } as never };
const drain = (g: GameState, who = 'alice') => { Object.keys(g.players[who]!.pool).forEach((c) => { (g.players[who]!.pool as Record<string, number>)[c] = 0; }); g.players[who]!.restricted = []; };
const BURN = free('Burn', 'Instant', 'Burn deals 2 damage to any target.');
const COLOR = (c: string) => option((p) => (p.options.includes(c) ? c : p.options[0]!));
const enters_ = (more: object): Kinds => ({ as_enters: { kind: 'as_enters', ...more } as never });
const no_ = { ...NO, cast_free: { kind: 'cast_free', cast: false } as never };
const none_: Kinds = { choose_objects: { kind: 'choose_objects', objects: [] } as never };
const rolled = (g: GameState, go: (x: GameState) => GameState, want: (x: GameState) => boolean) => {
  for (let seed = 1; seed < 400; seed++) {
    const x = structuredClone(g);
    (x as unknown as { rng: number }).rng = seed * 7919;
    const s = go(x);
    if (want(s)) return s;
  }
  throw new Error('never');
};

const WRATH = free('Wrath', 'Sorcery', 'Destroy all creatures.');
const HILL = free('Hill', 'Land', '');
const at2 = (g: GameState, ids: string[], replies: Kinds = {}, target: object = bob) => until(attacking(g, ids, replies, target), 'alice', 'main2', replies);

describe('comes back as something else', () => {
  it('Bronzehide Lion: an Aura on a creature you control', () => {
    const g = game(['Bronzehide Lion', BEAR, card('Warden', 'Creature — Cleric', '{0}', 'Whenever another creature enters, you gain 1 life.', { power: '1', toughness: '1' })]);
    const [lion, bear, warden] = [field(g, 'Bronzehide Lion'), field(g, 'Bear'), field(g, 'Warden')];
    field(g, 'Bear', 'bob');
    const s = dies(g, lion, these(bear));
    expect([zone(s, lion), s.objects[lion]!.attachedTo?.id, [...now(s, lion).types], [...now(s, lion).subtypes], life(s, 'alice')]).toEqual(['battlefield', bear, ['Enchantment'], ['Aura'], [20]]);
    mana(s);
    const t = useIts(s, lion);
    expect([has(t, bear, 'indestructible'), has(t, warden, 'indestructible'), has(t, lion, 'indestructible')]).toEqual([true, false, false]);
    expect(zone(dies(structuredClone(s), bear), lion)).toBe('graveyard');
    const alone = game(['Bronzehide Lion', BEAR]);
    const one = field(alone, 'Bronzehide Lion');
    field(alone, 'Bear', 'bob');
    expect(zone(dies(alone, one), one)).toBe('graveyard');
  });

  it('Old-Growth Troll, Harold and Bob: an Aura on a Forest', () => {
    const g = game(['Old-Growth Troll', 'Harold and Bob, First Numens']);
    const [troll, harold] = [field(g, 'Old-Growth Troll'), field(g, 'Harold and Bob, First Numens')];
    const [a, b] = lands(g, 'alice', 2);
    const s = dies(dies(g, troll, these(a!)), harold, these(b!));
    expect([s.objects[troll]!.attachedTo?.id, s.objects[harold]!.attachedTo?.id]).toEqual([a, b]);
    const taps = (x: string) => legalActions(s, 'alice').filter((y) => y.type === 'activate_mana' && y.object === x);
    const green = taps(a!).map((y) => act(structuredClone(s), y)).map((x) => x.players.alice!.pool.G);
    expect(green).toContain(2);
    const three = taps(b!).map((y) => settle(act(structuredClone(s), y))).find((x) => (x.players.alice!.counters?.rad ?? 0) > 0)!;
    expect([three.players.alice!.counters!.rad, spent(three)]).toEqual([2, 3]);
    mana(s);
    const t = useIts(s, a!);
    const token = tokens(t, 'alice', 'Troll Warrior Token')[0]!;
    expect([size(t, token), has(t, token, 'trample'), t.objects[token]!.tapped, zones(t, a!, troll)]).toEqual([[4, 4], true, true, ['graveyard', 'graveyard']]);
  });

  it('what has lost its abilities says nothing as it dies (CR 603.10a)', () => {
    const g = game(['Bronzehide Lion', BEAR, free('Hush', 'Instant', 'Target creature loses all abilities until end of turn.'), WRATH, card('Calm', 'Enchantment', '{0}', 'All creatures lose all abilities.'), free('Void', 'Sorcery', 'Destroy all nonland permanents.')]);
    const lion = field(g, 'Bronzehide Lion');
    field(g, 'Bear');
    expect(zone(dies(say(structuredClone(g), 'Hush', aim(lion)).g, lion), lion)).toBe('graveyard');
    expect(zone(dies(structuredClone(g), lion, first), lion)).toBe('battlefield');
    field(g, 'Calm');
    expect(zone(dies(structuredClone(g), lion, first), lion)).toBe('graveyard');
    expect(zone(say(g, 'Void', {}, first).g, lion)).toBe('graveyard');
  });

  it('Princess Yue: the Moon', () => {
    const g = game(['Princess Yue']);
    const yue = field(g, 'Princess Yue');
    const s = dies(g, yue);
    expect([zone(s, yue), s.objects[yue]!.tapped, [...now(s, yue).types], now(s, yue).name, [...now(s, yue).supertypes]]).toEqual(['battlefield', true, ['Land'], 'Moon', ['Legendary']]);
    s.objects[yue]!.tapped = false;
    const t = act(s, legalActions(s, 'alice').find((a) => a.type === 'activate_mana' && a.object === yue)!);
    expect(t.players.alice!.pool.C).toBe(1);
  });

  it('Endless Whispers: to an opponent at the end step', () => {
    const g = game(['Endless Whispers', BEAR]);
    field(g, 'Endless Whispers');
    const [mine_, his] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    const s = dies(dies(g, mine_, to(bob)), his, to(alice));
    expect(zones(s, mine_, his)).toEqual(['graveyard', 'graveyard']);
    const t = later(s);
    expect([zones(t, mine_, his), owner(t, mine_, his)]).toEqual([['battlefield', 'battlefield'], ['bob', 'alice']]);
  });

  it('Rescue from the Underworld: both, at your next upkeep', () => {
    const g = game(['Rescue from the Underworld', BEAR, TITAN]);
    mana(g);
    const [bear, titan] = [field(g, 'Bear'), yard(g, 'Titan')];
    const { g: s, id } = say(g, 'Rescue from the Underworld', { ...aim(titan), costs: { sacrifice: [bear] } });
    expect(zones(s, bear, titan, id)).toEqual(['graveyard', 'graveyard', 'exile']);
    expect(zones(later(s), bear, titan)).toEqual(['graveyard', 'graveyard']);
    expect(zones(mine(s), bear, titan)).toEqual(['battlefield', 'battlefield']);
  });

  it('Dawnbreak Reclaimer: one for each', () => {
    const g = game(['Dawnbreak Reclaimer', BEAR, TITAN]);
    field(g, 'Dawnbreak Reclaimer');
    const [his, my, other] = [yard(g, 'Titan', 'bob'), yard(g, 'Bear'), yard(g, 'Bear')];
    const seen: string[] = [];
    const pick = picks((p) => (seen.push(p.player), [p.candidates.includes(my) ? my : his]));
    const s = later(structuredClone(g), { ...yes, ...pick });
    expect([zones(s, his, my, other), owner(s, his, my), seen]).toEqual([['battlefield', 'battlefield', 'graveyard'], ['bob', 'alice'], ['bob']]);
    expect(zones(later(g, { ...NO, ...pick }), his, my)).toEqual(['graveyard', 'graveyard']);
  });

  it('The Beamtown Bullies: a guest on that player’s turn', () => {
    const g = game(['The Beamtown Bullies', TITAN], { players: 3 });
    const [bullies, titan] = [field(g, 'The Beamtown Bullies'), yard(g, 'Titan')];
    refused(() => activate(structuredClone(g), bullies, /Target opponent/, { targets: [[bob], [obj(titan)]] }));
    let s = until(g, 'bob', 'upkeep');
    while (s.priority !== 'alice') s = pass(s);
    refused(() => activate(structuredClone(s), bullies, /Target opponent/, { targets: [[carol], [obj(titan)]] }));
    const t = activate(s, bullies, /Target opponent/, { targets: [[bob], [obj(titan)]] });
    expect([zone(t, titan), owner(t, titan), has(t, titan, 'haste')]).toEqual(['battlefield', ['bob'], true]);
    const u = settle(t, calm, (x) => x.pending?.kind === 'declare_attackers');
    const hits = (target: object) => () => act(structuredClone(u), { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [{ attacker: titan, target }] } } as never);
    refused(hits(alice));
    refused(() => act(structuredClone(u), { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [] } } as never));
    expect(zone(until(hits(carol)(), 'carol', 'upkeep'), titan)).toBe('exile');
  });

  it('Gluttonous Hellkite: grows with what was sacrificed', () => {
    const g = game(['Gluttonous Hellkite', BEAR], { players: 3 });
    mana(g);
    field(g, 'Bear', 'bob');
    for (let i = 0; i < 3; i++) field(g, 'Bear', 'carol');
    const { g: s, id } = say(g, 'Gluttonous Hellkite', { x: 2 }, { ...firsts, ...first });
    expect([zone(s, id), counters(s, id), size(s, id), s.zones.battlefield.length]).toEqual(['battlefield', 6, [9, 9], 2]);
  });
});

describe('from exile and the library', () => {
  it('Gorex, the Tombshell: cards from the graveyard, and one back at random', () => {
    const g = game(['Gorex, the Tombshell', BEAR, ZIP]);
    const [a, b, c] = [yard(g, 'Bear'), yard(g, 'Bear'), yard(g, 'Zip')];
    g.players.alice!.pool.B = 4;
    const id = give(g, 'alice', 'Gorex, the Tombshell', 'hand');
    refused(() => act(structuredClone(g), { type: 'cast', player: 'alice', object: id, autoTap: true } as never));
    refused(() => act(structuredClone(g), { type: 'cast', player: 'alice', object: id, autoTap: true, costs: { exile: [a, c] } } as never));
    const s = settle(act(g, { type: 'cast', player: 'alice', object: id, autoTap: true, costs: { exile: [a, b] } } as never));
    expect(zones(s, id, a, b)).toEqual(['battlefield', 'exile', 'exile']);
    const t = dies(s, id);
    expect(zones(t, a, b).sort()).toEqual(['exile', 'hand']);
  });

  it('Jacob Hauken, Hauken’s Insight: one free play a turn', () => {
    const NAME = 'Jacob Hauken, Inspector // Hauken\'s Insight';
    const g = game([NAME, TITAN, free('Costly Titan', 'Creature — Giant', '', { manaCost: '{9}', power: '9', toughness: '9' }), HILL]);
    const jacob = field(g, NAME);
    mana(g);
    const top = give(g, 'alice', 'Titan', 'hand');
    onTop(g, 'alice', 'Hill');
    const s = activate(g, jacob, /Draw a card/, {}, { ...pay(true), ...these(top) });
    expect([s.objects[jacob]!.face, zone(s, top), !!s.objects[top]!.hiddenFor]).toEqual([1, 'exile', true]);
    expect(casts(s, top).length).toBe(1);
    drain(s);
    onTop(s, 'alice', 'Hill');
    const t = mine(s);
    const exiled = t.zones.exile.filter((x) => x !== top);
    expect([exiled.length, casts(t, top).length, casts(t, exiled[0]!).length]).toEqual([1, 1, 1]);
    const u = settle(act(t, casts(t, exiled[0]!)[0]!));
    expect([zone(u, exiled[0]!), casts(u, top).length]).toEqual(['battlefield', 0]);
  });

  it('Intet, the Dreamer: as long as she stays', () => {
    const g = game(['Intet, the Dreamer', TITAN]);
    const intet = field(g, 'Intet, the Dreamer');
    const [top] = onTop(g, 'alice', 'Titan');
    lands(g, 'alice', 3, 'Island');
    const s = at2(g, [intet], pay(true));
    expect([zone(s, top!), casts(s, top!).length]).toEqual(['exile', 1]);
    const t = mine(s, { ...NO });
    expect(casts(t, top!).length).toBe(1);
    expect(casts(dies(t, intet), top!).length).toBe(0);
  });

  it('Black Widow, Super Spy: a counter or the card', () => {
    const g = game(['Black Widow, Super Spy', card('Blue', 'Creature — Fish', '{U}{U}', '', { power: '2', toughness: '2', colors: ['U'] }), HILL]);
    const widow = field(g, 'Black Widow, Super Spy');
    const [, , blue] = onTop(g, 'bob', 'Hill', 'Hill', 'Blue');
    const a = at2(structuredClone(g), [widow], yes);
    expect([counters(a, widow), zone(a, blue!), casts(a, blue!).length]).toEqual([1, 'exile', 0]);
    lands(g, 'alice', 2);
    const b = at2(g, [widow], NO);
    expect([counters(b, widow), casts(b, blue!).length]).toEqual([0, 1]);
    expect(casts(later(b), blue!).length).toBe(0);
  });

  it('Lukka, Coppercoat Outcast: with a Lukka', () => {
    const g = game(['Lukka, Coppercoat Outcast', BEAR, ZIP]);
    const lukka = field(g, 'Lukka, Coppercoat Outcast');
    g.objects[lukka]!.counters.loyalty = 5;
    const [bear, zip, two] = onTop(g, 'alice', 'Bear', 'Zip', 'Bear');
    const s = activate(g, lukka, /Exile the top three/);
    expect([zones(s, bear!, zip!, two!), casts(s, bear!).length, casts(s, zip!).length]).toEqual([['exile', 'exile', 'exile'], 1, 0]);
    const t = mine(s);
    expect(casts(t, two!).length).toBe(1);
    t.objects[lukka]!.counters.loyalty = 0;
    const u = say(t, 'Zip').g;
    expect([zone(u, lukka), casts(u, two!).length]).toEqual(['graveyard', 0]);
  });

  it('Cemetery Illuminator: a shared card type, once', () => {
    const g = game(['Cemetery Illuminator', BEAR, ZIP]);
    mana(g);
    const gone = yard(g, 'Bear', 'bob');
    const [bear, zip] = onTop(g, 'alice', 'Bear', 'Zip');
    const { g: s } = say(g, 'Cemetery Illuminator', {}, these(gone));
    expect([zone(s, gone), casts(s, bear!).length]).toEqual(['exile', 1]);
    const t = settle(act(structuredClone(s), casts(s, bear!)[0]!));
    expect([zone(t, bear!), casts(t, zip!).length]).toEqual(['battlefield', 0]);
    const [next] = onTop(t, 'alice', 'Bear');
    expect(casts(t, next!).length).toBe(0);
    const [other] = onTop(s, 'alice', 'Zip');
    expect(casts(s, other!).length).toBe(0);
  });

  it('Talent of the Telepath: one, or two with spell mastery', () => {
    const g = game(['Talent of the Telepath', ZIP, BEAR]);
    mana(g);
    const top = onTop(g, 'bob', 'Zip', 'Bear', 'Zip', 'Zip', 'Bear', 'Bear', 'Bear');
    const go = (x: GameState) => say(x, 'Talent of the Telepath', at_('bob'), { ...yes, ...every }).g;
    const s = go(structuredClone(g));
    expect([life(s, 'alice', 'bob'), top.map((x) => zone(s, x)).every((z) => z === 'graveyard')]).toEqual([[21, 20], true]);
    yard(g, 'Zip');
    yard(g, 'Zip');
    expect(life(go(g), 'alice')).toEqual([22]);
  });

  it('Rod of Absorption: keeps what resolves, and lets them out', () => {
    const g = game(['Rod of Absorption', ZIP, card('Three', 'Sorcery', '{3}', 'You gain 3 life.')]);
    mana(g);
    const rod = field(g, 'Rod of Absorption');
    const { g: a, id: zip } = say(g, 'Zip');
    const { g: s, id: three } = say(a, 'Three');
    expect(zones(s, zip, three)).toEqual(['exile', 'exile']);
    const few = activate(structuredClone(s), rod, /cast any number/, { x: 2 }, { ...yes, ...every });
    expect(life(few, 'alice')).toEqual([25]);
    expect(life(activate(s, rod, /cast any number/, { x: 3 }, { ...yes, ...every }), 'alice')).toEqual([28]);
  });

  it('Ziatora’s Envoy: a land, a cheap spell, or the hand', () => {
    const g = game(["Ziatora's Envoy", card('Five', 'Sorcery', '{5}', 'You gain 5 life.'), card('Six', 'Sorcery', '{6}', 'You gain 6 life.'), HILL]);
    const envoy = field(g, "Ziatora's Envoy");
    const go = (name: string, replies: Kinds) => {
      const x = structuredClone(g);
      const [top] = onTop(x, 'alice', name);
      const s = at2(x, [envoy], replies);
      return [zone(s, top!), life(s, 'alice')[0]];
    };
    const all_ = { ...yes, ...every };
    expect([go('Five', all_), go('Six', all_), go('Hill', all_), go('Five', { ...no_, ...none_ })]).toEqual([
      ['graveyard', 25],
      ['hand', 20],
      ['battlefield', 20],
      ['hand', 20],
    ]);
  });

  it('Guided Passage: the opponent’s choice of three', () => {
    const g = game(['Guided Passage', BEAR, TITAN, ZIP, HILL]);
    mana(g);
    g.zones.library.alice = [];
    const [bear, titan, zip, hill] = onTop(g, 'alice', 'Bear', 'Titan', 'Zip', 'Hill');
    const seen: string[] = [];
    const { g: s } = say(g, 'Guided Passage', {}, picks((p) => (seen.push(p.player), [p.candidates.at(-1)!])));
    expect([zones(s, bear!, titan!, zip!, hill!), new Set(seen)]).toEqual([['library', 'hand', 'hand', 'hand'], new Set(['bob'])]);
  });

  it('Helm of Obedience: until a creature, or X cards', () => {
    const g = game(['Helm of Obedience', ZIP, BEAR]);
    mana(g);
    const helm = field(g, 'Helm of Obedience');
    const [a, bear, c] = onTop(g, 'bob', 'Zip', 'Bear', 'Zip');
    const s = activate(structuredClone(g), helm, /mills/, { x: 3, ...at_('bob') }, first);
    expect([zones(s, a!, bear!, c!, helm), owner(s, bear!)]).toEqual([['graveyard', 'battlefield', 'library', 'graveyard'], ['alice']]);
    const t = activate(structuredClone(g), helm, /mills/, { x: 1, ...at_('bob') }, first);
    expect(zones(t, a!, bear!, helm)).toEqual(['graveyard', 'library', 'battlefield']);
    refused(() => activate(g, helm, /mills/, { x: 0, ...at_('bob') }));
  });

  it('Arbiter of the Ideal: an enchantment too', () => {
    const g = game(['Arbiter of the Ideal', BEAR, ZIP]);
    const arbiter = field(g, 'Arbiter of the Ideal');
    const go = (name: string) => {
      const x = structuredClone(g);
      x.objects[arbiter]!.tapped = true;
      const y = until(x, 'bob', 'end');
      const [top] = onTop(y, 'alice', name);
      return { s: until(y, 'alice', 'upkeep', yes), top: top! };
    };
    const a = go('Bear');
    expect([zone(a.s, a.top), [...now(a.s, a.top).types].sort(), counters(a.s, a.top, 'manifestation')]).toEqual(['battlefield', ['Creature', 'Enchantment'], 1]);
    const b = go('Zip');
    expect(zone(b.s, b.top)).toBe('library');
  });

  it('Paranormal Analyst: the other card', () => {
    const g = game(['Paranormal Analyst', free('Dread', 'Sorcery', 'Manifest dread.'), BEAR, ZIP]);
    field(g, 'Paranormal Analyst');
    const [bear, zip] = onTop(g, 'alice', 'Bear', 'Zip');
    const { g: s } = say(g, 'Dread', {}, these(bear!));
    expect(zones(s, bear!, zip!)).toEqual(['battlefield', 'hand']);
  });

  it('Pair o’ Dice Lost: as much as was rolled', () => {
    const g = game(["Pair o' Dice Lost", BEAR, card('Six', 'Sorcery', '{6}', 'You gain 6 life.')]);
    mana(g);
    const cards_ = [yard(g, 'Six'), yard(g, 'Six'), yard(g, 'Bear')];
    const back = (s: GameState) => cards_.filter((x) => zone(s, x) === 'hand').length;
    const go = (want: string[]) => (x: GameState) => say(x, "Pair o' Dice Lost", {}, picks((p) => want.filter((y) => p.candidates.includes(y)))).g;
    expect(back(rolled(g, go([cards_[0]!, cards_[2]!]), (s) => back(s) === 2))).toBe(2);
    let most = 0;
    for (let seed = 1; seed < 40; seed++) {
      const x = structuredClone(g);
      (x as unknown as { rng: number }).rng = seed * 7919;
      try {
        most = Math.max(most, back(go(cards_)(x)));
      } catch {
        // More than was rolled.
      }
    }
    expect(most).toBeLessThanOrEqual(3);
  });

  it('Vault 112, Vault 21: the third chapters', () => {
    const g = game(['Vault 112: Sadistic Simulation', TITAN, HILL]);
    g.players.alice!.counters = { energy: 3 } as never;
    g.zones.library.alice = [];
    onTop(g, 'alice', ...Array.from({ length: 8 }, () => 'Titan'));
    const paid = { ...yes, ...first, pay: { kind: 'pay', pay: true, x: 2 } } as never as Kinds;
    const { g: s } = chapter(g, 'Vault 112: Sadistic Simulation', 3, paid);
    expect([s.players.alice!.counters!.energy, s.zones.exile.length, s.zones.battlefield.filter((x) => now(s, x).name === 'Titan').length]).toEqual([1, 1, 1]);
    const h = game(['Vault 21: House Gambit', card('One', 'Instant', '{1}', 'You gain 1 life.'), card('Uno', 'Instant', '{R}', 'You gain 1 life.'), card('Two', 'Instant', '{2}', 'You gain 1 life.'), HILL]);
    h.zones.library.alice = [];
    onTop(h, 'alice', 'Hill', 'Hill', 'Hill');
    const ids = ['One', 'Uno', 'One', 'Two', 'Hill'].map((n) => give(h, 'alice', n, 'hand'));
    const { g: t } = chapter(h, 'Vault 21: House Gambit', 3, every);
    expect([tokens(t, 'alice', 'Treasure').length, zones(t, ...ids).every((z) => z === 'hand')]).toEqual([3, true]);
  });
});

describe('combat and damage', () => {
  it('Suppressor Skyguard: spared somebody else', () => {
    const g = game(['Suppressor Skyguard', BEAR], { players: 3 });
    field(g, 'Suppressor Skyguard');
    const [a, b] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    expect(life(raid(structuredClone(g), [a, b]), 'alice')).toEqual([20]);
    const t = settle(until(g, 'bob', 'main1'), {}, (x) => x.pending?.kind === 'declare_attackers');
    const both = act(t, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [{ attacker: a, target: alice }, { attacker: b, target: carol }] } } as never);
    expect(life(settle(both, calm, (x) => x.step === 'main2'), 'alice', 'carol')).toEqual([18, 18]);
  });

  it('Delirium: turned on its player', () => {
    const g = game(['Delirium', TITAN]);
    const titan = field(g, 'Titan', 'bob');
    const mine_ = field(g, 'Titan');
    let s = until(g, 'bob', 'upkeep');
    while (s.priority !== 'alice') s = pass(s);
    mana(s);
    refused(() => say(structuredClone(s), 'Delirium', aim(mine_)));
    const { g: t } = say(s, 'Delirium', aim(titan));
    expect([life(t, 'bob'), t.objects[titan]!.tapped]).toEqual([[13], true]);
  });

  it('Power Surge: lands left untapped as the turn began', () => {
    const g = game(['Power Surge']);
    field(g, 'Power Surge');
    const ids = lands(g, 'bob', 3);
    g.objects[ids[0]!]!.tapped = true;
    expect(life(until(g, 'bob', 'draw'), 'bob')).toEqual([18]);
  });

  it('Overclocked Electromancer: the excess', () => {
    const g = game(['Overclocked Electromancer', beast('Cub', 'Bear', '{0}', { power: '1', toughness: '1' })]);
    const wizard = field(g, 'Overclocked Electromancer');
    const cub = field(g, 'Cub', 'bob');
    const s = until(blocking(g, [wizard], [[cub, wizard]]), 'alice', 'main2');
    expect(s.players.alice!.counters?.energy).toBe(3);
  });

  it('Labyrinth Raptor: one of the blockers', () => {
    const g = game(['Labyrinth Raptor', BEAR]);
    const raptor = field(g, 'Labyrinth Raptor');
    const [a, b, idle] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    const s = blocking(g, [raptor], [[a, raptor], [b, raptor]], { ...firsts, sacrifice: ((p: { candidates: string[] }) => (expect(p.candidates.sort()).toEqual([a, b].sort()), { kind: 'sacrifice', objects: [b] })) as never });
    expect(zones(s, a, b, idle)).toEqual(['battlefield', 'graveyard', 'battlefield']);
  });

  it('Prismatic Strands: that color', () => {
    const RED = free('Zap', 'Instant', 'Zap deals 3 damage to any target.', { colors: ['R'] });
    const g = game(['Prismatic Strands', RED, BURN]);
    mana(g);
    const red = { ...COLOR('R') };
    const { g: s } = say(g, 'Prismatic Strands', {}, red);
    const a = say(s, 'Zap', at_('bob')).g;
    expect(life(say(a, 'Burn', at_('bob')).g, 'bob')).toEqual([18]);
    expect(life(say(mine(a), 'Zap', at_('bob')).g, 'bob')).toEqual([17]);
  });

  it('Cait, Cage Brawler: the dearest discard', () => {
    const g = game(['Cait, Cage Brawler', TITAN, card('Four', 'Sorcery', '{4}', 'You gain 1 life.'), card('Two', 'Sorcery', '{2}', 'You gain 1 life.')]);
    const cait = field(g, 'Cait, Cage Brawler');
    const go = (my: string, his: string) => {
      const x = structuredClone(g);
      const each: Record<string, string> = { alice: give(x, 'alice', my, 'hand'), bob: give(x, 'bob', his, 'hand') };
      const drop = ((p: { player: string }) => ({ kind: 'discard', objects: [each[p.player]!] })) as never;
      const s = attacking(x, [cait], { discard: drop });
      return [counters(s, cait), s.zones.graveyard.alice!.length, s.zones.graveyard.bob!.length];
    };
    expect([go('Four', 'Two'), go('Two', 'Two'), go('Two', 'Four')]).toEqual([[2, 1, 1], [2, 1, 1], [0, 1, 1]]);
  });

  it('Kellan, Planar Trailblazer: a detective, then a rogue', () => {
    const g = game(['Kellan, Planar Trailblazer', ZIP]);
    mana(g);
    const kellan = field(g, 'Kellan, Planar Trailblazer');
    const s = activate(g, kellan, /is a Scout/);
    expect([...now(s, kellan).subtypes].sort()).toEqual(['Detective', 'Faerie', 'Human']);
    const [top] = onTop(s, 'alice', 'Zip');
    const t = at2(structuredClone(s), [kellan]);
    expect([zone(t, top!), casts(t, top!).length]).toEqual(['exile', 1]);
    mana(s);
    const u = activate(s, kellan, /is a Detective/);
    expect([size(u, kellan), has(u, kellan, 'double_strike'), [...now(u, kellan).subtypes].sort()]).toEqual([[3, 2], true, ['Faerie', 'Human', 'Rogue']]);
  });

  it('Turncoat Kunoichi: for good with sneak', () => {
    const g = game(['Turncoat Kunoichi', BEAR]);
    mana(g);
    const his = field(g, 'Bear', 'bob');
    const { g: s, id } = say(structuredClone(g), 'Turncoat Kunoichi', {}, onto(his));
    expect([zone(s, his), zone(dies(s, id), his)]).toEqual(['exile', 'battlefield']);
    const mine_ = field(g, 'Bear');
    const fox = give(g, 'alice', 'Turncoat Kunoichi', 'hand');
    const t = blocking(g, [mine_], []);
    mana(t);
    const a = casts(t, fox)[0]!;
    const u = settle(act(t, { ...a, costs: { returned: [mine_] } } as never), onto(his));
    expect([zone(u, his), zone(dies(u, fox), his)]).toEqual(['exile', 'exile']);
  });
});

describe('what is offered and what isn’t', () => {
  it('Tablet of the Guilds, Seal of the Guildpact: two colors', () => {
    const colored = (name: string, colors: string[], cost: string) => card(name, 'Sorcery', cost, 'You gain 10 life.', { colors });
    const g = game(['Tablet of the Guilds', 'Seal of the Guildpact', colored('Blue One', ['U'], '{3}{U}'), colored('Gold One', ['W', 'U'], '{3}{W}{U}'), colored('Red One', ['R'], '{3}{R}')]);
    mana(g);
    const pair = option((p) => p.options.find((o) => /white and blue/i.test(o)) ?? p.options[0]!);
    const chosen = { ...pair, ...enters_({ choice: 'white and blue' }) };
    const s = say(g, 'Tablet of the Guilds', {}, chosen).g;
    const gained = (x: GameState, name: string) => life(say(structuredClone(x), name).g, 'alice')[0]! - 20;
    expect(['Blue One', 'Gold One', 'Red One'].map((n) => gained(s, n))).toEqual([11, 12, 10]);
    const t = say(g, 'Seal of the Guildpact', {}, chosen).g;
    const cost = (name: string) => {
      const x = structuredClone(t);
      mana(x);
      return 120 - spent(say(x, name).g);
    };
    expect(['Blue One', 'Gold One', 'Red One'].map(cost)).toEqual([3, 3, 4]);
  });

  it('Ward of Bones: more than you', () => {
    const g = game(['Ward of Bones', BEAR, ZIP, HILL]);
    field(g, 'Ward of Bones');
    const [bear, zip, hill] = [give(g, 'bob', 'Bear', 'hand'), give(g, 'bob', 'Zip', 'hand'), give(g, 'bob', 'Hill', 'hand')];
    const offered = (x: GameState) => [bear, zip, hill].map((c) => casts(x, c, 'bob').length);
    const s = later(g);
    expect(offered(s)).toEqual([1, 1, 1]);
    field(s, 'Bear', 'bob');
    lands(s, 'bob', 1);
    expect(offered(s)).toEqual([0, 1, 0]);
    field(s, 'Bear');
    lands(s, 'alice', 1);
    expect(offered(s)).toEqual([1, 1, 1]);
  });

  it('Dream Halls: a card of that color, for anyone', () => {
    const colored = (name: string, colors: string[]) => card(name, 'Sorcery', '{9}', 'You gain 10 life.', { colors });
    const g = game(['Dream Halls', colored('Blue Nine', ['U']), colored('Red Nine', ['R']), colored('Grey Nine', [])]);
    field(g, 'Dream Halls');
    const [a, b] = [give(g, 'alice', 'Blue Nine', 'hand'), give(g, 'alice', 'Red Nine', 'hand')];
    expect(casts(g, a).length).toBe(0);
    const c = give(g, 'alice', 'Blue Nine', 'hand');
    const one = casts(g, a)[0]!;
    refused(() => act(structuredClone(g), { ...one, costs: { discard: [b] } } as never));
    const s = settle(act(structuredClone(g), { ...one, costs: { discard: [c] } } as never));
    expect([life(s, 'alice'), zones(s, a, c, b)]).toEqual([[30], ['graveyard', 'graveyard', 'hand']]);
    const t = later(g);
    const [d, e] = [give(t, 'bob', 'Red Nine', 'hand'), give(t, 'bob', 'Red Nine', 'hand')];
    const u = settle(act(t, { ...casts(t, d, 'bob')[0]!, costs: { discard: [e] } } as never));
    expect(life(u, 'bob')).toEqual([30]);
  });

  it('Timber Paladin: one, two or three Auras', () => {
    const g = game(['Timber Paladin', card('Rag', 'Enchantment — Aura', '{0}', 'Enchant creature')]);
    const knight = field(g, 'Timber Paladin');
    const sizes = [size(g, knight)];
    for (let i = 0; i < 4; i++) {
      wear(g, 'Rag', knight);
      sizes.push(size(g, knight));
    }
    expect([sizes, has(g, knight, 'vigilance'), has(g, knight, 'trample')]).toEqual([[[1, 1], [3, 3], [5, 5], [10, 10], [10, 10]], true, true]);
  });

  it('Tesak, Judith’s Hellhound: unleashed dogs', () => {
    const g = game(["Tesak, Judith's Hellhound", beast('Pup', 'Dog'), BEAR]);
    field(g, "Tesak, Judith's Hellhound");
    const plus1 = { ...yes, ...enters_({ pay: true }) };
    const { g: s, id: pup } = say(g, 'Pup', {}, plus1);
    const { g: t, id: bear } = say(s, 'Bear', {}, plus1);
    expect([counters(t, pup), has(t, pup, 'haste'), counters(t, bear)]).toEqual([1, true, 0]);
    const his = field(t, 'Bear', 'bob');
    const u = settle(until(t, 'bob', 'main1'), {}, (x) => x.pending?.kind === 'declare_attackers');
    const v = settle(act(u, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [{ attacker: his, target: alice }] } } as never), {}, (x) => x.pending?.kind === 'declare_blockers');
    const block = (x: string) => () => act(structuredClone(v), { type: 'choose', player: 'alice', answer: { kind: 'declare_blockers', blocks: [{ blocker: x, attacker: his }] } } as never);
    refused(block(pup));
    block(bear)();
  });
});

describe('spells and what follows them', () => {
  it('Demonic Covenant: two alike', () => {
    const g = game(['Demonic Covenant', BEAR, ZIP, card('Golem', 'Artifact Creature — Golem', '{0}', '', { power: '1', toughness: '1' })]);
    const pact = field(g, 'Demonic Covenant');
    const go = (...names: string[]) => {
      const x = structuredClone(g);
      onTop(x, 'alice', ...names);
      return zone(later(x), pact);
    };
    expect([go('Bear', 'Bear'), go('Bear', 'Zip'), go('Bear', 'Golem'), go('Zip', 'Zip')]).toEqual(['graveyard', 'battlefield', 'battlefield', 'graveyard']);
  });

  it('Ingenious Mastery, Fervent Mastery: the cheaper way has its price', () => {
    const g = game(['Ingenious Mastery', 'Fervent Mastery', ZIP]);
    mana(g);
    const was = hand(g);
    const plain = say(structuredClone(g), 'Ingenious Mastery', { x: 2 }).g;
    expect([hand(plain) - was, tokens(plain, 'bob', 'Treasure').length]).toEqual([2, 0]);
    const x = structuredClone(g);
    const id = give(x, 'alice', 'Ingenious Mastery', 'hand');
    const alt = casts(x, id).find((a) => (a as { alt?: unknown }).alt)!;
    const s = settle(act(x, alt), { scry: ((p: { objects?: string[]; candidates?: string[] }) => ({ kind: 'scry', top: p.objects ?? p.candidates ?? [], bottom: [] })) as never });
    expect([hand(s) - was, tokens(s, 'bob', 'Treasure').length]).toEqual([3, 2]);
    for (let i = 0; i < 2; i++) give(g, 'bob', 'Zip', 'hand');
    const f = give(g, 'alice', 'Fervent Mastery', 'hand');
    const cheap = casts(g, f).find((a) => (a as { alt?: unknown }).alt)!;
    const his = g.zones.hand.bob!.slice();
    const t = settle(act(g, cheap), { ...find(), ...every, discard: ((p: { player: string }, y: GameState) => ({ kind: 'discard', objects: y.zones.hand[p.player]!.slice(0, 2) })) as never });
    expect([t.zones.graveyard.bob!.length > 0, hand(t, 'bob')]).toEqual([true, his.length]);
  });

  it('Hollow Marauder: whoever kept the good ones', () => {
    const g = game(['Hollow Marauder', card('Four', 'Sorcery', '{4}', 'You gain 1 life.'), ZIP], { players: 3 });
    mana(g);
    for (const p of ['bob', 'carol']) g.zones.hand[p] = [];
    give(g, 'bob', 'Four', 'hand');
    give(g, 'carol', 'Zip', 'hand');
    const was = hand(g);
    const { g: s } = say(g, 'Hollow Marauder', {}, { ...firsts, ...to(bob, carol) });
    expect([hand(s) - was, hand(s, 'bob'), hand(s, 'carol')]).toEqual([1, 0, 0]);
  });

  it('Fatal Grudge: of the same type', () => {
    const g = game(['Fatal Grudge', BEAR, card('Relic', 'Artifact', '{0}', '')], { players: 3 });
    mana(g);
    const my = field(g, 'Bear');
    const [a, relic, c] = [field(g, 'Bear', 'bob'), field(g, 'Relic', 'bob'), field(g, 'Relic', 'carol')];
    const { g: s } = say(g, 'Fatal Grudge', { costs: { sacrifice: [my] } }, first);
    expect(zones(s, my, a, relic, c)).toEqual(['graveyard', 'graveyard', 'battlefield', 'battlefield']);
  });

  it('Resplendent Marshal: its kin', () => {
    const g = game(['Resplendent Marshal', BEAR, beast('Cub', 'Bear'), beast('Imp', 'Imp')]);
    mana(g);
    const [cub, imp, gone] = [field(g, 'Cub'), field(g, 'Imp'), yard(g, 'Bear')];
    const { g: s, id } = say(g, 'Resplendent Marshal', {}, { ...yes, ...these(gone) });
    expect([zone(s, gone), [cub, imp, id].map((x) => counters(s, x))]).toEqual(['exile', [1, 0, 0]]);
  });

  it('Cloudspire Coordinator: mounts and vehicles this turn', () => {
    const g = game(['Cloudspire Coordinator', card('Cart', 'Artifact — Vehicle', '{0}', 'Crew 1', { power: '3', toughness: '3' }), beast('Pony', 'Mount'), BEAR]);
    const boss = field(g, 'Cloudspire Coordinator');
    const s = ['Cart', 'Pony', 'Bear'].reduce((x, n) => say(x, n).g, g);
    const t = activate(s, boss, /Create X/);
    expect(tokens(t, 'alice', 'Pilot Token').length).toBe(2);
  });

  it('Rubble Rouser: mana, and a point to each opponent', () => {
    const g = game(['Rubble Rouser', ZIP], { players: 3 });
    const dwarf = field(g, 'Rubble Rouser');
    const gone = yard(g, 'Zip');
    const a = legalActions(g, 'alice').find((x) => x.type === 'activate_mana' && x.object === dwarf)!;
    const s = act(g, { ...a, costs: { exile: [gone] } } as never);
    expect([zone(s, gone), s.players.alice!.pool.R]).toEqual(['exile', 1]);
    expect(life(settle(s, {}, (x) => !x.stack.length && !x.pending), 'alice', 'bob', 'carol')).toEqual([20, 19, 19]);
  });

  it('Zur’s Weirding: anyone may stop a draw', () => {
    const g = game(["Zur's Weirding", BEAR, ZIP], { players: 3 });
    field(g, "Zur's Weirding");
    const s = later(structuredClone(g), NO);
    expect(hand(s, 'bob')).toBe(hand(g, 'bob') + 1);
    const [top] = onTop(g, 'bob', 'Bear');
    const asked: string[] = [];
    const t = later(g, { ...calm, pay: ((p: { player: string }) => (asked.push(p.player), { kind: 'pay', pay: p.player === 'alice' })) as never });
    expect([zone(t, top!), life(t, 'alice', 'carol'), hand(t, 'bob')]).toEqual(['graveyard', [18, 20], hand(g, 'bob')]);
    expect(asked).not.toContain('bob');
  });
});

describe('another target', () => {
  it('Ulvenwald Tracker: may choose itself to be fought', () => {
    const g = game(['Ulvenwald Tracker', TITAN]);
    mana(g);
    const [tracker, titan] = [field(g, 'Ulvenwald Tracker'), field(g, 'Titan')];
    const s = activate(structuredClone(g), tracker, /fights/, { targets: [[obj(titan)], [obj(tracker)]] });
    expect([zone(s, tracker), s.objects[titan]!.damage]).toEqual(['graveyard', 1]);
    refused(() => activate(g, tracker, /fights/, { targets: [[obj(titan)], [obj(titan)]] }));
  });

  it('Judith, Carnage Connoisseur: a spell with deathtouch and lifelink', () => {
    const g = game(['Judith, Carnage Connoisseur', TITAN, BURN]);
    field(g, 'Judith, Carnage Connoisseur');
    const titan = field(g, 'Titan', 'bob');
    const { g: s } = say(g, 'Burn', aim(titan), { trigger_targets: { kind: 'trigger_targets', modes: [0], targets: [] } as never });
    expect([zone(s, titan), life(s, 'alice')]).toEqual(['graveyard', [22]]);
  });
});
