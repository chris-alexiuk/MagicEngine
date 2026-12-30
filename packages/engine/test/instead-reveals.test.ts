import { describe, expect, it } from 'vitest';
import { chars, legalActions, power, toughness, viewFor, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { at, on, settle, vanilla, type Reply } from './cedh.js';
import { cast, DISCARD, free, game, hit, lands, onTop, pickNamed, tokens, yes, no, zone, type Kinds } from './printed.js';

/** "… instead" said of an instruction (CR 608.2e, 614.1a), and cards revealed until one is found (CR 701.20): the cards as printed. */
const calm: Kinds = { ...DISCARD, declare_attackers: { kind: 'declare_attackers', attacks: [] }, declare_blockers: { kind: 'declare_blockers', blocks: [] } };
const until = (g: GameState, player: string, step: string, more: Kinds = {}): GameState => settle(g, { ...calm, ...more }, (x) => x.active === player && x.step === step && !x.pending && !x.stack.length);
const mana = (g: GameState, player = 'alice', n = 20) => Object.assign(g.players[player]!.pool, { W: n, U: n, B: n, R: n, G: n, C: n });
const field = (g: GameState, name: string, player = 'alice') => {
  const id = give(g, player, name, 'battlefield');
  Object.assign(g.objects[id]!, { sick: false });
  return id;
};
const wear = (g: GameState, aura: string, host: string, player = 'alice') => {
  const id = field(g, aura, player);
  g.objects[id]!.attachedTo = { id: host, zcc: g.objects[host]!.zcc };
  return id;
};
const play = (g: GameState, name: string, more: object = {}, replies: Kinds = {}, player = 'alice') => settle(cast(g, player, give(g, player, name, 'hand'), more), replies);
const use = (g: GameState, object: string, more: object = {}, replies: Kinds = {}) => {
  const found = legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === object);
  if (!found) throw new Error('not offered');
  return settle(act(g, { ...found, ...more } as Action), replies);
};
const library = (g: GameState, player: string, ...names: string[]) => {
  g.zones.library[player] = [];
  return onTop(g, player, ...names);
};
const to = (...targets: object[]): Kinds => ({ trigger_targets: { kind: 'trigger_targets', targets: [targets] } as never });
/** The first of the choices that says this. */
const pick = (says: RegExp): Kinds => ({ choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options.find((o) => says.test(o))! }) });
/** The cards to be put in order, in the order they come. */
const inOrder: Kinds = { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates }) };
const size = (g: GameState, id: string) => [power(g, g.objects[id]!), toughness(g, g.objects[id]!)];
const hand = (g: GameState, player = 'alice') => g.zones.hand[player]!.length;
const RED = vanilla('Red One', 'Sorcery', '{R}');
const DISCARDS = vanilla('Mind Rot', 'Sorcery', '{0}', 'Target player discards two cards.');
const GROW = vanilla('Grow', 'Instant', '{0}', 'Target creature gets +1/+1 until end of turn.');
const TWO = vanilla('Two Colors', 'Instant', '{U}{R}', 'Target creature gets +1/+1 until end of turn.');
const DRAW3 = vanilla('Draw Three', 'Sorcery', '{0}', 'Draw three cards.');
const SCRY2 = vanilla('Look Ahead', 'Sorcery', '{0}', 'Scry 2.');
const EXPLORE = vanilla('Look Around', 'Sorcery', '{0}', 'Target creature you control explores.');
const CONNIVE = vanilla('Scheme', 'Sorcery', '{0}', 'Target creature you control connives.');
const FOOD = vanilla('Lunch', 'Sorcery', '{0}', 'Create two Food tokens.');
const SOLDIERS = vanilla('Muster', 'Sorcery', '{0}', 'Create two 1/1 white Soldier creature tokens.');
const COIN = vanilla('Coin', 'Sorcery', '{0}', 'Flip a coin. If you win the flip, you gain 5 life.');
const SHRINK = vanilla('Shrink', 'Sorcery', '{0}', 'Put two -1/-1 counters on target creature.');
const BURN = vanilla('Burn', 'Sorcery', '{0}', 'Burn deals 20 damage to each player.');
const BLINK = vanilla('Raise', 'Sorcery', '{0}', 'Return target creature card from your graveyard to the battlefield.');

