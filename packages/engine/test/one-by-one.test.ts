import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CardDef } from '@mtg/schema';
import type { ScryfallCard } from '@mtg/compiler';
import { legalActions, type Action, type GameState, type PlayerId } from '../src/index.js';
import { act, give, illegal, makeCard, start, toStep } from './helpers.js';
import { at, on, PLAIN, settle, vanilla, type Reply } from './cedh.js';

/**
 * Cards whose sentences few others share, read one by one (compiler: grammar/sets.ts, odd.ts, other-words.ts), as printed
 * (one-by-one-cards.json).
 */
const raw = JSON.parse(readFileSync(new URL('./one-by-one-cards.json', import.meta.url), 'utf8')) as (Partial<ScryfallCard> & { name: string; type_line: string })[];
const CARD: Record<string, CardDef> = Object.fromEntries(raw.map((c) => [c.name, makeCard(c)]));
/** The same card, cast for nothing. */
const free = (name: string): CardDef => makeCard({ ...raw.find((c) => c.name === name)!, mana_cost: '{0}' });

const MORE = [
  vanilla('Giant', 'Creature — Giant', '{4}{R}', '', { power: '5', toughness: '5' }),
  vanilla('Ogre', 'Creature — Ogre', '{2}{R}', '', { power: '3', toughness: '3' }),
  vanilla('Cat', 'Creature — Cat', '{W}', '', { power: '1', toughness: '1' }),
  vanilla('Legend', 'Legendary Creature — Human', '{R}{W}', '', { power: '2', toughness: '2' }),
  vanilla('Sword', 'Artifact — Equipment', '{1}', 'Equipped creature gets +1/+0.\nEquip {1}'),
  vanilla('Shrine', 'Enchantment', '{1}{W}'),
  vanilla('Treasure Maker', 'Sorcery', '{0}', 'Create a Treasure token.'),
  vanilla('Free Draw', 'Instant', '{0}', 'Draw a card.'),
  vanilla('Pain', 'Sorcery', '{0}', 'Pain deals 3 damage to any target.'),
  vanilla('Edict', 'Sorcery', '{0}', 'Each player sacrifices a creature.'),
  vanilla('Red Card', 'Instant', '{R}', 'Red Card deals 2 damage to any target.'),
  vanilla('Mountain', 'Basic Land — Mountain', '', '({T}: Add {R}.)'),
  vanilla('Costly', 'Sorcery', '{3}', 'You gain 5 life.'),
];
type Kinds = Partial<Record<NonNullable<GameState['pending']>['kind'], Reply | Reply[]>>;

const game = (names: (string | CardDef)[], opts: { players?: number } = {}): GameState =>
  toStep(start({ extra: [...PLAIN, ...MORE, ...names.map((n) => (typeof n === 'string' ? CARD[n]! : n))], players: opts.players ?? 2 }), 'main1', 'alice');
/** These cards on top of a library, the first one topmost. */
const onTop = (g: GameState, player: PlayerId, ...names: string[]): string[] => {
  const ids = names.map((n) => give(g, player, n, 'library'));
  g.zones.library[player] = [...ids, ...g.zones.library[player]!.filter((x) => !ids.includes(x))];
  return ids;
};
const cast = (g: GameState, player: PlayerId, object: string, more: object = {}): GameState => act(g, { type: 'cast', player, object, autoTap: true, ...more } as Action);
const lands = (g: GameState, player: PlayerId, n: number, name = 'Forest'): string[] => Array.from({ length: n }, () => give(g, player, name, 'battlefield'));
/** Its activated ability that says this, as it is offered. */
const use = (g: GameState, player: PlayerId, object: string, says: RegExp, more: object = {}): GameState => {
  const o = g.objects[object]!;
  const all = g.cards[o.card]!.faces[o.face ?? 0]!.abilities.filter((a) => a.kind === 'activated');
  const found = legalActions(g, player).find((a) => a.type === 'activate' && a.object === object && says.test(all[a.ability ?? 0]?.text ?? ''));
  if (!found) throw new Error(`not offered: ${says}`);
  return act(g, { ...found, ...more } as Action);
};
const tap = (g: GameState, player: PlayerId, object: string, more: object = {}): GameState => act(g, { type: 'activate_mana', player, object, ability: 0, ...more } as Action);
const zone = (g: GameState, id: string) => g.objects[id]?.zone;
const tokens = (g: GameState, player: PlayerId, name: string) => g.zones.battlefield.filter((x) => g.objects[x]!.controller === player && g.objects[x]!.token && g.cards[g.objects[x]!.card]!.name.startsWith(name));
const pickNamed = (...names: string[]): Reply => (p, g) => {
  const c = (p as { candidates: string[] }).candidates;
  return { kind: 'choose_objects', objects: names.map((n) => c.find((x) => g.cards[g.objects[x]!.card]!.name === n)!).filter(Boolean) };
};
const yes: Kinds = { cast_free: { kind: 'cast_free', cast: true }, may: { kind: 'may', yes: true } };
const no: Kinds = { cast_free: { kind: 'cast_free', cast: false }, may: { kind: 'may', yes: false } };
/** `attackers` attack `player` and nobody blocks: on to the damage and what it triggers. */
const DISCARD: Kinds = { discard_to_hand_size: (p, g) => ({ kind: 'discard_to_hand_size', objects: g.zones.hand[p.player as PlayerId]!.slice(0, (p as { count: number }).count) }) };
const hit = (g: GameState, player: PlayerId, attackers: string[], replies: Kinds = {}): GameState => {
  let s = settle(g, replies, (x) => x.pending?.kind === 'declare_attackers');
  s = act(s, { type: 'choose', player: s.pending!.player as PlayerId, answer: { kind: 'declare_attackers', attacks: attackers.map((attacker) => ({ attacker, target: { kind: 'player', player } })) } } as Action);
  const none: Reply = { kind: 'declare_blockers', blocks: [] };
  return settle(s, { declare_blockers: none, ...replies }, (x) => x.step === 'main2' || (x.step === 'combat_damage' && !x.stack.length && !x.pending));
};