describe('one thing instead of another, as a spell resolves', () => {
  it("Kirtar's Wrath: two Spirits with seven cards in the graveyard", () => {
    for (const n of [6, 7]) {
      let g = game([free("Kirtar's Wrath")]);
      field(g, 'Bear');
      for (let i = 0; i < n; i++) give(g, 'alice', 'Forest', 'graveyard');
      g = play(g, "Kirtar's Wrath");
      expect([n, tokens(g, 'alice', 'Spirit').length, g.zones.battlefield.length]).toEqual([n, n === 7 ? 2 : 0, n === 7 ? 2 : 0]);
    }
  });

  it('Dewdrop Cure: a third target only with the gift', () => {
    const g0 = game([free('Dewdrop Cure')]);
    const cats = [1, 2, 3].map(() => give(g0, 'alice', 'Cat', 'graveyard'));
    const card = give(g0, 'alice', 'Dewdrop Cure', 'hand');
    const before = hand(g0, 'bob');
    expect(() => cast(g0, 'alice', card, { targets: [cats.map(on)] })).toThrow();
    const g = settle(cast(g0, 'alice', card, { targets: [cats.map(on)], extras: ['gift'] }));
    expect([cats.map((x) => zone(g, x)), hand(g, 'bob') - before]).toEqual([Array(3).fill('battlefield'), 1]);
  });

  it('Hinder and Desertion put the card elsewhere, if the spell is countered', () => {
    for (const where of ['library', 'battlefield'] as const) {
      const name = where === 'library' ? 'Hinder' : 'Desertion';
      let g = game([free(name), vanilla('Sure Bear', 'Creature — Bear', '{0}', "This spell can't be countered.")]);
      mana(g);
      const spells = [give(g, 'alice', 'Bear', 'hand'), give(g, 'alice', 'Sure Bear', 'hand')];
      const seen: unknown[] = [];
      for (const s of spells) {
        g = cast(g, 'alice', s);
        g = act(g, { type: 'pass', player: 'alice' });
        g = settle(cast(g, 'bob', give(g, 'bob', name, 'hand'), { targets: [[on(s)]] }), pick(/Top/));
        seen.push([zone(g, s), g.objects[s]?.controller]);
      }
      expect(seen).toEqual([[where, where === 'library' ? 'alice' : 'bob'], ['battlefield', 'alice']]);
      if (where === 'library') expect(g.zones.library.alice![0]).toBe(spells[0]);
    }
  });

  it('Precipitous Drop is -2/-2 until a dungeon is completed', () => {
    const g = game(['Precipitous Drop']);
    const giant = field(g, 'Giant');
    wear(g, 'Precipitous Drop', giant);
    expect(size(g, giant)).toEqual([3, 3]);
    g.players.alice!.completed = ['Tomb of Annihilation'];
    expect(size(g, giant)).toEqual([0, 0]);
  });
});

describe('a card that goes somewhere else as its spell resolves', () => {
  it('Feather: exiled, and back in hand at the end step; only spells that target your creatures', () => {
    let g = game(['Feather, the Redeemed', GROW]);
    field(g, 'Feather, the Redeemed');
    const [mine, theirs] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    const spells = [give(g, 'alice', 'Grow', 'hand'), give(g, 'alice', 'Grow', 'hand')];
    g = settle(cast(g, 'alice', spells[0]!, { targets: [[on(mine)]] }));
    g = settle(cast(g, 'alice', spells[1]!, { targets: [[on(theirs)]] }));
    expect(spells.map((x) => zone(g, x))).toEqual(['exile', 'graveyard']);
    g = until(g, 'alice', 'end');
    expect(spells.map((x) => zone(g, x))).toEqual(['hand', 'graveyard']);
  });

  it('Feather: a spell that is countered goes to the graveyard and stays there', () => {
    let g = game(['Feather, the Redeemed', GROW]);
    field(g, 'Feather, the Redeemed');
    const spell = give(g, 'alice', 'Grow', 'hand');
    g = cast(g, 'alice', spell, { targets: [[on(field(g, 'Bear'))]] });
    g = settle(g, {}, (x) => x.stack.length === 1 && !x.pending);
    mana(g, 'bob');
    g = act(g, { type: 'pass', player: g.priority! });
    g = settle(cast(g, 'bob', give(g, 'bob', 'Counterspell', 'hand'), { targets: [[on(spell)]] }));
    g = until(g, 'alice', 'end');
    expect(zone(g, spell)).toBe('graveyard');
  });

  it('Lilah: a two-color spell is plotted, for a later turn', () => {
    let g = game(['Lilah, Undefeated Slickshot', TWO, GROW]);
    mana(g);
    const lilah = field(g, 'Lilah, Undefeated Slickshot');
    const [two, one] = [give(g, 'alice', 'Two Colors', 'hand'), give(g, 'alice', 'Grow', 'hand')];
    g = settle(cast(g, 'alice', two, { targets: [[on(lilah)]] }));
    g = settle(cast(g, 'alice', one, { targets: [[on(lilah)]] }));
    expect([zone(g, two), zone(g, one)]).toEqual(['exile', 'graveyard']);
    const offered = (x: GameState) => legalActions(x, 'alice').some((a) => a.type === 'cast' && a.object === two);
    expect(offered(g)).toBe(false);
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1');
    expect(offered(g)).toBe(true);
  });
});

describe('discarded, or leaving, to somewhere else', () => {
  it("Loxodon Smiter enters when an opponent's effect has it discarded, and not on its owner's own", () => {
    for (const who of ['alice', 'bob'] as const) {
      let g = game(['Loxodon Smiter', DISCARDS]);
      if (who === 'bob') g = until(g, 'bob', 'main1');
      g.zones.hand.alice = [];
      const smiter = give(g, 'alice', 'Loxodon Smiter', 'hand');
      const forest = give(g, 'alice', 'Forest', 'hand');
      g = play(g, 'Mind Rot', { targets: [[at('alice')]] }, {}, who);
      expect([zone(g, smiter), zone(g, forest)]).toEqual([who === 'bob' ? 'battlefield' : 'graveyard', 'graveyard']);
    }
  });

  it('Library of Leng: on top of the library, for an effect and not for the hand size', () => {
    let g = game(['Library of Leng', DISCARDS]);
    field(g, 'Library of Leng');
    g.zones.hand.alice = [];
    const cards = [give(g, 'alice', 'Bear', 'hand'), give(g, 'alice', 'Ogre', 'hand')];
    g = play(g, 'Mind Rot', { targets: [[at('alice')]] }, { choose_option: ['Library', 'raveyard'].map((w): Reply => (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options[w === 'Library' ? 0 : 1]! })) });
    expect(cards.map((x) => zone(g, x)).sort()).toEqual(['graveyard', 'library']);
    // CR 701.9c: the others know that a card was discarded, not which one went to the library.
    const top = cards.find((x) => zone(g, x) === 'library')!;
    expect([JSON.stringify(viewFor(g, 'bob')).includes(`"${top}"`), JSON.stringify(viewFor(g, 'bob')).split('"type":"discarded"').length - 1]).toEqual([false, 2]);
  });

  it('Library of Leng: what a discard sets off is about a card, and only its owner knows which (CR 701.9c)', () => {
    let g = game(['Library of Leng', DISCARDS, vanilla('Converter', 'Artifact', '{1}', 'Whenever you discard a card, you may exile that card from your graveyard.')]);
    field(g, 'Library of Leng');
    field(g, 'Converter');
    g.zones.hand.alice = [];
    const cards = [give(g, 'alice', 'Bear', 'hand'), give(g, 'alice', 'Ogre', 'hand')];
    const reply = { choose_option: ['Library', 'raveyard'].map((w): Reply => (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options[w === 'Library' ? 0 : 1]! })) };
    g = settle(cast(g, 'alice', give(g, 'alice', 'Mind Rot', 'hand'), { targets: [[at('alice')]] }), reply, (x) => x.stack.length === 2 && x.stack.every((e) => e.kind === 'ability'));
    const [top, down] = ['library', 'graveyard'].map((w) => cards.find((x) => zone(g, x) === w)!);
    const said = (id: string) => JSON.stringify(viewFor(g, 'bob').stack).includes(`"${id}"`);
    expect([said(top!), said(down!)]).toEqual([false, true]);
  });

  it('Ravenous Slime grows by the power the creature had', () => {
    let g = game(['Ravenous Slime']);
    const slime = field(g, 'Ravenous Slime');
    const [theirs, mine] = [field(g, 'Ogre', 'bob'), field(g, 'Ogre')];
    g.objects[theirs]!.counters['+1/+1'] = 2;
    for (const x of [theirs, theirs, mine]) g = play(g, 'Pain', { targets: [[on(x)]] });
    expect([zone(g, theirs), zone(g, mine), g.objects[slime]!.counters['+1/+1']]).toEqual(['exile', 'graveyard', 5]);
  });

  it('Realmbreaker: the land it took is exiled if it would leave', () => {
    let g = game(['Realmbreaker, the Invasion Tree', vanilla('Raze', 'Sorcery', '{0}', 'Destroy target land.')]);
    mana(g);
    const tree = field(g, 'Realmbreaker, the Invasion Tree');
    const ids = library(g, 'bob', 'Island', 'Bear', 'Bear', 'Forest');
    g = use(g, tree, { targets: [[at('bob')]] }, { choose_objects: pickNamed('Island') });
    expect([zone(g, ids[0]!), g.objects[ids[0]!]!.controller, g.objects[ids[0]!]!.tapped]).toEqual(['battlefield', 'alice', true]);
    g = play(g, 'Raze', { targets: [[on(ids[0]!)]] });
    expect(zone(g, ids[0]!)).toBe('exile');
  });

  it('The Eighth Doctor: a historic card from the graveyard, once, and exiled when it leaves', () => {
    let g = game(['The Eighth Doctor']);
    mana(g);
    field(g, 'The Eighth Doctor');
    const [rock, big] = [give(g, 'alice', 'Rock', 'graveyard'), give(g, 'alice', 'Big Rock', 'graveyard')];
    const bear = give(g, 'alice', 'Bear', 'graveyard');
    const offered = (x: GameState) => [rock, big, bear].filter((id) => legalActions(x, 'alice').some((a) => a.type === 'cast' && a.object === id));
    expect(offered(g)).toEqual([rock, big]);
    g = settle(cast(g, 'alice', rock));
    expect(offered(g)).toEqual([]);
    g.cards = { ...g.cards, Break: vanilla('Break', 'Sorcery', '{0}', 'Destroy target artifact.') };
    g = play(g, 'Break', { targets: [[on(rock)]] });
    expect(zone(g, rock)).toBe('exile');
  });

  it('Mistcaller: until end of turn, a creature that was not cast is exiled', () => {
    let g = game(['Mistcaller', BLINK, SOLDIERS]);
    mana(g);
    const caller = field(g, 'Mistcaller');
    const dead = give(g, 'alice', 'Ogre', 'graveyard');
    const bear = give(g, 'alice', 'Bear', 'hand');
    g = use(g, caller);
    g = settle(cast(g, 'alice', bear));
    g = play(g, 'Raise', { targets: [[on(dead)]] });
    g = play(g, 'Muster');
    expect([zone(g, bear), zone(g, dead), tokens(g, 'alice', 'Soldier').length]).toEqual(['battlefield', 'exile', 2]);
  });
});