describe('cards taken off a library, and what is done with them', () => {
  it("Sunbird's Invocation: one spell from among X cards revealed, the rest to the bottom", () => {
    let g = game(["Sunbird's Invocation"]);
    give(g, 'alice', "Sunbird's Invocation", 'battlefield');
    lands(g, 'alice', 3);
    const [ogre, , giant] = onTop(g, 'alice', 'Ogre', 'Forest', 'Giant', 'Bear');
    const before = g.zones.library.alice!.length;
    g = cast(g, 'alice', give(g, 'alice', 'Costly', 'hand'));
    const asked: string[][] = [];
    g = settle(g, { ...yes, choose_objects: (p) => { asked.push((p as { candidates: string[] }).candidates); return { kind: 'choose_objects', objects: [ogre!] }; } });
    expect(zone(g, ogre!)).toBe('battlefield');
    // The Giant (mana value 5) isn't offered, and goes to the bottom with the land; the fourth card stays on top.
    expect(asked.flat()).not.toContain(giant);
    expect(g.zones.library.alice!.slice(-2)).toContain(giant);
    expect(g.zones.library.alice!.length).toBe(before - 1);
  });

  it('Villainous Wealth: any number of them with mana value X or less', () => {
    let g = game([makeCard({ ...raw.find((c) => c.name === 'Villainous Wealth')!, mana_cost: '{X}' })]);
    lands(g, 'alice', 3);
    const [bear, ogre, giant] = onTop(g, 'bob', 'Bear', 'Ogre', 'Giant');
    g = cast(g, 'alice', give(g, 'alice', 'Villainous Wealth', 'hand'), { x: 3, targets: [[at('bob')]] });
    g = settle(g, { ...yes, choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates }) });
    expect([bear, ogre].map((x) => [zone(g, x!), g.objects[x!]!.controller])).toEqual([['battlefield', 'alice'], ['battlefield', 'alice']]);
    expect(zone(g, giant!)).toBe('exile');
  });

  it('Plargg and Nassari: the card an opponent chooses is the one that is not to be had', () => {
    let g = game(['Plargg and Nassari']);
    give(g, 'alice', 'Plargg and Nassari', 'battlefield');
    g = toStep(g, 'end', 'bob');
    const [mine] = onTop(g, 'alice', 'Ogre');
    const [theirs] = onTop(g, 'bob', 'Bear');
    g = settle(g, { ...yes, ...DISCARD, choose_option: { kind: 'choose_option', choice: 'Bob' }, choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { player: string }).player === 'bob' ? [mine!] : (p as { candidates: string[] }).candidates }) }, (s) => s.active === 'alice' && s.step === 'draw');
    expect(zone(g, mine!)).toBe('exile');
    expect([zone(g, theirs!), g.objects[theirs!]!.controller]).toEqual(['battlefield', 'alice']);
  });

  it('Gonti, Lord of Luxury: one of them face down, to be cast with mana of any type', () => {
    let g = game([free('Gonti, Lord of Luxury')]);
    lands(g, 'alice', 3);
    const [, ogre] = onTop(g, 'bob', 'Forest', 'Ogre', 'Forest', 'Forest');
    g = cast(g, 'alice', give(g, 'alice', 'Gonti, Lord of Luxury', 'hand'));
    g = settle(g, { trigger_targets: { kind: 'trigger_targets', targets: [[at('bob')]] }, choose_objects: { kind: 'choose_objects', objects: [ogre!] } });
    expect(g.objects[ogre!]).toMatchObject({ zone: 'exile', hiddenFor: 'alice' });
    expect(g.zones.library.bob!.length).toBeGreaterThan(3);
    g = settle(cast(g, 'alice', ogre!));
    expect(g.objects[ogre!]).toMatchObject({ zone: 'battlefield', controller: 'alice' });
  });

  it('The Key to the Vault: exiled, then cast at once', () => {
    let g = game(['The Key to the Vault']);
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const key = give(g, 'alice', 'The Key to the Vault', 'battlefield');
    g.objects[key]!.attachedTo = { id: bear, zcc: g.objects[bear]!.zcc };
    const [ogre, giant, third] = onTop(g, 'alice', 'Ogre', 'Giant', 'Bear');
    g = hit(g, 'bob', [bear], { ...yes, choose_objects: { kind: 'choose_objects', objects: [giant!] } });
    expect(zone(g, giant!)).toBe('battlefield');
    expect(g.zones.library.alice!.at(-1)).toBe(ogre);
    expect(g.zones.library.alice![0]).toBe(third);
  });

  it("Breaching Dragonstorm: to hand, if it isn't cast", () => {
    for (const casts of [true, false]) {
      let g = game([free('Breaching Dragonstorm')]);
      const [, ogre] = onTop(g, 'alice', 'Forest', 'Ogre');
      g = settle(cast(g, 'alice', give(g, 'alice', 'Breaching Dragonstorm', 'hand')), casts ? yes : no);
      expect(zone(g, ogre!)).toBe(casts ? 'battlefield' : 'hand');
    }
  });

  it('Amped Raptor and Anrakyr: for energy, for life', () => {
    let g = game([free('Amped Raptor'), 'Anrakyr the Traveller']);
    const [bear] = onTop(g, 'alice', 'Bear');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Amped Raptor', 'hand')), yes);
    expect(zone(g, bear!)).toBe('battlefield');
    expect(g.players.alice!.counters?.energy ?? 0).toBe(0);
    const anrakyr = give(g, 'alice', 'Anrakyr the Traveller', 'battlefield');
    const rock = give(g, 'alice', 'Big Rock', 'graveyard');
    g = hit(g, 'bob', [anrakyr], { ...yes, choose_objects: { kind: 'choose_objects', objects: [rock] } });
    expect(zone(g, rock)).toBe('battlefield');
    expect(g.players.alice!.life).toBe(15);
  });

  it("Yennett: cast if its mana value is odd; else a card", () => {
    for (const [name, drawn] of [['Ogre', false], ['Bear', true]] as const) {
      let g = game(['Yennett, Cryptic Sovereign']);
      const yennett = give(g, 'alice', 'Yennett, Cryptic Sovereign', 'battlefield');
      const [top] = onTop(g, 'alice', name);
      g = hit(g, 'bob', [yennett], yes);
      expect(zone(g, top!)).toBe(drawn ? 'hand' : 'battlefield');
    }
  });

  it('Oblivion Sower: lands that player owns, from exile, whoever exiled them', () => {
    let g = game([free('Oblivion Sower')]);
    const long = give(g, 'bob', 'Forest', 'exile');
    const [land, bear] = onTop(g, 'bob', 'Island', 'Bear', 'Bear', 'Bear');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Oblivion Sower', 'hand')), { trigger_targets: { kind: 'trigger_targets', targets: [[at('bob')]] }, choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates }) });
    expect([long, land!].map((x) => [zone(g, x), g.objects[x]!.controller])).toEqual([['battlefield', 'alice'], ['battlefield', 'alice']]);
    expect(zone(g, bear!)).toBe('exile');
  });

  it('Kindred Summons: as many as you have of the type; the rest is shuffled in', () => {
    let g = game([free('Kindred Summons')]);
    give(g, 'alice', 'Bear', 'battlefield');
    give(g, 'alice', 'Bear', 'battlefield');
    const [ogre, one, , two, three] = onTop(g, 'alice', 'Ogre', 'Bear', 'Forest', 'Bear', 'Bear');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Kindred Summons', 'hand')), { choose_option: { kind: 'choose_option', choice: 'Bear' } });
    expect([ogre, one, two, three].map((x) => zone(g, x!))).toEqual(['library', 'battlefield', 'battlefield', 'library']);
  });

  it("Open the Way: X is no more than there are players", () => {
    let g = game([makeCard({ ...raw.find((c) => c.name === 'Open the Way')!, mana_cost: '{X}' })]);
    lands(g, 'alice', 6);
    const card = give(g, 'alice', 'Open the Way', 'hand');
    expect(illegal(g, { type: 'cast', player: 'alice', object: card, x: 3, autoTap: true } as Action)).toMatch(/greater than 2/);
    expect(legalActions(g, 'alice').find((a) => a.type === 'cast' && a.object === card)).toMatchObject({ xMax: 2 });
    const [, land] = onTop(g, 'alice', 'Bear', 'Island', 'Bear', 'Forest');
    g = settle(cast(g, 'alice', card, { x: 2 }));
    expect(g.objects[land!]).toMatchObject({ zone: 'battlefield', tapped: true });
    expect(g.zones.battlefield.length).toBe(8);
  });

  it('Eladamri: from the hand or off the library', () => {
    let g = game(['Eladamri, Korvecdal']);
    const el = give(g, 'alice', 'Eladamri, Korvecdal', 'battlefield');
    give(g, 'alice', 'Bear', 'battlefield');
    give(g, 'alice', 'Bear', 'battlefield');
    lands(g, 'alice', 1);
    const [top] = onTop(g, 'alice', 'Giant');
    g = use(g, 'alice', el, /Reveal a card/);
    g = settle(g, { choose_option: { kind: 'choose_option', choice: 'the top card of your library' } });
    expect(zone(g, top!)).toBe('battlefield');
  });

  it('Scholar of New Horizons: onto the battlefield only if somebody has more lands', () => {
    for (const behind of [true, false]) {
      let g = game(['Scholar of New Horizons', vanilla('Plains', 'Basic Land — Plains', '', '({T}: Add {W}.)')]);
      const scholar = give(g, 'alice', 'Scholar of New Horizons', 'battlefield');
      g.objects[scholar]!.counters = { '+1/+1': 1 };
      if (behind) lands(g, 'bob', 1);
      const plains = give(g, 'alice', 'Plains', 'library');
      g = use(g, 'alice', scholar, /Search your library/);
      g = settle(g, { ...yes, search: { kind: 'search', objects: [plains] } as never });
      expect(zone(g, plains)).toBe(behind ? 'battlefield' : 'hand');
    }
  });
});

describe('cards to be played later, one of them, or for something else', () => {
  it('Nashi: one of those cards, a spell for life', () => {
    let g = game(["Nashi, Moon Sage's Scion"]);
    const nashi = give(g, 'alice', "Nashi, Moon Sage's Scion", 'battlefield');
    const [ogre] = onTop(g, 'alice', 'Ogre');
    const [bear] = onTop(g, 'bob', 'Bear');
    g = toStep(hit(g, 'bob', [nashi]), 'main2');
    expect(legalActions(g, 'alice').filter((a) => a.type === 'cast' && [ogre, bear].includes(a.object)).length).toBe(2);
    g = settle(cast(g, 'alice', bear!));
    expect(g.players.alice!.life).toBe(18);
    expect(g.objects[bear!]).toMatchObject({ zone: 'battlefield', controller: 'alice' });
    expect(illegal(g, { type: 'cast', player: 'alice', object: ogre!, autoTap: true } as Action)).toBeTruthy();
  });

  it('Dragonhawk: 2 damage for each of them still exiled', () => {
    let g = game([free("Dragonhawk, Fate's Tempest")]);
    give(g, 'alice', 'Giant', 'battlefield');
    const [land] = onTop(g, 'alice', 'Forest', 'Ogre', 'Ogre');
    g = settle(cast(g, 'alice', give(g, 'alice', "Dragonhawk, Fate's Tempest", 'hand')));
    g = act(g, { type: 'play_land', player: 'alice', object: land! } as Action);
    g = settle(g, { declare_attackers: { kind: 'declare_attackers', attacks: [] } as never }, (s) => s.step === 'end' && !s.stack.length && s.priority === 'alice' && s.players.bob!.life < 20);
    expect(g.players.bob!.life).toBe(18);
  });

  it('Gwenom: the top of the library for life, until end of turn', () => {
    let g = game(['Gwenom, Remorseless']);
    const gwenom = give(g, 'alice', 'Gwenom, Remorseless', 'battlefield');
    const [ogre] = onTop(g, 'alice', 'Ogre');
    g = toStep(hit(g, 'bob', [gwenom]), 'main2');
    const life = g.players.alice!.life;
    g = settle(cast(g, 'alice', ogre!));
    expect(zone(g, ogre!)).toBe('battlefield');
    expect(g.players.alice!.life).toBe(life - 3);
    g = toStep(g, 'upkeep', 'bob');
    expect(legalActions(g, 'alice').some((a) => a.type === 'cast' && a.object === g.zones.library.alice![0])).toBe(false);
  });

  it('Tinybones, the Pickpocket: with mana of any type', () => {
    let g = game(['Tinybones, the Pickpocket']);
    const tiny = give(g, 'alice', 'Tinybones, the Pickpocket', 'battlefield');
    lands(g, 'alice', 3);
    const ogre = give(g, 'bob', 'Ogre', 'graveyard');
    g = hit(g, 'bob', [tiny], { ...yes, trigger_targets: { kind: 'trigger_targets', targets: [[on(ogre)]] } });
    expect(g.objects[ogre]).toMatchObject({ zone: 'battlefield', controller: 'alice' });
    expect(g.mayPlay ?? []).toEqual([]);
  });

  it('Improvisation Capstone: Paradigm, the first time only', () => {
    let g = game([free('Improvisation Capstone')]);
    onTop(g, 'alice', 'Bear', 'Ogre', 'Forest', 'Forest', 'Giant');
    const all: Reply = (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates });
    const card = give(g, 'alice', 'Improvisation Capstone', 'hand');
    const again = give(g, 'alice', 'Improvisation Capstone', 'hand');
    g = settle(cast(g, 'alice', card), { ...yes, choose_objects: all });
    expect(zone(g, card)).toBe('exile');
    expect(g.zones.battlefield.map((x) => g.cards[g.objects[x]!.card]!.name).sort()).toEqual(['Bear', 'Ogre']);
    g = settle(cast(g, 'alice', again), { ...no, choose_objects: all });
    const rules = () => g.zones.command.filter((x) => g.objects[x]!.emblem).length;
    expect(rules()).toBe(1);
    // At the beginning of the next first main phase, a copy: it resolves, and isn't the first.
    g = toStep(g, 'draw', 'bob');
    onTop(g, 'alice', 'Forest', 'Giant');
    let copies = 0;
    g = settle(g, { ...DISCARD, cast_free: (p, s) => { copies += s.objects[(p as { object: string }).object]!.spellCopy ? 1 : 0; return { kind: 'cast_free', cast: true }; }, choose_objects: all, declare_attackers: { kind: 'declare_attackers', attacks: [] } as never }, (s) => s.active === 'alice' && s.step === 'main1' && !s.stack.length && !s.pending && s.turn > 1 && s.priority !== null && copies > 0);
    expect(copies).toBe(1);
    expect(rules()).toBe(1);
  });

  it("Bre: what the turn's life pays for", () => {
    let g = game(['Bre of Clan Stoutarm']);
    give(g, 'alice', 'Bre of Clan Stoutarm', 'battlefield');
    lands(g, 'alice', 3);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Costly', 'hand')));
    const [giant] = onTop(g, 'alice', 'Giant');
    g = settle(g, { ...yes, declare_attackers: { kind: 'declare_attackers', attacks: [] } as never }, (s) => s.step === 'end' && !s.stack.length && !s.pending && zone(s, giant!) !== 'library');
    expect(zone(g, giant!)).toBe('battlefield');
  });

  it('Invert Polarity: won, the spell is yours; lost, it is countered', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed < 12 && seen.size < 2; seed++) {
      let g = toStep(start({ seed, extra: [...PLAIN, ...MORE, free('Invert Polarity')] }), 'main1', 'alice');
      const pain = give(g, 'alice', 'Pain', 'hand');
      const flip = give(g, 'bob', 'Invert Polarity', 'hand');
      g = act(cast(g, 'alice', pain, { targets: [[at('bob')]] }), { type: 'pass', player: 'alice' });
      g = settle(cast(g, 'bob', flip, { targets: [[on(pain)]] }), { may: { kind: 'may', yes: true }, copy_targets: { kind: 'copy_targets', targets: [[at('alice')]] } });
      seen.add(`${g.players.alice!.life}-${g.players.bob!.life}`);
    }
    expect([...seen].sort()).toEqual(['17-20', '20-20']);
  });
});