describe('cards revealed until one is found', () => {
  it('Goblin Charbelcher: the nonland cards, doubled by a Mountain, and all of them to the bottom', () => {
    for (const [land, dealt] of [['Forest', 3], ['Mountain', 6]] as const) {
      let g = game(['Goblin Charbelcher', RED]);
      mana(g);
      const belcher = field(g, 'Goblin Charbelcher');
      const ids = library(g, 'alice', 'Red One', 'Bear', 'Red One', land, 'Bear');
      const life = g.players.bob!.life;
      g = use(g, belcher, { targets: [[at('bob')]] }, inOrder);
      expect([life - g.players.bob!.life, g.zones.library.alice!.length, g.zones.library.alice![0]]).toEqual([dealt, 5, ids[4]]);
    }
  });

  it('Spoils of the Vault: 1 life for each card exiled', () => {
    let g = game([free('Spoils of the Vault')]);
    const ids = library(g, 'alice', 'Bear', 'Ogre', 'Cat', 'Giant', 'Bear');
    const life = g.players.alice!.life;
    g = play(g, 'Spoils of the Vault', {}, pick(/^Giant$/));
    expect([ids.map((x) => zone(g, x)), life - g.players.alice!.life]).toEqual([['exile', 'exile', 'exile', 'hand', 'library'], 3]);
  });

  it('Part in Friendship: a creature your lands can pay for enters, another goes to hand', () => {
    for (const [n, where] of [[2, 'battlefield'], [1, 'hand']] as const) {
      let g = game(['Part in Friendship', vanilla('Doom', 'Sorcery', '{0}', 'Destroy target creature.')]);
      field(g, 'Part in Friendship');
      lands(g, 'alice', n);
      const ids = library(g, 'alice', 'Forest', 'Bear', 'Ogre');
      g = play(g, 'Doom', { targets: [[on(field(g, 'Cat'))]] });
      expect([zone(g, ids[1]!), g.zones.library.alice!.at(-1)]).toEqual([where, ids[0]]);
    }
  });
});