describe('everybody chooses something', () => {
  it('Master of Ceremonies: you and each player who chose it', () => {
    let g = game(['Master of Ceremonies'], { players: 3 });
    give(g, 'alice', 'Master of Ceremonies', 'battlefield');
    g = toStep(g, 'end', 'carol');
    const hand = { alice: g.zones.hand.alice!.length, carol: 0 };
    g = settle(g, { ...DISCARD, choose_option: (p) => ({ kind: 'choose_option', choice: (p as { player: string }).player === 'bob' ? 'money' : 'secrets' }) }, (s) => s.active === 'alice' && s.step === 'upkeep' && !s.stack.length && !s.pending && tokens(s, 'bob', 'Treasure').length > 0);
    expect([tokens(g, 'alice', 'Treasure').length, tokens(g, 'bob', 'Treasure').length, tokens(g, 'carol', 'Treasure').length]).toEqual([1, 1, 0]);
    expect(g.zones.hand.alice!.length).toBe(hand.alice + 1);
  });

  it('Seize the Spotlight: a creature of each who chose fame', () => {
    let g = game([free('Seize the Spotlight')], { players: 3 });
    const bear = give(g, 'bob', 'Bear', 'battlefield');
    g.objects[bear]!.tapped = true;
    const cat = give(g, 'carol', 'Cat', 'battlefield');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Seize the Spotlight', 'hand')), { choose_option: (p) => ({ kind: 'choose_option', choice: (p as { player: string }).player === 'bob' ? 'fame' : 'fortune' }) });
    expect(g.objects[bear]).toMatchObject({ controller: 'alice', tapped: false });
    expect(g.objects[cat]!.controller).toBe('carol');
    expect(tokens(g, 'alice', 'Treasure').length).toBe(1);
    g = toStep(g, 'upkeep', 'bob');
    expect(g.objects[bear]!.controller).toBe('bob');
  });

  it("Prisoner's Dilemma: all silent, all snitches, or some of each", () => {
    for (const [bob, carol, lost] of [['silence', 'silence', [4, 4]], ['snitch', 'snitch', [8, 8]], ['silence', 'snitch', [12, 0]]] as const) {
      let g = game([free("Prisoner's Dilemma")], { players: 3 });
      g = settle(cast(g, 'alice', give(g, 'alice', "Prisoner's Dilemma", 'hand')), { choose_option: (p) => ({ kind: 'choose_option', choice: (p as { player: string }).player === 'bob' ? bob : carol }) });
      expect([20 - g.players.bob!.life, 20 - g.players.carol!.life]).toEqual(lost);
    }
  });

  it('Expropriate: a turn for each time, a permanent of the voter for each money', () => {
    let g = game([free('Expropriate')]);
    const [bear, giant] = [give(g, 'bob', 'Bear', 'battlefield'), give(g, 'bob', 'Giant', 'battlefield')];
    const card = give(g, 'alice', 'Expropriate', 'hand');
    g = settle(cast(g, 'alice', card), { choose_option: (p) => ({ kind: 'choose_option', choice: (p as { player: string }).player === 'bob' ? 'money' : 'time' }), choose_objects: { kind: 'choose_objects', objects: [giant] } });
    expect([g.objects[bear]!.controller, g.objects[giant]!.controller]).toEqual(['bob', 'alice']);
    expect(zone(g, card)).toBe('exile');
    expect(g.extraTurns?.length ?? 0).toBe(1);
  });

  it('Druid of Purification: nothing of yours, from you on', () => {
    let g = game([free('Druid of Purification')]);
    const mine = give(g, 'alice', 'Rock', 'battlefield');
    const [a, b, c] = [give(g, 'bob', 'Rock', 'battlefield'), give(g, 'bob', 'Shrine', 'battlefield'), give(g, 'bob', 'Big Rock', 'battlefield')];
    const order: string[] = [];
    g = settle(cast(g, 'alice', give(g, 'alice', 'Druid of Purification', 'hand')), {
      choose_objects: (p) => {
        const q = p as { player: string; candidates: string[] };
        order.push(q.player);
        expect(q.candidates).not.toContain(mine);
        return { kind: 'choose_objects', objects: q.player === 'alice' ? [a] : [b] };
      },
    });
    expect(order).toEqual(['alice', 'bob']);
    expect([a, b, c, mine].map((x) => zone(g, x))).toEqual(['graveyard', 'graveyard', 'battlefield', 'battlefield']);
  });

  it('Tragic Arrogance: one of each kind is kept, lands besides', () => {
    let g = game([free('Tragic Arrogance')]);
    const [rock, big, bear, land] = ['Rock', 'Big Rock', 'Bear', 'Forest'].map((n) => give(g, 'bob', n, 'battlefield')) as [string, string, string, string];
    const [mine, other] = [give(g, 'alice', 'Ogre', 'battlefield'), give(g, 'alice', 'Cat', 'battlefield')];
    g = settle(cast(g, 'alice', give(g, 'alice', 'Tragic Arrogance', 'hand')), { choose_objects: (p) => ({ kind: 'choose_objects', objects: [(p as { candidates: string[] }).candidates.find((x) => [big, mine].includes(x))!] }) });
    expect([rock, big, bear, land, mine, other].map((x) => zone(g, x))).toEqual(['graveyard', 'battlefield', 'battlefield', 'battlefield', 'battlefield', 'graveyard']);
  });

  it('Slaughter the Strong: total power 4 or less', () => {
    let g = game([free('Slaughter the Strong')]);
    const [giant, ogre, cat, bear] = ['Giant', 'Ogre', 'Cat', 'Bear'].map((n) => give(g, 'bob', n, 'battlefield')) as [string, string, string, string];
    const card = cast(g, 'alice', give(g, 'alice', 'Slaughter the Strong', 'hand'));
    expect(() => settle(card, { choose_objects: { kind: 'choose_objects', objects: [ogre, bear] } })).toThrow(/total power 4 or less/);
    g = settle(card, { choose_objects: { kind: 'choose_objects', objects: [ogre, cat] } });
    expect([giant, ogre, cat, bear].map((x) => zone(g, x))).toEqual(['graveyard', 'battlefield', 'battlefield', 'graveyard']);
  });

  it('Professor Onyx: seven times over', () => {
    let g = game(['Professor Onyx']);
    const onyx = give(g, 'alice', 'Professor Onyx', 'battlefield');
    g.objects[onyx]!.counters = { loyalty: 8 };
    g.zones.hand.bob = g.zones.hand.bob!.slice(0, 2);
    g = settle(use(g, 'alice', onyx, /Repeat this process/), { choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options[0]! }), discard: (p, s) => ({ kind: 'discard', objects: s.zones.hand.bob!.slice(0, 1) }) });
    expect(g.zones.hand.bob!.length).toBe(0);
    expect(g.players.bob!.life).toBe(5);
  });
});