describe('something else done instead', () => {
  it('Topography Tracker and Twists and Turns: each once for one explore', () => {
    let g = game(['Topography Tracker', 'Twists and Turns // Mycoid Maze', EXPLORE, RED]);
    const bear = field(g, 'Bear');
    field(g, 'Topography Tracker');
    library(g, 'alice', 'Forest', 'Forest', 'Forest', 'Forest');
    let start = hand(g);
    g = play(g, 'Look Around', { targets: [[on(bear)]] });
    expect(hand(g) - start).toBe(2);
    // With both: it explores twice, and a scry comes with each, or before the two.
    field(g, 'Twists and Turns // Mycoid Maze');
    library(g, 'alice', 'Forest', 'Forest', 'Forest', 'Forest');
    start = hand(g);
    let scried = 0;
    g = play(g, 'Look Around', { targets: [[on(bear)]] }, { ...pick(/./), scry: (p) => (scried++, { kind: 'scry', bottom: [], top: (p as { objects: string[] }).objects }) as never } as Kinds);
    expect(hand(g) - start).toBe(2);
    expect(scried).toBeGreaterThan(0);
  });

  it('Leader, Super-Genius draws before a creature connives', () => {
    let g = game(['Leader, Super-Genius', CONNIVE]);
    field(g, 'Leader, Super-Genius');
    const bear = field(g, 'Bear');
    library(g, 'alice', 'Ogre', 'Ogre', 'Ogre');
    const start = hand(g);
    g = play(g, 'Scheme', { targets: [[on(bear)]] }, { discard: (p, x) => ({ kind: 'discard', objects: [x.zones.hand[(p as { player: string }).player]!.find((id) => x.cards[x.objects[id]!.card]!.name === 'Ogre')!] }) });
    expect([hand(g) - start, g.objects[bear]!.counters['+1/+1'], g.zones.library.alice!.length]).toEqual([1, 1, 1]);
  });

  it('Eligeth draws instead of scrying; with Kenessos, one card more', () => {
    for (const both of [false, true]) {
      let g = game(['Eligeth, Crossroads Augur', 'Kenessos, Priest of Thassa', SCRY2]);
      field(g, 'Eligeth, Crossroads Augur');
      if (both) field(g, 'Kenessos, Priest of Thassa');
      const start = hand(g);
      g = play(g, 'Look Ahead', {}, { ...pick(/plus one/) });
      expect(hand(g) - start).toBe(both ? 3 : 2);
    }
  });

  it('Alms Collector: two or more cards become one each', () => {
    let g = game(['Alms Collector', DRAW3]);
    field(g, 'Alms Collector', 'bob');
    const start = [hand(g), hand(g, 'bob')];
    g = play(g, 'Draw Three');
    expect([hand(g) - start[0]!, hand(g, 'bob') - start[1]!]).toEqual([1, 1]);
    g = play(g, 'Free Draw');
    expect([hand(g) - start[0]!, hand(g, 'bob') - start[1]!]).toEqual([2, 1]);
  });

  it('Quantum Riddler: one more card, with an empty hand, and one more for the whole draw', () => {
    let g = game(['Quantum Riddler', DRAW3]);
    field(g, 'Quantum Riddler');
    g.zones.hand.alice = [];
    g = play(g, 'Draw Three');
    expect(hand(g)).toBe(4);
    g = play(g, 'Draw Three');
    expect(hand(g)).toBe(7);
  });

  it('The Golden Throne and Stunning Reversal keep a player in the game, once', () => {
    let g = game(['The Golden Throne', BURN]);
    const throne = field(g, 'The Golden Throne');
    g.players.bob!.life = 90;
    g = play(g, 'Burn');
    expect([g.players.alice!.life, zone(g, throne), g.over]).toEqual([1, 'exile', false]);
    g = play(g, 'Burn');
    expect(g.over).toBe(true);

    g = game([free('Stunning Reversal'), BURN]);
    g.players.bob!.life = 90;
    const spell = give(g, 'alice', 'Stunning Reversal', 'hand');
    g = settle(cast(g, 'alice', spell));
    expect(zone(g, spell)).toBe('exile');
    const start = hand(g);
    g = play(g, 'Burn');
    expect([g.players.alice!.life, hand(g) - start, g.over]).toEqual([1, 7, false]);
    g = play(g, 'Burn');
    expect(g.over).toBe(true);
  });

  it("Krark's Thumb: two coins, and the player keeps one", () => {
    let kept = 0;
    for (let i = 0; i < 12; i++) {
      let g = game(["Krark's Thumb", COIN]);
      g.rng = i * 7919 + 1;
      field(g, "Krark's Thumb");
      const life = g.players.alice!.life;
      let asked = false;
      g = play(g, 'Coin', {}, { choose_option: () => ((asked = true), { kind: 'choose_option', choice: 'Win the flip' }) });
      if (asked) expect(g.players.alice!.life - life).toBe(5);
      kept += asked ? 1 : 0;
    }
    expect(kept).toBeGreaterThan(0);
  });

  it('Vizier of Remedies: one counter fewer, so Devoted Druid untaps for nothing', () => {
    let g = game(['Vizier of Remedies', 'Devoted Druid', SHRINK, vanilla('No Minus', 'Creature — Phyrexian', '{1}{G}', "Creatures you control can't have -1/-1 counters put on them.")]);
    field(g, 'Vizier of Remedies');
    const ogre = field(g, 'Ogre');
    g = play(g, 'Shrink', { targets: [[on(ogre)]] });
    expect(g.objects[ogre]!.counters['-1/-1']).toBe(1);
    const druid = field(g, 'Devoted Druid');
    for (let i = 0; i < 3; i++) {
      g = act(g, { type: 'activate_mana', player: 'alice', object: druid, ability: 0 } as Action);
      g = use(g, druid);
    }
    expect([g.players.alice!.pool.G, g.objects[druid]!.counters['-1/-1'] ?? 0, g.objects[druid]!.tapped]).toEqual([3, 0, false]);
    // A creature that can't have the counters can't pay with one (CR 118.3).
    field(g, 'No Minus');
    expect(legalActions(g, 'alice').filter((a) => a.type === 'activate' && a.object === druid)).toEqual([]);
  });
});