describe('phases, attacks, damage', () => {
  it('Sphinx of the Second Sun: untap, upkeep and draw again, and creatures that came this turn stay sick', () => {
    // (On the first turn of the game the one who begins skips the draw step.)
    let g = toStep(game(['Sphinx of the Second Sun']), 'main1', 'bob');
    g = toStep(g, 'main1', 'alice');
    give(g, 'alice', 'Sphinx of the Second Sun', 'battlefield');
    const [land] = lands(g, 'alice', 1);
    g.objects[land!]!.tapped = true;
    const fresh = give(g, 'alice', 'Bear', 'battlefield', { sick: true });
    const steps: string[] = [];
    const hand = g.zones.hand.alice!.length;
    g = settle(g, { declare_attackers: { kind: 'declare_attackers', attacks: [] } as never, ...DISCARD }, (s) => { if (steps.at(-1) !== s.step) steps.push(s.step); return s.step === 'end'; });
    expect(steps.slice(steps.indexOf('main2'))).toEqual(['main2', 'upkeep', 'draw', 'end']);
    expect(g.zones.hand.alice!.length).toBe(hand + 1);
    expect(g.objects[land!]!.tapped).toBe(false);
    expect(g.objects[fresh]!.sick).toBe(true);
  });

  it('Paradox Haze: a second upkeep, not a third', () => {
    let g = game(['Paradox Haze']);
    const haze = give(g, 'alice', 'Paradox Haze', 'battlefield');
    g.objects[haze]!.attachedToPlayer = 'bob';
    const steps: string[] = [];
    g = settle(g, { ...DISCARD, declare_attackers: { kind: 'declare_attackers', attacks: [] } as never }, (s) => { if (s.active === 'bob' && s.step === 'upkeep' && !s.stack.length && s.priority === 'bob') steps.push('upkeep'); return s.active === 'bob' && s.step === 'draw'; });
    expect(g.turnLog.upkeepSteps).toBe(2);
  });

  it('World at War: another combat, for what has attacked', () => {
    let g = game([free('World at War')]);
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const card = give(g, 'alice', 'World at War', 'hand');
    g = toStep(hit(g, 'bob', [bear]), 'main2');
    expect(g.objects[bear]!.tapped).toBe(true);
    g = settle(cast(g, 'alice', card));
    g = hit(g, 'bob', [bear]);
    expect(g.players.bob!.life).toBe(16);
  });

  it("Alexios: can't be sacrificed, and goes for anyone but its owner", () => {
    let g = game(['Alexios, Deimos of Kosmos'], { players: 3 });
    const alexios = give(g, 'alice', 'Alexios, Deimos of Kosmos', 'battlefield');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Edict', 'hand')));
    expect(zone(g, alexios)).toBe('battlefield');
    g = toStep(hit(g, 'carol', [alexios]), 'upkeep', 'bob');
    g = settle(g, {}, (s) => s.pending?.kind === 'declare_attackers');
    expect(g.objects[alexios]).toMatchObject({ controller: 'bob', counters: { '+1/+1': 1 } });
    const attack = (s: GameState, player: PlayerId) => ({ type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [{ attacker: alexios, target: { kind: 'player', player } }] } }) as Action;
    expect(illegal(g, attack(g, 'alice'))).toMatch(/owner/);
    expect(illegal(g, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [] } } as Action)).toMatch(/attacks each combat/);
    act(g, attack(g, 'carol'));
  });

  it('Lightning, Army of One: double damage to that player until your next turn', () => {
    let g = game(['Lightning, Army of One'], { players: 3 });
    const lightning = give(g, 'alice', 'Lightning, Army of One', 'battlefield');
    const cat = give(g, 'bob', 'Ogre', 'battlefield');
    g = toStep(hit(g, 'bob', [lightning]), 'main2');
    expect(g.players.bob!.life).toBe(17);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Pain', 'hand'), { targets: [[at('bob')]] }));
    g = settle(cast(g, 'alice', give(g, 'alice', 'Pain', 'hand'), { targets: [[at('carol')]] }));
    expect([g.players.bob!.life, g.players.carol!.life]).toEqual([11, 17]);
    void cat;
  });

  it('The Last Agni Kai: what is over is red mana', () => {
    let g = game([free('The Last Agni Kai')]);
    const [giant, bear] = [give(g, 'alice', 'Giant', 'battlefield'), give(g, 'bob', 'Bear', 'battlefield')];
    g = settle(cast(g, 'alice', give(g, 'alice', 'The Last Agni Kai', 'hand'), { targets: [[on(giant)], [on(bear)]] }));
    expect(zone(g, bear)).toBe('graveyard');
    expect(g.players.alice!.pool.R + (g.players.alice!.restricted ?? []).reduce((n, r) => n + r.amount, 0)).toBe(3);
  });
});

describe('mana, and what it was made by', () => {
  it("Boseiju: that instant or sorcery can't be countered; a creature can", () => {
    for (const [name, safe] of [['Costly', true], ['Rock', false]] as const) {
      let g = game(['Boseiju, Who Shelters All']);
      const boseiju = give(g, 'alice', 'Boseiju, Who Shelters All', 'battlefield');
      lands(g, 'alice', name === 'Costly' ? 2 : 1);
      lands(g, 'bob', 2, 'Island');
      const counter = give(g, 'bob', 'Counterspell', 'hand');
      const spell = give(g, 'alice', name, 'hand');
      g = tap(g, 'alice', boseiju);
      expect(g.players.alice!.life).toBe(18);
      g = act(cast(g, 'alice', spell), { type: 'pass', player: 'alice' });
      g = settle(cast(g, 'bob', counter, { targets: [[on(spell)]] }));
      expect(g.players.alice!.life === 23 || zone(g, spell) === 'battlefield').toBe(safe);
    }
  });

  it('Biophagus: an additional +1/+1 counter, on a creature only', () => {
    let g = game(['Biophagus']);
    const bio = give(g, 'alice', 'Biophagus', 'battlefield');
    lands(g, 'alice', 1);
    const bear = give(g, 'alice', 'Bear', 'hand');
    g = tap(g, 'alice', bio, { choice: 'G' });
    g = settle(cast(g, 'alice', bear));
    expect(g.objects[bear]!.counters).toEqual({ '+1/+1': 1 });
  });

  it('Smaug, Price of Loyalty, Rain of Riches: mana from a Treasure', () => {
    for (const rich of [true, false]) {
      let g = game([free('Smaug, Wicked Worm'), makeCard({ ...raw.find((c) => c.name === 'Price of Loyalty')!, mana_cost: '{R}' })]);
      give(g, 'alice', 'Smaug, Wicked Worm', 'battlefield');
      const bear = give(g, 'bob', 'Bear', 'battlefield');
      if (rich) g = settle(cast(g, 'alice', give(g, 'alice', 'Treasure Maker', 'hand')));
      else lands(g, 'alice', 1, 'Mountain');
      const hand = g.zones.hand.alice!.length;
      g = settle(cast(g, 'alice', give(g, 'alice', 'Price of Loyalty', 'hand'), { targets: [[on(bear)]] }));
      expect([g.zones.hand.alice!.length - hand, g.players.alice!.life]).toEqual(rich ? [1, 19] : [0, 20]);
      g = hit(g, 'bob', [bear]);
      expect(g.players.bob!.life).toBe(rich ? 16 : 18);
    }
  });

  it('Rain of Riches: the first such spell, not the first spell', () => {
    let g = game([free('Rain of Riches'), vanilla('One Drop', 'Creature — Bear', '{1}')]);
    lands(g, 'alice', 1);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Rain of Riches', 'hand')));
    const [insight, more] = onTop(g, 'alice', 'Insight', 'Insight');
    g = settle(cast(g, 'alice', give(g, 'alice', 'One Drop', 'hand')), no);
    expect(zone(g, insight!)).toBe('library');
    g = settle(cast(g, 'alice', give(g, 'alice', 'One Drop', 'hand')), yes);
    expect(zone(g, insight!)).toBe('graveyard');
    g = settle(cast(g, 'alice', give(g, 'alice', 'One Drop', 'hand')), yes);
    expect(zone(g, more!)).not.toBe('graveyard');
  });

  it('Inga and Esika: three mana from creatures', () => {
    for (const makers of [2, 3]) {
      let g = game(['Inga and Esika']);
      give(g, 'alice', 'Inga and Esika', 'battlefield', { sick: true });
      for (let i = 0; i < makers; i++) give(g, 'alice', 'Elf', 'battlefield');
      lands(g, 'alice', 3 - makers, 'Mountain');
      if (makers === 3) lands(g, 'alice', 1, 'Mountain');
      const hand = g.zones.hand.alice!.length;
      const four = vanilla('Four Green', 'Creature — Bear', makers === 3 ? '{1}{G}{G}{G}' : '{1}{G}{G}');
      g.cards = { ...g.cards, 'Four Green': four };
      g = settle(cast(g, 'alice', give(g, 'alice', 'Four Green', 'hand')));
      expect(g.zones.hand.alice!.length - hand).toBe(makers === 3 ? 1 : 0);
    }
  });

  it('Extraplanar Lens: every land of that name, whoever taps it', () => {
    let g = game([free('Extraplanar Lens')]);
    const [exiled] = lands(g, 'alice', 1, 'Island');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Extraplanar Lens', 'hand')), { trigger_targets: { kind: 'trigger_targets', targets: [[on(exiled!)]] }, ...yes });
    expect(zone(g, exiled!)).toBe('exile');
    const [island] = lands(g, 'alice', 1, 'Island');
    const [forest] = lands(g, 'alice', 1);
    g = tap(g, 'alice', island!);
    expect(g.players.alice!.pool.U).toBe(2);
    g = tap(g, 'alice', forest!);
    expect(g.players.alice!.pool.G).toBe(1);
  });
});