describe('other tokens', () => {
  it('Jinnie Fay: Cats or Dogs, or the tokens as they are', () => {
    for (const [index, made] of [[0, 'Cat'], [1, 'Dog'], [2, 'Food']] as const) {
      let g = game(["Jinnie Fay, Jetmir's Second", FOOD]);
      field(g, "Jinnie Fay, Jetmir's Second");
      g = play(g, 'Lunch', {}, { choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options.find((o) => (made === 'Food' ? /as they are/ : new RegExp(`^${made}`)).test(o))! }) });
      expect([made, ['Cat', 'Dog', 'Food'].map((n) => tokens(g, 'alice', n).length)]).toEqual([made, ['Cat', 'Dog', 'Food'].map((n) => (n === made ? 2 : 0))]);
    }
  });

  it('Mirrormind Crown and Moonlit Meditation: copies, the first time each turn', () => {
    for (const name of ['Mirrormind Crown', 'Moonlit Meditation']) {
      let g = game([name, FOOD]);
      wear(g, name, field(g, 'Giant'));
      g = play(g, 'Lunch', {}, pick(/^Giant/));
      g = play(g, 'Lunch', {}, pick(/^Giant/));
      expect([name, tokens(g, 'alice', 'Giant').length, tokens(g, 'alice', 'Food').length]).toEqual([name, 2, 2]);
    }
    let g = game(['Mirrormind Crown', FOOD]);
    wear(g, 'Mirrormind Crown', field(g, 'Giant'));
    g = play(g, 'Lunch', {}, pick(/as they are/));
    expect([tokens(g, 'alice', 'Giant').length, tokens(g, 'alice', 'Food').length]).toEqual([0, 2]);
  });

  it('Draconic Visitor turns artifact tokens into Dragons; Bilbo adds a Treasure to each Food', () => {
    let g = game(['Draconic Visitor', FOOD, SOLDIERS]);
    field(g, 'Draconic Visitor');
    g = play(play(g, 'Lunch'), 'Muster');
    expect(['Dragon', 'Food', 'Soldier'].map((n) => tokens(g, 'alice', n).length)).toEqual([2, 0, 2]);
    expect(size(g, tokens(g, 'alice', 'Dragon')[0]!)).toEqual([5, 5]);
    g = game(['Bilbo, Fellow Conspirator', FOOD, SOLDIERS]);
    field(g, 'Bilbo, Fellow Conspirator');
    g = play(play(g, 'Lunch'), 'Muster');
    expect(['Treasure', 'Food', 'Soldier'].map((n) => tokens(g, 'alice', n).length)).toEqual([2, 2, 2]);
  });
});