describe('the rest', () => {
  it("Ixalan's Binding: no spells with the exiled card's name", () => {
    let g = game([free("Ixalan's Binding")]);
    const rock = give(g, 'bob', 'Rock', 'battlefield');
    g = settle(cast(g, 'alice', give(g, 'alice', "Ixalan's Binding", 'hand')), { trigger_targets: { kind: 'trigger_targets', targets: [[on(rock)]] } });
    g = toStep(g, 'main1', 'bob');
    lands(g, 'bob', 5);
    expect(illegal(g, { type: 'cast', player: 'bob', object: give(g, 'bob', 'Rock', 'hand'), autoTap: true } as Action)).toMatch(/can.t (?:be )?cast/);
    cast(g, 'bob', give(g, 'bob', 'Big Rock', 'hand'));
  });

  it('Sunforger: unattached to cast an instant from the library', () => {
    let g = game(['Sunforger']);
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const forger = give(g, 'alice', 'Sunforger', 'battlefield');
    lands(g, 'alice', 1, 'Mountain');
    g.players.alice!.pool.W = 1;
    expect(legalActions(g, 'alice').some((a) => a.type === 'activate' && a.object === forger && a.ability === 0)).toBe(false);
    g.objects[forger]!.attachedTo = { id: bear, zcc: g.objects[bear]!.zcc };
    const [, red] = onTop(g, 'alice', 'Free Draw', 'Red Card');
    act(g, { type: 'activate', player: 'alice', object: forger, ability: 0, autoTap: true } as Action);
    g = use(g, 'alice', forger, /Unattach/);
    expect(g.objects[forger]!.attachedTo).toBeFalsy();
    g = settle(g, { search: (p) => { expect((p as { candidates: string[] }).candidates).toContain(red); return { kind: 'search', objects: [red!] } as never; }, cast_free: { kind: 'cast_free', cast: true, targets: [[at('bob')]] } });
    expect(zone(g, red!)).toBe('graveyard');
    expect(g.players.bob!.life).toBe(18);
  });

  it('Akiri: the creature it comes off is tapped and indestructible', () => {
    let g = game(['Akiri, Fearless Voyager']);
    const akiri = give(g, 'alice', 'Akiri, Fearless Voyager', 'battlefield');
    const [bear, sword] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Sword', 'battlefield')];
    const loose = give(g, 'alice', 'Sword', 'battlefield');
    g.objects[sword]!.attachedTo = { id: bear, zcc: g.objects[bear]!.zcc };
    g.players.alice!.pool.W = 1;
    g = settle(use(g, 'alice', akiri, /unattach/), { choose_objects: (p) => { expect((p as { candidates: string[] }).candidates).not.toContain(loose); return { kind: 'choose_objects', objects: [sword] }; } });
    expect(g.objects[sword]!.attachedTo).toBeFalsy();
    expect(g.objects[bear]!.tapped).toBe(true);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Pain', 'hand'), { targets: [[on(bear)]] }));
    expect(zone(g, bear)).toBe('battlefield');
  });

  it('Beatrix and Halvar: Equipment moved to a creature of yours', () => {
    let g = game(['Beatrix, Loyal General', 'Halvar, God of Battle // Sword of the Realms']);
    give(g, 'alice', 'Beatrix, Loyal General', 'battlefield');
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const swords = [give(g, 'alice', 'Sword', 'battlefield'), give(g, 'alice', 'Sword', 'battlefield')];
    g = settle(g, { trigger_targets: { kind: 'trigger_targets', targets: [[on(bear)]] }, choose_objects: { kind: 'choose_objects', objects: swords } }, (s) => s.step === 'beginning_of_combat' && !s.stack.length && !s.pending && !!s.objects[swords[0]!]!.attachedTo);
    expect(swords.map((x) => g.objects[x]!.attachedTo?.id)).toEqual([bear, bear]);
  });

  it('Brudiclad: every other token becomes that one', () => {
    let g = game(['Brudiclad, Telchor Engineer']);
    give(g, 'alice', 'Brudiclad, Telchor Engineer', 'battlefield');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Treasure Maker', 'hand')));
    g = settle(g, { choose_objects: (p, s) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.filter((x) => s.cards[s.objects[x]!.card]!.name.startsWith('Phyrexian Myr')) }) }, (s) => s.step === 'beginning_of_combat' && !s.stack.length && !s.pending && tokens(s, 'alice', 'Phyrexian Myr').length > 0);
    const all = g.zones.battlefield.filter((x) => g.objects[x]!.token);
    expect(all.length).toBe(2);
    expect(all.map((x) => g.objects[x]!.copyOf?.card ?? g.objects[x]!.card).every((c) => /Phyrexian Myr/.test(g.cards[c]!.name))).toBe(true);
  });

  it('Mimic Vat: one card at a time', () => {
    let g = game(['Mimic Vat']);
    const vat = give(g, 'alice', 'Mimic Vat', 'battlefield');
    const [bear, ogre] = [give(g, 'bob', 'Bear', 'battlefield'), give(g, 'bob', 'Ogre', 'battlefield')];
    for (const x of [bear, ogre]) g = settle(cast(g, 'alice', give(g, 'alice', 'Pain', 'hand'), { targets: [[on(x)]] }), yes);
    expect([zone(g, bear), zone(g, ogre)]).toEqual(['graveyard', 'exile']);
    lands(g, 'alice', 3);
    g = settle(use(g, 'alice', vat, /Create a token/));
    const [copy] = g.zones.battlefield.filter((x) => g.objects[x]!.token);
    expect(copy).toBeDefined();
    g = hit(g, 'bob', [copy!]);
    expect(g.players.bob!.life).toBe(17);
    g = toStep(g, 'upkeep', 'bob');
    expect(zone(g, copy!)).not.toBe('battlefield');
  });

  it('Ichormoon Gauntlet: another counter of a kind it has', () => {
    let g = game(['Ichormoon Gauntlet']);
    give(g, 'alice', 'Ichormoon Gauntlet', 'battlefield');
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    g.objects[bear]!.counters = { '+1/+1': 1, charge: 1 };
    const say: Kinds = { trigger_targets: { kind: 'trigger_targets', targets: [[on(bear)]] }, choose_option: { kind: 'choose_option', choice: 'charge' } };
    g = settle(cast(g, 'alice', give(g, 'alice', 'Free Draw', 'hand')), say);
    expect(g.objects[bear]!.counters).toEqual({ '+1/+1': 1, charge: 2 });
  });

  it('Resourceful Defense: counters kept, and moved', () => {
    let g = game(['Resourceful Defense']);
    const defense = give(g, 'alice', 'Resourceful Defense', 'battlefield');
    const [bear, giant] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Giant', 'battlefield')];
    g.objects[bear]!.counters = { '+1/+1': 1, charge: 2 };
    lands(g, 'alice', 4);
    g.players.alice!.pool.W = 1;
    let n = 0;
    g = settle(use(g, 'alice', defense, /Move any number/, { targets: [[on(bear)], [on(giant)]] }), { choose_option: () => ({ kind: 'choose_option', choice: n++ < 1 ? 'charge' : 'done' }) });
    expect(g.objects[giant]!.counters).toEqual({ charge: 1 });
    g = settle(cast(g, 'alice', give(g, 'alice', 'Pain', 'hand'), { targets: [[on(bear)]] }), { trigger_targets: { kind: 'trigger_targets', targets: [[on(giant)]] } });
    expect(g.objects[giant]!.counters).toEqual({ charge: 2, '+1/+1': 1 });
  });

  it('Radagast: cheaper, and at any time, once a turn', () => {
    let g = game(['Radagast of Rhosgobel']);
    give(g, 'alice', 'Radagast of Rhosgobel', 'battlefield');
    lands(g, 'alice', 5);
    g = toStep(g, 'upkeep', 'bob');
    const [bear, other] = [give(g, 'alice', 'Bear', 'hand'), give(g, 'alice', 'Bear', 'hand')];
    if (g.priority !== 'alice') g = act(g, { type: 'pass', player: g.priority! });
    g = settle(cast(g, 'alice', bear), {}, (s) => zone(s, bear) === 'battlefield');
    if (g.priority !== 'alice') g = act(g, { type: 'pass', player: g.priority! });
    expect(illegal(g, { type: 'cast', player: 'alice', object: other, autoTap: true } as Action)).toBeTruthy();
  });

  it('Ringsight: a color of a legendary creature of yours, not of theirs', () => {
    let g = game([free('Ringsight')]);
    give(g, 'alice', 'Legend', 'battlefield');
    give(g, 'bob', 'Legend', 'battlefield');
    const [cat, bear, red] = onTop(g, 'alice', 'Cat', 'Bear', 'Red Card');
    let seen: string[] = [];
    g = settle(cast(g, 'alice', give(g, 'alice', 'Ringsight', 'hand')), { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }), search: (p) => { seen = (p as { candidates: string[] }).candidates; return { kind: 'search', objects: [cat!] } as never; } });
    expect([cat, red, bear].map((x) => seen.includes(x!))).toEqual([true, true, false]);
    expect(zone(g, cat!)).toBe('hand');
    expect(zone(g, bear!)).toBe('library');
  });

  it('Inscription of Ruin: one, or if kicked any number', () => {
    let g = game([makeCard({ ...raw.find((c) => c.name === 'Inscription of Ruin')!, mana_cost: '{0}', oracle_text: raw.find((c) => c.name === 'Inscription of Ruin')!.oracle_text!.replace('{2}{B}{B}', '{1}') })]);
    lands(g, 'alice', 1);
    const bear = give(g, 'bob', 'Bear', 'battlefield');
    const card = give(g, 'alice', 'Inscription of Ruin', 'hand');
    const two = { modes: [0, 2], targets: [[at('bob')], [on(bear)]] };
    expect(illegal(g, { type: 'cast', player: 'alice', object: card, autoTap: true, ...two } as Action)).toBeTruthy();
    const hand = g.zones.hand.bob!.length;
    g = settle(cast(g, 'alice', card, { ...two, kicked: true }), { discard: (p, s) => ({ kind: 'discard', objects: s.zones.hand.bob!.slice(0, 2) }) });
    expect(zone(g, bear)).toBe('graveyard');
    expect(g.zones.hand.bob!.length).toBe(hand - 2);
  });

  it('Alpharael: ward, a card at random', () => {
    let g = game(['Alpharael, Stonechosen']);
    const alpharael = give(g, 'bob', 'Alpharael, Stonechosen', 'battlefield');
    const hand = g.zones.hand.alice!.length;
    g = settle(cast(g, 'alice', give(g, 'alice', 'Pain', 'hand'), { targets: [[on(alpharael)]] }), { pay: { kind: 'pay', pay: true } });
    expect(g.zones.hand.alice!.length).toBe(hand - 1);
    expect(zone(g, alpharael)).toBe('graveyard');
  });
});