describe('mana of another type', () => {
  it('Contamination: one {B} from every land, which can pay for black and nothing else', () => {
    const g = game(['Contamination', vanilla('Black Card', 'Sorcery', '{B}{B}', 'You gain 1 life.'), vanilla('Green Card', 'Sorcery', '{G}', 'You gain 1 life.')]);
    field(g, 'Contamination', 'bob');
    const [forest, tomb] = [field(g, 'Forest'), field(g, 'Tomb')];
    const [black, green] = [give(g, 'alice', 'Black Card', 'hand'), give(g, 'alice', 'Green Card', 'hand')];
    const offered = legalActions(g, 'alice').flatMap((a) => (a.type === 'cast' ? [a.object] : []));
    expect([offered.includes(black), offered.includes(green)]).toEqual([true, false]);
    let one = act(g, { type: 'activate_mana', player: 'alice', object: forest, ability: 0 } as Action);
    one = act(one, { type: 'activate_mana', player: 'alice', object: tomb, ability: 0 } as Action);
    expect([one.players.alice!.pool.B, one.players.alice!.pool.G, one.players.alice!.pool.C]).toEqual([2, 0, 0]);
    expect(settle(cast(g, 'alice', black)).players.alice!.life).toBeGreaterThan(0);
  });

  it('Naked Singularity goes by land type; Pale Moon spares basics and ends with the turn', () => {
    let g = game(['Naked Singularity', free('Pale Moon')]);
    field(g, 'Naked Singularity');
    const forest = field(g, 'Forest');
    expect(act(g, { type: 'activate_mana', player: 'alice', object: forest, ability: 0 } as Action).players.alice!.pool.B).toBe(1);

    g = game([free('Pale Moon'), vanilla('Grove', 'Land', '', '{T}: Add {G}.')]);
    const [grove, basic] = [field(g, 'Grove'), field(g, 'Forest')];
    const tapped = (x: GameState, id: string) => act(x, { type: 'activate_mana', player: 'alice', object: id, ability: 0 } as Action).players.alice!.pool;
    g = play(g, 'Pale Moon');
    expect([tapped(g, grove).C, tapped(g, grove).G, tapped(g, basic).G]).toEqual([1, 0, 1]);
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1');
    expect([tapped(g, grove).C, tapped(g, grove).G]).toEqual([0, 1]);
  });
});

describe('found while comparing', () => {
  it("Pain for All: any target but the creature itself, and each opponent takes what it's dealt", () => {
    let g = game([free('Pain for All')], { players: 3 });
    const [giant, bear] = [field(g, 'Giant'), field(g, 'Bear', 'bob')];
    let offered: string[] = [];
    g = play(g, 'Pain for All', { targets: [[on(giant)]] }, {
      trigger_targets: (p) => {
        offered = (p as unknown as { prompts: { candidates: { object?: string }[] }[] }).prompts[0]!.candidates.flatMap((x) => (x.object ? [x.object] : []));
        return { kind: 'trigger_targets', targets: [[on(bear)]] } as never;
      },
    });
    expect([offered.includes(giant), offered.includes(bear), zone(g, bear)]).toEqual([false, true, 'graveyard']);
    const life = ['alice', 'bob', 'carol'].map((p) => g.players[p]!.life);
    g = play(g, 'Pain', { targets: [[on(giant)]] });
    expect(['alice', 'bob', 'carol'].map((p, i) => life[i]! - g.players[p]!.life)).toEqual([0, 3, 3]);
  });
});
void [hit, chars, to];
