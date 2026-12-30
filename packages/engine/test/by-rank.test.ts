import { describe, expect, it } from 'vitest';
import { apply, chars, createGame, legalActions, type Action, type GameState } from '../src/index.js';
import { act, CARDS, give, makeCard, toStep } from './helpers.js';
import { PLAIN, settle, type Reply } from './cedh.js';
import { CARD, game, MORE, no, onTop, pickNamed, tokens, yes, zone, type Kinds } from './printed.js';
import { calm, field, fight, hand, life, mana, pay, pick, play, player, size, to, until, walker, wear } from './scenes.js';

/** The most-played cards that weren't automatic yet, taken in order: companions, directions, who chooses blocks, hexproof set aside, abilities given for good. */
const named = (...names: string[]): Kinds => ({ choose_objects: pickNamed(...names) });
const uses = (g: GameState, object: string, more: object = {}, replies: Kinds = {}, who = 'alice', nth = 0): GameState => {
  const found = legalActions(g, who).filter((a) => a.type === 'activate' && a.object === object)[nth];
  if (!found) throw new Error('not offered');
  return settle(act(g, { ...found, ...more } as Action), replies);
};
const can = (g: GameState, object: string, who = 'alice') => legalActions(g, who).filter((a) => a.type === 'activate' && a.object === object).length;
const targets = (...ids: string[]) => ({ targets: [ids.map((object) => ({ kind: 'object', object }))] });
const loyal = (g: GameState, id: string) => g.objects[id]!.counters.loyalty ?? 0;
const kinds = (g: GameState, id: string) => [...chars(g, g.objects[id]!).supertypes, ...chars(g, g.objects[id]!).types, ...chars(g, g.objects[id]!).subtypes];
const has = (g: GameState, id: string) => chars(g, g.objects[id]!).keywords.map((k) => k.id).filter((k) => k !== 'ability');
const SHARE: Kinds = { assign_combat_damage: (p) => ({ kind: 'assign_combat_damage', assignments: Object.fromEntries((p as { choices: { attacker: string; suggested: unknown }[] }).choices.map((c) => [c.attacker, c.suggested])) }) as never };
const of = (g: GameState, id: string) => g.objects[id]!.controller;
const four = (...names: string[]) => game(names, { players: 4 });
const attackers = (g: GameState): GameState => settle(g, {}, (x) => x.pending?.kind === 'declare_attackers');
/** Whether this attack may be declared. */
const allowed = (g: GameState, ...attacks: [string, object][]) => apply(g, { type: 'choose', player: g.pending!.player, answer: { kind: 'declare_attackers', attacks: attacks.map(([attacker, target]) => ({ attacker, target })) } } as Action).ok;

describe('companions (CR 702.139)', () => {
  const deck = (...names: string[]) => [...names, ...Array.from({ length: 60 - names.length }, () => 'Forest')];
  const start = (companion: string, main: string[]) =>
    createGame({
      players: [{ id: 'alice', name: 'Alice', deck: main, companion }, { id: 'bob', name: 'Bob', deck: deck() }],
      cards: { ...CARDS, ...Object.fromEntries([...PLAIN, ...MORE, ...Object.values(CARD)].map((c) => [c.name, c])) },
      format: 'constructed',
      seed: 7,
    }).state;

  it('is put into its owner’s hand once, for {3}, in a main phase with nothing on the stack', () => {
    let g = toStep(settle(start('Lurrus of the Dream-Den', deck('Cat', 'Shrine')), { ...calm, mulligan: { kind: 'mulligan', keep: true } as never }, (x) => x.started), 'main1', 'alice');
    expect(g.players.alice!.companion).toBe('Lurrus of the Dream-Den');
    const offered = () => legalActions(g, 'alice').filter((a) => a.type === 'companion');
    expect(offered()).toEqual([]);
    mana(g, 'alice', 1);
    const before = hand(g);
    g = act(g, offered()[0]!);
    expect([hand(g), g.players.alice!.companion, offered()]).toEqual([before + 1, undefined, []]);
    expect(g.cards[g.objects[g.zones.hand.alice!.at(-1)!]!.card]!.name).toBe('Lurrus of the Dream-Den');
    expect(Object.values(g.players.alice!.pool).reduce((n, x) => n + x, 0)).toBe(3);
  });

  it('only with a deck that meets its condition', () => {
    const fits = (companion: string, ...main: string[]) => {
      try {
        return Boolean(start(companion, deck(...main)));
      } catch (e) {
        return String(e).includes('companion') ? false : String(e);
      }
    };
    expect([fits('Lurrus of the Dream-Den', 'Cat'), fits('Lurrus of the Dream-Den', 'Costly'), fits('Lurrus of the Dream-Den', 'Giant')]).toEqual([true, true, false]);
    expect([fits('Gyruda, Doom of Depths', 'Legend'), fits('Gyruda, Doom of Depths', 'Cat')]).toEqual([true, false]);
    expect([fits('Obosh, the Preypiercer', 'Cat'), fits('Obosh, the Preypiercer', 'Legend')]).toEqual([true, false]);
    expect([fits('Keruga, the Macrosage', 'Giant'), fits('Keruga, the Macrosage', 'Cat')]).toEqual([true, false]);
    expect([fits('Kaheera, the Orphanguard', 'Cat', 'Pain'), fits('Kaheera, the Orphanguard', 'Giant')]).toEqual([true, false]);
    expect([fits('Lutri, the Spellchaser', 'Cat', 'Giant'), fits('Lutri, the Spellchaser', 'Cat', 'Cat')]).toEqual([true, false]);
    expect([fits('Umori, the Collector', 'Cat', 'Giant'), fits('Umori, the Collector', 'Cat', 'Pain')]).toEqual([true, false]);
    expect([fits('Zirda, the Dawnwaker', 'Sword', 'Pain'), fits('Zirda, the Dawnwaker', 'Cat')]).toEqual([true, false]);
    // A card that isn't a companion can't be one.
    expect(fits('Giant', 'Cat')).toBe(false);
  });
});

describe('left and right', () => {
  it('Pramikon, Sky Rampart: attacks only against the nearest opponent in that direction (CR 803.1a)', () => {
    let g = four('Pramikon, Sky Rampart');
    const cat = field(g, 'Cat');
    mana(g);
    g = attackers(play(g, 'Pramikon, Sky Rampart', {}, { as_enters: { kind: 'as_enters', choice: 'left' } as never }));
    expect(['bob', 'carol', 'dave'].map((p) => allowed(g, [cat, player(p)]))).toEqual([true, false, false]);
    g.players.bob!.lost = true;
    expect(['carol', 'dave'].map((p) => allowed(g, [cat, player(p)]))).toEqual([true, false]);
  });

  it('Mystic Barrier: chosen anew each upkeep, for every player', () => {
    let g = four('Mystic Barrier');
    const cat = field(g, 'Cat');
    const ogre = field(g, 'Ogre', 'bob');
    mana(g);
    g = attackers(play(g, 'Mystic Barrier', {}, pick(/right/i)));
    expect(['bob', 'carol', 'dave'].map((p) => allowed(g, [cat, player(p)]))).toEqual([false, false, true]);
    g = settle(g, calm, (x) => x.active === 'bob' && x.pending?.kind === 'declare_attackers');
    expect(['alice', 'carol', 'dave'].map((p) => allowed(g, [ogre, player(p)]))).toEqual([true, false, false]);
  });

  it('Teyo, Geometric Tactician: until your next turn, whether or not Teyo is still there', () => {
    let g = four('Teyo, Geometric Tactician');
    const teyo = field(g, 'Teyo, Geometric Tactician');
    g.objects[teyo]!.counters = { loyalty: 2 };
    const ogre = field(g, 'Ogre', 'bob');
    g = uses(g, teyo, {}, pick(/left/i), 'alice', legalActions(g, 'alice').filter((a) => a.type === 'activate' && a.object === teyo).length - 1);
    expect(zone(g, teyo)).toBe('graveyard');
    g = settle(g, calm, (x) => x.active === 'bob' && x.pending?.kind === 'declare_attackers');
    expect(['alice', 'carol', 'dave'].map((p) => allowed(g, [ogre, player(p)]))).toEqual([false, true, false]);
  });

  it('Aminatou, the Fateshifter: everyone’s nonland permanents move one seat, all at once', () => {
    let g = four('Aminatou, the Fateshifter');
    const aminatou = field(g, 'Aminatou, the Fateshifter');
    g.objects[aminatou]!.counters = { loyalty: 6 };
    const mine = ['alice', 'bob', 'carol', 'dave'].map((p) => field(g, 'Cat', p));
    const land = give(g, 'bob', 'Forest', 'battlefield');
    g = uses(g, aminatou, {}, pick(/left/i), 'alice', legalActions(g, 'alice').filter((a) => a.type === 'activate' && a.object === aminatou).length - 1);
    expect(mine.map((id) => of(g, id))).toEqual(['dave', 'alice', 'bob', 'carol']);
    expect(of(g, land)).toBe('bob');
  });

  it('Order of Succession: each chooses from the next player, and gains control of the one chosen', () => {
    let g = four('Order of Succession');
    const giants = ['alice', 'bob', 'carol', 'dave'].map((p) => field(g, 'Giant', p));
    const cats = ['alice', 'bob', 'carol', 'dave'].map((p) => field(g, 'Cat', p));
    mana(g);
    g = play(g, 'Order of Succession', {}, { ...pick(/right/i), ...named('Giant') });
    expect(giants.map((id) => of(g, id))).toEqual(['bob', 'carol', 'dave', 'alice']);
    expect(cats.map((id) => of(g, id))).toEqual(['alice', 'bob', 'carol', 'dave']);
  });

  it('Grenzo’s Rebuttal: from the permanents of the player to their left; Bucknard’s Everfull Purse goes to the right', () => {
    let g = four("Grenzo's Rebuttal", "Bucknard's Everfull Purse");
    const [cat, giant, ogre, mine] = [field(g, 'Cat', 'bob'), field(g, 'Giant', 'bob'), field(g, 'Ogre', 'dave'), field(g, 'Legend')];
    const purse = field(g, "Bucknard's Everfull Purse");
    mana(g);
    g = uses(g, purse);
    expect([of(g, purse), tokens(g, 'alice', 'Treasure').length > 0]).toEqual(['dave', true]);
    g = play(g, "Grenzo's Rebuttal", {}, { choose_objects: (p, s) => {
      const c = (p as { candidates: string[] }).candidates;
      return { kind: 'choose_objects', objects: [c.find((x) => ['Giant', 'Legend'].includes(s.cards[s.objects[x]!.card]!.name)) ?? c[0]!] };
    } });
    // Alice took bob's Giant, dave took one of alice's creatures, carol took dave's Ogre.
    expect([zone(g, cat), zone(g, giant), zone(g, ogre), zone(g, mine)]).toEqual(['battlefield', 'graveyard', 'graveyard', 'graveyard']);
  });
});

describe('who chooses blocks, and how many', () => {
  it('Brutal Hordechief: your opponents’ creatures block, and you choose how (CR 509.1a)', () => {
    let g = game(['Brutal Hordechief']);
    const [chief, giant, cat] = [field(g, 'Brutal Hordechief'), field(g, 'Giant'), field(g, 'Cat', 'bob')];
    mana(g);
    g = uses(g, chief);
    g = attackers(g);
    g = act(g, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [giant, chief].map((attacker) => ({ attacker, target: player('bob') })) } } as Action);
    g = settle(g, {}, (x) => x.pending?.kind === 'declare_blockers');
    expect([g.pending!.player, life(g, 'alice', 'bob')]).toEqual(['alice', [22, 18]]);
    expect(apply(g, { type: 'choose', player: 'alice', answer: { kind: 'declare_blockers', blocks: [] } } as Action).ok).toBe(false);
    g = settle(act(g, { type: 'choose', player: 'alice', answer: { kind: 'declare_blockers', blocks: [{ blocker: cat, attacker: giant }] } } as Action), {}, (x) => x.step === 'main2');
    expect([zone(g, cat), life(g, 'bob')]).toEqual(['graveyard', [15]]);
  });

  it('Odric, Master Tactician: only with three others attacking', () => {
    let g = game(['Odric, Master Tactician']);
    const [odric, giant] = [field(g, 'Odric, Master Tactician'), field(g, 'Giant', 'bob')];
    const cats = [1, 2, 3].map(() => field(g, 'Cat'));
    g = attackers(g);
    const go = (ids: string[]) => settle(act(g, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: ids.map((attacker) => ({ attacker, target: player('bob') })) } } as Action), {}, (x) => x.pending?.kind === 'declare_blockers');
    expect([go([odric, ...cats]).pending!.player, go([odric, ...cats.slice(1)]).pending!.player]).toEqual(['alice', 'bob']);
    const s = settle(act(go([odric, ...cats]), { type: 'choose', player: 'alice', answer: { kind: 'declare_blockers', blocks: [] } } as Action), {}, (x) => x.step === 'main2');
    expect([zone(s, giant), life(s, 'bob')]).toEqual(['battlefield', [20 - 3 - 3]]);
  });

  it('Mirri, Weatherlight Duelist: each opponent blocks with one; while she is tapped, one creature attacks you', () => {
    let g = game(['Mirri, Weatherlight Duelist']);
    const [mirri, ogre] = [field(g, 'Mirri, Weatherlight Duelist'), field(g, 'Ogre')];
    const cats = [field(g, 'Cat', 'bob'), field(g, 'Cat', 'bob')];
    g = attackers(g);
    g = act(g, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [mirri, ogre].map((attacker) => ({ attacker, target: player('bob') })) } } as Action);
    g = settle(g, {}, (x) => x.pending?.kind === 'declare_blockers');
    const block = (n: number) => ({ type: 'choose', player: 'bob', answer: { kind: 'declare_blockers', blocks: cats.slice(0, n).map((blocker) => ({ blocker, attacker: ogre })) } }) as Action;
    expect([apply(g, block(2)).ok, apply(g, block(1)).ok]).toEqual([false, true]);
    g = settle(act(g, block(0)), calm, (x) => x.active === 'bob' && x.pending?.kind === 'declare_attackers');
    expect([allowed(g, ...cats.map((c): [string, object] => [c, player('alice')])), allowed(g, [cats[0]!, player('alice')])]).toEqual([false, true]);
  });

  it('Brimaz, King of Oreskos and Flash Foliage: a token that is blocking (CR 509.4)', () => {
    let g = game(['Brimaz, King of Oreskos', 'Flash Foliage']);
    const [brimaz, ogre] = [field(g, 'Brimaz, King of Oreskos'), field(g, 'Ogre', 'bob')];
    g = until(g, 'bob', 'main1');
    g = fight(g, [[ogre, player('alice')]], [[brimaz, ogre]], SHARE);
    // The Ogre took 4 and 1; Brimaz survived its 3.
    expect([zone(g, ogre), zone(g, brimaz), tokens(g, 'alice', 'Cat Soldier').length, life(g, 'alice')]).toEqual(['graveyard', 'battlefield', 1, [20]]);
    let s = game(['Brimaz, King of Oreskos', 'Flash Foliage']);
    const giant = field(s, 'Giant', 'bob');
    mana(s);
    s = settle(until(s, 'bob', 'main1'), {}, (x) => x.pending?.kind === 'declare_attackers');
    s = act(s, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [{ attacker: giant, target: player('alice') }] } } as Action);
    s = settle(s, { declare_blockers: { kind: 'declare_blockers', blocks: [] } }, (x) => x.step === 'declare_blockers' && !x.pending && x.priority === 'alice');
    mana(s);
    s = play(s, 'Flash Foliage', targets(giant), calm);
    s = settle(s, calm, (x) => x.step === 'main2');
    expect([life(s, 'alice'), tokens(s, 'alice', 'Saproling')]).toEqual([[20], []]);
  });

  it('Berserker’s Frenzy: the better of two dice', () => {
    for (let i = 0; i < 6; i++) {
      let g = game(["Berserker's Frenzy"]);
      for (let k = 0; k < i; k++) g = play(g, 'Free Draw');
      const [ogre, cat] = [field(g, 'Ogre'), field(g, 'Cat', 'bob')];
      mana(g);
      g = play(g, "Berserker's Frenzy", {}, { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates }) });
      g = attackers(g);
      g = act(g, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: ogre, target: player('bob') }] } } as Action);
      g = settle(g, {}, (x) => x.pending?.kind === 'declare_blockers');
      const mine = g.pending!.player === 'alice';
      // Either bob has to block, or alice says who blocks.
      expect(apply(g, { type: 'choose', player: g.pending!.player, answer: { kind: 'declare_blockers', blocks: [] } } as Action).ok).toBe(mine);
      expect(cat in g.objects).toBe(true);
    }
  });
});

describe('hexproof, ward and copying set aside', () => {
  const hex = makeCard({ name: 'Hexer', type_line: 'Creature — Bear', mana_cost: '{1}', oracle_text: 'Hexproof', power: '2', toughness: '2' } as never);
  const warded = makeCard({ name: 'Warded', type_line: 'Creature — Bear', mana_cost: '{1}', oracle_text: 'Ward {9}', power: '2', toughness: '2' } as never);
  const bolt = (g: GameState, id: string, who = 'alice') => apply(g, { type: 'cast', player: who, object: give(g, who, 'Red Card', 'hand'), autoTap: true, ...targets(id) } as Action).ok;

  it('Glaring Spotlight: your spells may target your opponents’ hexproof creatures, theirs may not target yours (CR 702.11e)', () => {
    let g = game(['Glaring Spotlight', hex]);
    const [theirs, mine] = [field(g, 'Hexer', 'bob'), field(g, 'Hexer')];
    mana(g);
    expect(bolt(g, theirs)).toBe(false);
    const lamp = field(g, 'Glaring Spotlight');
    expect(bolt(g, theirs)).toBe(true);
    g = uses(g, lamp);
    expect([zone(g, lamp), has(g, mine)]).toEqual(['graveyard', ['hexproof', 'hexproof']]);
    expect(bolt(g, theirs)).toBe(false);
  });

  it('Detection Tower and Kaya: their players too; the Tower for one turn', () => {
    let g = game(['Detection Tower', hex, 'Kaya, Bane of the Dead', 'Leyline of Sanctity'].filter((n) => typeof n !== 'string' || CARD[n]));
    const [tower, theirs] = [field(g, 'Detection Tower'), field(g, 'Hexer', 'bob')];
    mana(g);
    g = uses(g, tower);
    expect(bolt(g, theirs)).toBe(true);
    g = until(g, 'bob', 'main1');
    mana(g);
    expect(bolt(g, theirs)).toBe(false);
  });

  it('Nowhere to Run: for everyone, and ward of those creatures doesn’t trigger', () => {
    let g = game(['Nowhere to Run', warded]);
    const bear = field(g, 'Warded', 'bob');
    mana(g);
    let s = play(g, 'Red Card', targets(bear), pay(false));
    expect(zone(s, bear)).toBe('battlefield');
    field(g, 'Nowhere to Run');
    g = play(g, 'Red Card', targets(bear), pay(false));
    expect(zone(g, bear)).toBe('graveyard');
  });

  it('See Double and Display of Power can’t be copied (CR 707.10)', () => {
    let g = game(['See Double', 'Display of Power']);
    const cat = field(g, 'Cat');
    mana(g);
    const double = give(g, 'alice', 'See Double', 'hand');
    g = act(g, { type: 'cast', player: 'alice', object: double, autoTap: true, modes: [1], ...targets(cat) } as Action);
    const free = give(g, 'alice', 'Free Draw', 'hand');
    g = act(g, { type: 'cast', player: 'alice', object: free, autoTap: true } as Action);
    const before = hand(g);
    g = settle(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Display of Power', 'hand'), autoTap: true, ...targets(double, free) } as Action), calm);
    // One Cat from See Double (not two), two cards from Free Draw and its copy.
    expect([tokens(g, 'alice', 'Cat').length, hand(g) - before]).toEqual([1, 2]);
  });
});

describe('costs that can’t be paid (CR 119.4, 601.2h)', () => {
  const zap = makeCard({ name: 'Zap', type_line: 'Sorcery', mana_cost: '{0}', oracle_text: 'As an additional cost to cast this spell, pay 2 life.\nDraw a card.' } as never);
  const altar = makeCard({ name: 'Altar', type_line: 'Artifact', mana_cost: '{0}', oracle_text: 'Sacrifice a creature: You gain 1 life.\nSacrifice a land: You gain 1 life.\n{T}, Pay 1 life: Add {B}.' } as never);
  const castable = (g: GameState, name: string) => {
    const id = give(g, 'alice', name, 'hand');
    return legalActions(g, 'alice').some((a) => a.type === 'cast' && a.object === id);
  };
  it('Angel of Jubilation: no life, no creatures', () => {
    const g = game(['Angel of Jubilation', zap, altar]);
    const [a, cat] = [field(g, 'Altar'), field(g, 'Cat')];
    give(g, 'alice', 'Forest', 'battlefield');
    mana(g);
    expect([castable(g, 'Zap'), can(g, a)]).toEqual([true, 2]);
    field(g, 'Angel of Jubilation', 'bob');
    expect([castable(g, 'Zap'), can(g, a), legalActions(g, 'alice').some((x) => x.type === 'activate_mana' && x.object === a), size(g, cat)]).toEqual([false, 1, false, [1, 1]]);
  });
  it('Yasharn, Implacable Earth: nonland permanents; Karn’s Sylex: not for mana abilities', () => {
    let g = game(['Yasharn, Implacable Earth', "Karn's Sylex", zap, altar]);
    const a = field(g, 'Altar');
    field(g, 'Cat');
    give(g, 'alice', 'Forest', 'battlefield');
    mana(g);
    const sylex = field(g, "Karn's Sylex");
    expect([castable(g, 'Zap'), can(g, a), legalActions(g, 'alice').some((x) => x.type === 'activate_mana' && x.object === a)]).toEqual([false, 2, true]);
    g = uses(g, sylex, { x: 1 });
    expect([zone(g, sylex), g.zones.battlefield.length]).toEqual(['exile', 1]);
    field(g, 'Altar');
    field(g, 'Yasharn, Implacable Earth');
    expect(castable(g, 'Zap')).toBe(false);
  });
  it('Platinum Emperion: no life gained, lost or paid', () => {
    let g = game(['Platinum Emperion', zap]);
    field(g, 'Platinum Emperion');
    mana(g);
    expect(castable(g, 'Zap')).toBe(false);
    g = play(g, 'Costly');
    g = play(g, 'Pain', { targets: [[player('alice')]] });
    expect(life(g, 'alice')).toEqual([20]);
  });
});

describe('abilities given for good, and the static ones among them', () => {
  it('Earthbind: a flyer loses it for as long as the Aura is there', () => {
    const bird = makeCard({ name: 'Bird', type_line: 'Creature — Bird', mana_cost: '{1}', oracle_text: 'Flying', power: '3', toughness: '3' } as never);
    let g = game(['Earthbind', bird]);
    const [b, cat] = [field(g, 'Bird', 'bob'), field(g, 'Cat', 'bob')];
    mana(g);
    g = play(g, 'Earthbind', targets(b));
    const aura = g.zones.battlefield.at(-1)!;
    expect([has(g, b), g.objects[b]!.damage]).toEqual([[], 2]);
    g = play(g, 'Earthbind', targets(cat));
    expect([zone(g, cat), g.objects[cat]!.damage]).toEqual(['battlefield', 0]);
    const s = structuredClone(g);
    s.objects[aura]!.attachedTo = { id: cat, zcc: s.objects[cat]!.zcc };
    expect(has(s, b)).toEqual(['flying']);
  });
  it('Whipgrass Entangler: that creature can’t attack or block unless {1} is paid for each Cleric', () => {
    let g = game(['Whipgrass Entangler']);
    const [cleric, ogre] = [field(g, 'Whipgrass Entangler'), field(g, 'Ogre')];
    mana(g, 'alice', 2);
    g = uses(g, cleric, targets(ogre));
    Object.assign(g.players.alice!.pool, { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
    expect(allowed(attackers(g), [ogre, player('bob')])).toBe(false);
    give(g, 'alice', 'Forest', 'battlefield');
    expect(allowed(attackers(g), [ogre, player('bob')])).toBe(true);
  });
  it('Restless Spire: first strike only during your turn; Iron Man Armor counts your artifacts', () => {
    let g = game(['Restless Spire', 'Iron Man Armor']);
    const [spire, armor] = [field(g, 'Restless Spire'), field(g, 'Iron Man Armor')];
    mana(g);
    g = uses(g, spire);
    expect([size(g, spire), has(g, spire), kinds(g, spire)]).toEqual([[2, 1], ['first_strike'], ['Land', 'Creature', 'Elemental']]);
    field(g, 'Sword');
    g = uses(g, armor);
    expect([size(g, armor), has(g, armor)]).toEqual([[2, 2], ['equip', 'flying']]);
    expect(kinds(g, armor)).toEqual(expect.arrayContaining(['Artifact', 'Creature', 'Equipment', 'Construct', 'Hero']));
  });
  it('Tenth District Hero: a Detective first, then Mileva, the Stalwart', () => {
    let g = game(['Tenth District Hero']);
    const [hero, cat] = [field(g, 'Tenth District Hero'), field(g, 'Cat')];
    for (let i = 0; i < 4; i++) give(g, 'alice', 'Giant', 'graveyard');
    mana(g);
    const some: Kinds = { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) };
    g = uses(g, hero, {}, some, 'alice', 1);
    expect(size(g, hero)).toEqual([2, 3]);
    g = uses(g, hero, {}, some, 'alice', 0);
    expect([size(g, hero), kinds(g, hero), has(g, hero)]).toEqual([[4, 4], ['Creature', 'Human', 'Detective'], ['vigilance']]);
    g = uses(g, hero, {}, some, 'alice', 1);
    expect([size(g, hero), kinds(g, hero), chars(g, g.objects[hero]!).name, has(g, cat)]).toEqual([[5, 5], ['Legendary', 'Creature', 'Human', 'Detective'], 'Mileva, the Stalwart', ['indestructible']]);
  });
  it('The Irencrag: becomes Everflame, Heroes’ Legacy, an Equipment that no longer makes mana', () => {
    let g = game(['The Irencrag']);
    const crag = field(g, 'The Irencrag');
    mana(g);
    let s = play(g, 'Legend', {}, no);
    expect([chars(s, s.objects[crag]!).name, kinds(s, crag)]).toEqual(['The Irencrag', ['Legendary', 'Artifact']]);
    s = play(g, 'Legend', {}, yes);
    const legend = s.zones.battlefield.at(-1)!;
    expect([chars(s, s.objects[crag]!).name, kinds(s, crag), legalActions(s, 'alice').some((a) => a.type === 'activate_mana' && a.object === crag)]).toEqual(["Everflame, Heroes' Legacy", ['Legendary', 'Artifact', 'Equipment'], false]);
    s = uses(s, crag, targets(legend));
    expect(size(s, legend)).toEqual([5, 5]);
  });
  it('The Book of Exalted Deeds: that Angel’s controller can’t lose', () => {
    const angel = makeCard({ name: 'Seraph', type_line: 'Creature — Angel', mana_cost: '{1}', oracle_text: '', power: '1', toughness: '1' } as never);
    let g = game(['The Book of Exalted Deeds', angel]);
    const [book, a] = [field(g, 'The Book of Exalted Deeds'), field(g, 'Seraph')];
    mana(g);
    g = uses(g, book, targets(a));
    g.players.alice!.life = 1;
    g = play(g, 'Pain', { targets: [[player('alice')]] });
    expect([g.players.alice!.life, g.players.alice!.lost, g.over]).toEqual([-2, false, false]);
    g = play(g, 'Red Card', targets(a));
    expect(g.over).toBeTruthy();
  });
});

describe('one after another, down the list', () => {
  it('Grist, the Hunger Tide: a 1/1 Insect creature everywhere but on the battlefield (CR 604.3)', () => {
    let g = game(['Grist, the Hunger Tide', 'Raise Dead'].filter((n) => CARD[n]));
    const [dead, inHand] = [give(g, 'alice', 'Grist, the Hunger Tide', 'graveyard'), give(g, 'alice', 'Grist, the Hunger Tide', 'hand')];
    expect([kinds(g, dead), size(g, dead), kinds(g, inHand)]).toEqual([['Legendary', 'Planeswalker', 'Creature', 'Grist', 'Insect'], [1, 1], ['Legendary', 'Planeswalker', 'Creature', 'Grist', 'Insect']]);
    const grist = field(g, 'Grist, the Hunger Tide');
    g.objects[grist]!.counters = { loyalty: 3 };
    expect(kinds(g, grist)).toEqual(['Legendary', 'Planeswalker', 'Grist']);
    // +1: an Insect card milled repeats it.
    onTop(g, 'alice', 'Grist, the Hunger Tide', 'Cat', 'Giant');
    g = uses(g, grist, {}, {}, 'alice', 0);
    expect([loyal(g, grist), tokens(g, 'alice', 'Insect').length, g.zones.graveyard.alice!.length]).toEqual([5, 2, 3]);
  });

  it('The Chain Veil: one more loyalty ability of each planeswalker; Urza, Planeswalker: twice each turn (CR 606.3)', () => {
    let g = game(['The Chain Veil', 'Teyo, Geometric Tactician', 'Urza, Lord Protector']);
    const [veil, teyo] = [field(g, 'The Chain Veil'), field(g, 'Teyo, Geometric Tactician')];
    g.objects[teyo]!.counters = { loyalty: 3 };
    mana(g);
    const bob = { targets: [[player('bob')]] };
    g = uses(g, teyo, bob);
    expect(can(g, teyo)).toBe(0);
    g = uses(g, veil);
    g = uses(g, teyo, bob);
    expect([can(g, teyo), loyal(g, teyo)]).toEqual([0, 5]);
    // It was used: no life lost.
    g = until(g, 'bob', 'main1');
    expect(life(g, 'alice')).toEqual([20]);
    const s = until(g, 'alice', 'end');
    expect(life(s, 'alice')).toEqual([18]);
  });

  it('Luxior, Giada’s Gift: "Equip planeswalker" makes one a creature that keeps its loyalty abilities (CR 702.6e)', () => {
    let g = game(["Luxior, Giada's Gift", 'Teyo, Geometric Tactician']);
    const [sword, teyo] = [field(g, "Luxior, Giada's Gift"), field(g, 'Teyo, Geometric Tactician')];
    g.objects[teyo]!.counters = { loyalty: 3 };
    mana(g);
    expect(legalActions(g, 'alice').filter((a) => a.type === 'activate' && a.object === sword)).toHaveLength(1);
    g = uses(g, sword, targets(teyo));
    expect([kinds(g, teyo), size(g, teyo), can(g, teyo) > 0]).toEqual([['Legendary', 'Creature', 'Teyo'], [3, 3], true]);
    // No longer a planeswalker: damage is marked on it, and no loyalty goes (CR 120.3c).
    g = play(g, 'Red Card', targets(teyo));
    expect([loyal(g, teyo), g.objects[teyo]!.damage]).toEqual([3, 2]);
  });

  it('The Aetherspark: can’t be attacked while attached; damage in your turn is loyalty', () => {
    let g = game(['The Aetherspark']);
    const [spark, ogre] = [field(g, 'The Aetherspark'), field(g, 'Ogre')];
    const cat = field(g, 'Cat', 'bob');
    g.objects[spark]!.counters = { loyalty: 4 };
    g = uses(g, spark, targets(ogre));
    expect([size(g, ogre), loyal(g, spark), g.objects[spark]!.attachedTo?.id]).toEqual([[4, 4], 5, ogre]);
    g = fight(g, [[ogre, player('bob')]]);
    expect(loyal(g, spark)).toBe(9);
    let s = settle(g, calm, (x) => x.active === 'bob' && x.pending?.kind === 'declare_attackers');
    expect(allowed(s, [cat, walker(spark)])).toBe(false);
    s = structuredClone(s);
    delete s.objects[spark]!.attachedTo;
    expect(allowed(s, [cat, walker(spark)])).toBe(true);
  });

  it('Combat Calligrapher and Breena: a player attacks one of your opponents', () => {
    let g = four('Combat Calligrapher', 'Breena, the Demagogue');
    const [_c, breena, ogre] = [field(g, 'Combat Calligrapher'), field(g, 'Breena, the Demagogue'), field(g, 'Ogre', 'bob')];
    g.players.carol!.life = 30;
    g = until(g, 'bob', 'main1');
    const cards = hand(g, 'bob');
    g = settle(g, {}, (x) => x.pending?.kind === 'declare_attackers');
    g = act(g, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [{ attacker: ogre, target: player('carol') }] } } as Action);
    g = settle(g, { ...calm, ...named('Breena, the Demagogue') }, (x) => x.step === 'main2');
    // 3 from the Ogre and 2 from the Inkling that came in attacking carol.
    expect([life(g, 'carol'), tokens(g, 'bob', 'Inkling').length, hand(g, 'bob') - cards, size(g, breena)]).toEqual([[25], 1, 1, [3, 5]]);
    const inkling = tokens(g, 'bob', 'Inkling')[0]!;
    const s = settle(g, calm, (x) => x.active === 'bob' && x.turn > g.turn && x.pending?.kind === 'declare_attackers');
    expect([allowed(s, [inkling, player('alice')]), allowed(s, [inkling, player('dave')]), allowed(s, [ogre, player('alice')])]).toEqual([false, true, true]);
  });

  it('Orzhov Advokist and The Second Doctor: whoever takes it can’t attack you', () => {
    let g = four('Orzhov Advokist', 'The Second Doctor');
    const [_o, bobs, carols] = [field(g, 'Orzhov Advokist'), field(g, 'Ogre', 'bob'), field(g, 'Ogre', 'carol')];
    g = settle(g, { ...calm, may: (p) => ({ kind: 'may', yes: p.player === 'bob' }), ...named('Ogre') }, (x) => x.turn > g.turn + 3 && x.active === 'bob' && x.pending?.kind === 'declare_attackers');
    expect([size(g, bobs), allowed(g, [bobs, player('alice')]), allowed(g, [bobs, player('carol')])]).toEqual([[5, 5], false, true]);
    g = settle(act(g, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [] } } as Action), calm, (x) => x.active === 'carol' && x.pending?.kind === 'declare_attackers');
    expect(allowed(g, [carols, player('alice')])).toBe(true);

    let s = four('The Second Doctor');
    const [_d, ogre, other] = [field(s, 'The Second Doctor'), field(s, 'Ogre', 'bob'), field(s, 'Ogre', 'carol')];
    s = settle(s, { ...calm, may: (p) => ({ kind: 'may', yes: p.player === 'bob' }) }, (x) => x.active === 'bob' && x.pending?.kind === 'declare_attackers');
    expect([allowed(s, [ogre, player('alice')]), allowed(s, [ogre, player('dave')])]).toEqual([false, true]);
    s = settle(act(s, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [] } } as Action), calm, (x) => x.active === 'carol' && x.pending?.kind === 'declare_attackers');
    expect(allowed(s, [other, player('alice')])).toBe(true);
  });

  it('Gluntch, the Bestower: three different players, as far as there are any', () => {
    let g = game(['Gluntch, the Bestower']);
    const gluntch = field(g, 'Gluntch, the Bestower');
    g = until(g, 'alice', 'end', { ...named('Gluntch, the Bestower'), choose_option: { kind: 'choose_option', choice: 'alice' } as never });
    expect([size(g, gluntch), tokens(g, 'alice', 'Treasure').length + tokens(g, 'bob', 'Treasure').length]).toEqual([[2, 7], 0]);
  });

  it('Norn’s Decree: the poison goes to whoever’s creatures they were', () => {
    let g = game(["Norn's Decree"]);
    field(g, "Norn's Decree");
    const [ogre, cat] = [field(g, 'Ogre', 'bob'), field(g, 'Cat', 'bob')];
    g = until(g, 'bob', 'main1');
    g = fight(g, [[ogre, player('alice')], [cat, player('alice')]]);
    expect([g.players.alice!.poison, g.players.bob!.poison]).toEqual([0, 1]);
  });

  it('Struggle for Project Purity: rad counters for the attacker, twice as many as attacked', () => {
    let g = game(['Struggle for Project Purity']);
    const cats = [field(g, 'Cat', 'bob'), field(g, 'Cat', 'bob')];
    mana(g);
    g = play(g, 'Struggle for Project Purity', {}, { as_enters: { kind: 'as_enters', choice: 'Enclave' } as never });
    g = until(g, 'bob', 'main1');
    g = fight(g, cats.map((c): [string, object] => [c, player('alice')]));
    expect([g.players.alice!.counters?.rad ?? 0, g.players.bob!.counters?.rad ?? 0]).toEqual([0, 4]);
  });
});

describe('one after another, further down', () => {
  it('Weathered Sentinels: attacks whoever attacked you in their last turn', () => {
    let g = four('Weathered Sentinels');
    const [wall, ogre] = [field(g, 'Weathered Sentinels'), field(g, 'Ogre', 'carol')];
    g = until(g, 'carol', 'main1');
    g = fight(g, [[ogre, player('alice')]]);
    g = settle(g, calm, (x) => x.active === 'alice' && x.pending?.kind === 'declare_attackers');
    expect([allowed(g, [wall, player('carol')]), allowed(g, [wall, player('bob')])]).toEqual([true, false]);
  });

  it('O-Kagachi and Avenge: attacked you during their last turn', () => {
    let g = four('O-Kagachi, Vengeful Kami', 'Avenge');
    const [dragon, ogre, shrine] = [field(g, 'O-Kagachi, Vengeful Kami'), field(g, 'Ogre', 'bob'), field(g, 'Shrine', 'bob')];
    const cost = (s: GameState) => {
      mana(s, 'alice', 0);
      Object.assign(s.players.alice!.pool, { W: 4 });
      const id = give(s, 'alice', 'Avenge', 'hand');
      return legalActions(s, 'alice').some((a) => a.type === 'cast' && a.object === id);
    };
    expect(cost(structuredClone(g))).toBe(false);
    const calmly = fight(g, [[dragon, player('bob')]]);
    expect(zone(calmly, shrine)).toBe('battlefield');
    g = until(g, 'bob', 'main1');
    g = fight(g, [[ogre, player('alice')]]);
    g = until(g, 'alice', 'main1');
    expect(cost(structuredClone(g))).toBe(true);
    g = fight(g, [[dragon, player('bob')]], [], to({ kind: 'object', object: shrine }));
    expect(zone(g, shrine)).toBe('exile');
  });

  it('Angel of Destiny: whoever it attacked this turn loses, at 15 more than you started with', () => {
    let g = four('Angel of Destiny');
    const angel = field(g, 'Angel of Destiny');
    g.players.alice!.life = 30;
    g = fight(g, [[angel, player('carol')]]);
    // Two hits of 2: both gained them.
    expect(life(g, 'alice', 'carol')).toEqual([34, 20]);
    const s = until(structuredClone(g), 'bob', 'upkeep');
    expect(s.players.carol!.lost).toBe(false);
    g.players.alice!.life = 35;
    g = settle(g, calm, (x) => x.active === 'bob');
    expect(['bob', 'carol', 'dave'].map((p) => g.players[p]!.lost)).toEqual([false, true, false]);
  });

  it('Oubliette and The Moment: out of phase for as long as they stay (CR 702.26)', () => {
    let g = game(['Oubliette', 'The Moment', makeCard({ name: 'Naturalize', type_line: 'Instant', mana_cost: '{0}', oracle_text: 'Destroy target artifact or enchantment.' } as never)]);
    const [ogre, cat] = [field(g, 'Ogre', 'bob'), field(g, 'Cat')];
    const sword = wear(g, 'Sword', ogre, 'bob');
    const moment = field(g, 'The Moment');
    mana(g);
    g = play(g, 'Oubliette', {}, to({ kind: 'object', object: ogre }));
    const prison = g.zones.battlefield.at(-1)!;
    const there = (s: GameState, id: string) => !s.objects[id]!.phasedOut;
    expect([there(g, ogre), there(g, sword)]).toEqual([false, false]);
    g = uses(g, moment, targets(cat));
    expect(there(g, cat)).toBe(false);
    // Neither comes back as its controller untaps.
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1');
    expect([there(g, ogre), there(g, cat)]).toEqual([false, false]);
    mana(g);
    const s = structuredClone(g);
    const back = play(s, 'Naturalize', targets(prison));
    expect([there(back, ogre), back.objects[ogre]!.tapped, there(back, sword), there(back, cat)]).toEqual([true, true, true, false]);
    g = play(g, 'Naturalize', targets(moment));
    expect([there(g, cat), g.objects[cat]!.tapped, there(g, ogre)]).toEqual([true, false, false]);
  });

  it('Tishana’s Tidebinder: the permanent whose ability it counters loses its abilities while the Tidebinder stays', () => {
    let g = game(["Tishana's Tidebinder", 'The Chain Veil']);
    const veil = field(g, 'The Chain Veil', 'bob');
    g = until(g, 'bob', 'main1');
    mana(g, 'bob');
    g = act(g, legalActions(g, 'bob').find((a) => a.type === 'activate' && a.object === veil)!);
    const id = (g.stack.at(-1) as { id: string }).id;
    g = act(g, { type: 'pass', player: 'bob' });
    mana(g);
    const fish = give(g, 'alice', "Tishana's Tidebinder", 'hand');
    g = settle(act(g, { type: 'cast', player: 'alice', object: fish, autoTap: true } as Action), to({ kind: 'ability', entry: id }), (x) => !x.stack.length && x.priority === 'bob');
    expect([g.stack.length, can(g, veil, 'bob')]).toEqual([0, 0]);
    g.objects[veil]!.tapped = false;
    mana(g, 'bob');
    expect(can(g, veil, 'bob')).toBe(0);
    g = play(g, 'Pain', targets(fish), {}, 'bob');
    expect(can(g, veil, 'bob')).toBe(1);
  });

  it('Collective Brutality and Collective Effort: a cost for each mode past the first (CR 702.120a)', () => {
    let g = game(['Collective Brutality', 'Collective Effort']);
    const cat = field(g, 'Cat', 'bob');
    mana(g);
    g.zones.hand.alice = [];
    const spell = give(g, 'alice', 'Collective Brutality', 'hand');
    const cast = (modes: number[], t: object[][]) => ({ type: 'cast', player: 'alice', object: spell, autoTap: true, modes, targets: t }) as Action;
    const two = cast([1, 2], [[{ kind: 'object', object: cat }], [player('bob')]]);
    expect(apply(g, two).ok).toBe(false);
    give(g, 'alice', 'Forest', 'hand');
    g = settle(act(g, { ...two, costs: { discard: [g.zones.hand.alice!.at(-1)!] } } as Action), {});
    expect([zone(g, cat), life(g, 'alice', 'bob'), hand(g)]).toEqual(['graveyard', [22, 18], 0]);
    const [ogre, giant] = [field(g, 'Ogre'), field(g, 'Giant', 'bob')];
    const effort = give(g, 'alice', 'Collective Effort', 'hand');
    g = settle(act(g, { type: 'cast', player: 'alice', object: effort, autoTap: true, modes: [0, 2], targets: [[{ kind: 'object', object: giant }], [player('alice')]], costs: { crew: [ogre] } } as Action), {});
    expect([zone(g, giant), size(g, ogre), g.objects[ogre]!.tapped]).toEqual(['graveyard', [4, 4], true]);
  });

  it('Gix, Yawgmoth Praetor: lands and spells from what was exiled, for the cards discarded', () => {
    let g = game(['Gix, Yawgmoth Praetor']);
    const gix = field(g, 'Gix, Yawgmoth Praetor');
    const [ogre, forest] = onTop(g, 'bob', 'Ogre', 'Mountain');
    g.zones.hand.alice = [];
    for (let i = 0; i < 2; i++) give(g, 'alice', 'Forest', 'hand');
    mana(g);
    const found = legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === gix)!;
    expect(found).toMatchObject({ xMax: 2 });
    const all: Kinds = { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[]; max?: number }).candidates.slice(0, 2) }), ...yes };
    g = settle(act(g, { ...found, x: 2, targets: [[player('bob')]], costs: { discard: [...g.zones.hand.alice!] } } as Action), all);
    expect([hand(g), zone(g, ogre!), of(g, ogre!), zone(g, forest!), of(g, forest!)]).toEqual([0, 'battlefield', 'alice', 'battlefield', 'alice']);
  });

  it('Kitesail Larcenist: Treasures, and nothing else, while it stays', () => {
    let g = game(['Kitesail Larcenist']);
    const [mine, ogre] = [field(g, 'Sword'), field(g, 'Ogre', 'bob')];
    mana(g);
    g = play(g, 'Kitesail Larcenist', {}, { trigger_targets: { kind: 'trigger_targets', targets: [[{ kind: 'object', object: mine }, { kind: 'object', object: ogre }]] } as never });
    const pirate = g.zones.battlefield.at(-1)!;
    expect([kinds(g, ogre), kinds(g, mine), legalActions(g, 'alice').some((a) => a.type === 'activate_mana' && a.object === mine)]).toEqual([['Artifact', 'Treasure'], ['Artifact', 'Treasure'], true]);
    g = play(g, 'Pain', targets(pirate));
    expect([kinds(g, ogre), size(g, ogre)]).toEqual([['Creature', 'Ogre'], [3, 3]]);
  });
});

describe('one after another, the rest', () => {
  it('Breeches and Malcolm: a card and a Treasure for each opponent dealt damage at once', () => {
    let g = four('Breeches, Brazen Plunderer', 'Malcolm, Keen-Eyed Navigator');
    const [breeches, malcolm] = [field(g, 'Breeches, Brazen Plunderer'), field(g, 'Malcolm, Keen-Eyed Navigator')];
    const [bobs] = onTop(g, 'bob', 'Ogre');
    const [carols] = onTop(g, 'carol', 'Cat');
    g = fight(g, [[breeches, player('bob')], [malcolm, player('carol')]]);
    expect([tokens(g, 'alice', 'Treasure').length, zone(g, bobs!), zone(g, carols!)]).toEqual([2, 'exile', 'exile']);
    mana(g, 'alice', 0);
    Object.assign(g.players.alice!.pool, { C: 4 });
    expect([bobs, carols].map((id) => legalActions(g, 'alice').some((a) => a.type === 'cast' && a.object === id))).toEqual([true, true]);
  });

  it('Molten Psyche: as many as each drew this turn', () => {
    let g = game(['Molten Psyche']);
    for (let i = 0; i < 3; i++) field(g, 'Sword');
    g.zones.hand.bob = g.zones.hand.bob!.slice(0, 4);
    mana(g);
    g = play(g, 'Molten Psyche');
    expect(life(g, 'alice', 'bob')).toEqual([20, 16]);
  });

  it('Kefka, Dancing Mad: a card at random from each graveyard, cast for nothing, and its owner pays', () => {
    let g = four('Kefka, Dancing Mad');
    field(g, 'Kefka, Dancing Mad');
    const [a, b] = [give(g, 'bob', 'Ogre', 'graveyard'), give(g, 'carol', 'Giant', 'graveyard')];
    give(g, 'alice', 'Cat', 'graveyard');
    g = until(g, 'alice', 'end', { ...yes, choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[]; max: number }).candidates.slice(0, (p as { max: number }).max) }) });
    expect([of(g, a), of(g, b), life(g, 'alice', 'bob', 'carol', 'dave')]).toEqual(['alice', 'alice', [20, 17, 15, 20]]);
  });

  it('Keen Duelist: each loses the mana value of the other’s card', () => {
    let g = game(['Keen Duelist']);
    field(g, 'Keen Duelist');
    g = until(g, 'bob', 'main1');
    const [mine] = onTop(g, 'alice', 'Giant');
    const [theirs] = onTop(g, 'bob', 'Cat');
    g = until(g, 'alice', 'main1');
    expect([life(g, 'alice', 'bob'), zone(g, mine!), zone(g, theirs!)]).toEqual([[19, 15], 'hand', 'hand']);
  });

  it('Necromantic Selection, Come Back Wrong and Deadly Brew: only what went to a graveyard this way', () => {
    let g = game(['Necromantic Selection', 'Come Back Wrong', 'Deadly Brew']);
    const old = give(g, 'bob', 'Giant', 'graveyard');
    const ogre = field(g, 'Ogre', 'bob');
    mana(g);
    g = play(g, 'Come Back Wrong', targets(ogre));
    expect([of(g, ogre), zone(g, ogre)]).toEqual(['alice', 'battlefield']);
    g = play(g, 'Necromantic Selection', {}, named('Ogre'));
    expect([zone(g, old), of(g, ogre), kinds(g, ogre), chars(g, g.objects[ogre]!).colors]).toEqual(['graveyard', 'alice', ['Creature', 'Ogre', 'Zombie'], ['B', 'R']]);
    expect(g.zones.exile.some((id) => g.cards[g.objects[id]!.card]!.name === 'Necromantic Selection')).toBe(true);
    const [shrine, giant] = [give(g, 'alice', 'Shrine', 'graveyard'), field(g, 'Giant', 'bob')];
    // The Ogre sacrificed isn't "another".
    g = play(g, 'Deadly Brew', {}, { choose_objects: (p, s) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.filter((x) => s.cards[s.objects[x]!.card]!.name !== 'Cat').slice(0, 1) }) });
    expect([zone(g, ogre), zone(g, giant), zone(g, shrine)]).toEqual(['graveyard', 'graveyard', 'hand']);
  });

  it('Conspicuous Snoop, Skill Borrower and Patchwork Crawler have the abilities of cards that aren’t in play', () => {
    const pinger = makeCard({ name: 'Pinger', type_line: 'Creature — Goblin', mana_cost: '{1}', oracle_text: '{T}: Pinger deals 1 damage to any target.', power: '1', toughness: '1' } as never);
    let g = game(['Conspicuous Snoop', 'Skill Borrower', 'Patchwork Crawler', pinger]);
    const [snoop, borrower, crawler] = [field(g, 'Conspicuous Snoop'), field(g, 'Skill Borrower'), field(g, 'Patchwork Crawler')];
    onTop(g, 'alice', 'Cat');
    expect([can(g, snoop), can(g, borrower)]).toEqual([0, 0]);
    onTop(g, 'alice', 'Pinger');
    expect([can(g, snoop), can(g, borrower)]).toEqual([1, 1]);
    g = uses(g, snoop, { targets: [[player('bob')]] });
    expect([life(g, 'bob'), g.objects[snoop]!.tapped]).toEqual([[19], true]);
    const dead = give(g, 'alice', 'Pinger', 'graveyard');
    mana(g);
    expect(can(g, crawler)).toBe(1);
    g = uses(g, crawler, targets(dead));
    expect([can(g, crawler), size(g, crawler)]).toEqual([1, [2, 3]]);
  });

  it('The Masamune: a death counts twice for that creature’s abilities, and for an emblem’s', () => {
    const mourner = makeCard({ name: 'Mourner', type_line: 'Creature — Human', mana_cost: '{1}', oracle_text: 'Whenever another creature dies, you gain 1 life.', power: '1', toughness: '1' } as never);
    let g = game(['The Masamune', mourner]);
    const [m, other] = [field(g, 'Mourner'), field(g, 'Mourner')];
    const kill = (s: GameState) => {
      mana(s);
      return life(play(s, 'Red Card', targets(field(s, 'Cat', 'bob'))), 'alice')[0]!;
    };
    expect(kill(structuredClone(g))).toBe(22);
    wear(g, 'The Masamune', m);
    expect(kill(structuredClone(g))).toBe(23);
    expect(zone(g, other)).toBe('battlefield');
  });

  it('Taigam, Master Opportunist: a copy now, the spell itself in four turns', () => {
    let g = game(['Taigam, Master Opportunist']);
    field(g, 'Taigam, Master Opportunist');
    mana(g);
    g = play(g, 'Free Draw');
    const before = hand(g);
    const costly = give(g, 'alice', 'Costly', 'hand');
    g = settle(act(g, { type: 'cast', player: 'alice', object: costly, autoTap: true } as Action), {});
    expect([life(g, 'alice'), hand(g), zone(g, costly), g.objects[costly]!.counters.time]).toEqual([[25], before, 'exile', 4]);
    for (let i = 0; i < 4; i++) g = until(until(g, 'bob', 'main1'), 'alice', 'main1', yes);
    expect(life(g, 'alice')).toEqual([30]);
  });

  it('Mana Sculpt: the mana comes at your next main phase', () => {
    const wizard = makeCard({ name: 'Mage', type_line: 'Creature — Wizard', mana_cost: '{U}', oracle_text: '', power: '1', toughness: '1' } as never);
    let g = game(['Mana Sculpt', wizard]);
    field(g, 'Mage');
    g = until(g, 'bob', 'main1');
    Object.assign(g.players.bob!.pool, { R: 5 });
    const giant = give(g, 'bob', 'Giant', 'hand');
    g = act(act(g, { type: 'cast', player: 'bob', object: giant, autoTap: true } as Action), { type: 'pass', player: 'bob' });
    mana(g);
    g = settle(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Mana Sculpt', 'hand'), autoTap: true, ...targets(giant) } as Action), {}, (x) => !x.stack.length);
    g = until(g, 'alice', 'main1');
    expect([zone(g, giant), g.players.alice!.pool.C]).toEqual(['graveyard', 5]);
  });

  it('Kozilek, the Broken Reality and Scroll of Fate: manifested from the hand (CR 701.40)', () => {
    let g = game(['Kozilek, the Broken Reality', 'Scroll of Fate']);
    g.zones.hand.bob = g.zones.hand.bob!.slice(0, 1);
    mana(g);
    const before = hand(g);
    const two: Kinds = { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[]; max: number }).candidates.slice(0, (p as { max: number }).max) }) };
    g = play(g, 'Kozilek, the Broken Reality', {}, { ...two, trigger_targets: { kind: 'trigger_targets', targets: [[player('alice'), player('bob')]] } as never });
    const down = (p: string) => g.zones.battlefield.filter((id) => g.objects[id]!.faceDown && of(g, id) === p);
    // Two of alice's and bob's only one: three cards drawn. (Hers are colorless, so 5/4.)
    expect([down('alice').length, down('bob').length, hand(g) - before, size(g, down('alice')[0]!), size(g, down('bob')[0]!)]).toEqual([2, 1, 1, [5, 4], [2, 2]]);
    const scroll = field(g, 'Scroll of Fate');
    g = uses(g, scroll, {}, two);
    expect(down('alice')).toHaveLength(3);
  });

  it('Rhoda, Geist Avenger and Verity Circle: tapped, but not by attacking', () => {
    let g = game(['Rhoda, Geist Avenger', 'Verity Circle']);
    const [rhoda, circle, ogre, cat] = [field(g, 'Rhoda, Geist Avenger'), field(g, 'Verity Circle'), field(g, 'Ogre', 'bob'), field(g, 'Cat', 'bob')];
    mana(g);
    const before = hand(g);
    g = uses(g, circle, targets(cat), yes);
    expect([size(g, rhoda), hand(g) - before]).toEqual([[4, 4], 1]);
    g = until(g, 'bob', 'main1', yes);
    g = fight(g, [[ogre, player('alice')]], [], yes);
    expect(size(g, rhoda)).toEqual([4, 4]);
  });

  it('Deep Gnome Terramancer: a land put there, not one played', () => {
    const grow = makeCard({ name: 'Grow', type_line: 'Sorcery', mana_cost: '{0}', oracle_text: 'Search your library for a basic land card, put it onto the battlefield, then shuffle.' } as never);
    const plains = makeCard({ name: 'Plains', type_line: 'Basic Land — Plains', oracle_text: '({T}: Add {W}.)' } as never);
    let g = game(['Deep Gnome Terramancer', grow, plains]);
    field(g, 'Deep Gnome Terramancer');
    g = until(g, 'bob', 'main1');
    const find: Kinds = { ...yes, search: (p) => ({ kind: 'search', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) as never };
    const mine = (s: GameState) => s.zones.battlefield.filter((id) => of(s, id) === 'alice' && chars(s, s.objects[id]!).types.includes('Land')).length;
    g = settle(act(g, { type: 'play_land', player: 'bob', object: give(g, 'bob', 'Forest', 'hand') } as Action), find);
    expect(mine(g)).toBe(0);
    g = play(g, 'Grow', {}, find, 'bob');
    expect(mine(g)).toBe(1);
    g = play(g, 'Grow', {}, find, 'bob');
    expect(mine(g)).toBe(1);
  });

  it('Dance of the Manse and Calamity of the Titans', () => {
    const golem = makeCard({ name: 'Golem', type_line: 'Artifact Creature — Golem', mana_cost: '{4}', cmc: 4, oracle_text: '', power: '4', toughness: '4' } as never);
    let g = game(['Dance of the Manse', 'Calamity of the Titans', golem]);
    const [sword, shrine] = [give(g, 'alice', 'Sword', 'graveyard'), give(g, 'alice', 'Shrine', 'graveyard')];
    mana(g);
    g = play(g, 'Dance of the Manse', { x: 6, ...targets(sword, shrine) });
    expect([size(g, shrine), kinds(g, shrine), kinds(g, sword)]).toEqual([[4, 4], ['Enchantment', 'Creature'], ['Artifact', 'Creature', 'Equipment']]);
    const [ogre, giant] = [field(g, 'Ogre', 'bob'), field(g, 'Giant', 'bob')];
    const shown = give(g, 'alice', 'Golem', 'hand');
    mana(g);
    g = play(g, 'Calamity of the Titans', { costs: { reveal: [shown] } });
    // The Golem's mana value is 4: the Ogre's 3 goes, the Giant's 5 stays.
    expect([zone(g, ogre), zone(g, giant), zone(g, shown), zone(g, shrine)]).toEqual(['exile', 'battlefield', 'hand', 'exile']);
  });

  it('Tunnel Ignus and Fevered Visions', () => {
    let g = game(['Tunnel Ignus', 'Fevered Visions']);
    field(g, 'Tunnel Ignus');
    g = until(g, 'bob', 'main1');
    g = settle(act(g, { type: 'play_land', player: 'bob', object: give(g, 'bob', 'Forest', 'hand') } as Action), {});
    expect(life(g, 'bob')).toEqual([20]);
    g.players.bob!.extraLands = { turn: g.turn, n: 1 };
    g = settle(act(g, { type: 'play_land', player: 'bob', object: give(g, 'bob', 'Forest', 'hand') } as Action), {});
    expect(life(g, 'bob')).toEqual([17]);
    field(g, 'Fevered Visions');
    g.zones.hand.bob = g.zones.hand.bob!.slice(0, 2);
    const s = until(structuredClone(g), 'alice', 'upkeep');
    expect([s.zones.hand.bob!.length, life(s, 'bob')]).toEqual([3, [17]]);
    give(g, 'bob', 'Cat', 'hand');
    g = until(g, 'alice', 'upkeep');
    expect([g.zones.hand.bob!.length, life(g, 'bob')]).toEqual([4, [15]]);
  });

  it('Nine-Lives Familiar and Nils, Discipline Enforcer', () => {
    let g = game(['Nine-Lives Familiar', 'Nils, Discipline Enforcer']);
    mana(g);
    g = play(g, 'Nine-Lives Familiar');
    const cat = g.zones.battlefield.at(-1)!;
    expect(g.objects[cat]!.counters.revival).toBe(8);
    g = play(g, 'Red Card', targets(cat));
    expect(zone(g, cat)).toBe('graveyard');
    g = until(g, 'alice', 'end');
    expect([zone(g, cat), g.objects[cat]!.counters.revival]).toEqual(['battlefield', 7]);
    const ogre = field(g, 'Ogre', 'bob');
    field(g, 'Nils, Discipline Enforcer');
    g.objects[ogre]!.counters = { '+1/+1': 2 };
    g = settle(g, calm, (x) => x.active === 'bob' && x.pending?.kind === 'declare_attackers');
    expect(allowed(g, [ogre, player('alice')])).toBe(false);
    give(g, 'bob', 'Forest', 'battlefield');
    expect(allowed(g, [ogre, player('alice')])).toBe(false);
    give(g, 'bob', 'Forest', 'battlefield');
    expect(allowed(g, [ogre, player('alice')])).toBe(true);
  });

  it('Eclipsed Realms, Ultron and Cloudstone Curio', () => {
    const goblin = makeCard({ name: 'Gob', type_line: 'Creature — Goblin', mana_cost: '{R}', oracle_text: '', power: '1', toughness: '1' } as never);
    let g = game(['Eclipsed Realms', 'Ultron, Artificial Malevolence', 'Cloudstone Curio', goblin]);
    const land = give(g, 'alice', 'Eclipsed Realms', 'hand');
    g = act(g, { type: 'play_land', player: 'alice', object: land } as Action);
    expect((g.pending as { options?: string[] }).options).toEqual(['Elemental', 'Elf', 'Faerie', 'Giant', 'Goblin', 'Kithkin', 'Merfolk', 'Treefolk']);
    g = settle(g, { as_enters: { kind: 'as_enters', choice: 'Goblin' } as never });
    const castable = (name: string) => {
      const id = give(g, 'alice', name, 'hand');
      return legalActions(g, 'alice').some((a) => a.type === 'cast' && a.object === id);
    };
    expect([castable('Gob'), castable('Cat')]).toEqual([true, false]);
    field(g, 'Ultron, Artificial Malevolence');
    mana(g);
    g = play(g, 'Sword', {}, pay(true));
    const copy = tokens(g, 'alice', 'Sword')[0]!;
    expect([kinds(g, copy), size(g, copy)]).toEqual([['Artifact', 'Creature', 'Equipment', 'Robot', 'Villain'], [2, 2]]);
    field(g, 'Cloudstone Curio');
    const shrine = field(g, 'Shrine');
    const cat = field(g, 'Cat');
    const back: { seen: string[] } = { seen: [] };
    g = play(g, 'Gob', {}, { choose_objects: (p, s) => {
      back.seen = (p as { candidates: string[] }).candidates.map((x) => s.cards[s.objects[x]!.card]!.name);
      return { kind: 'choose_objects', objects: [cat] };
    } });
    expect([zone(g, cat), back.seen.includes('Shrine'), back.seen.includes('Cat'), zone(g, shrine)]).toEqual(['hand', false, true, 'battlefield']);
  });
});

describe('one after another, the last of them', () => {
  it('The Eternal Wanderer: one attacker at most, and the exiled come back in their owner’s end step', () => {
    let g = four('The Eternal Wanderer');
    const w = field(g, 'The Eternal Wanderer');
    g.objects[w]!.counters = { loyalty: 5 };
    const [ogre, cat, other] = [field(g, 'Ogre', 'bob'), field(g, 'Cat', 'bob'), field(g, 'Giant', 'carol')];
    g = uses(g, w, targets(other));
    expect(zone(g, other)).toBe('exile');
    g = settle(g, calm, (x) => x.active === 'bob' && x.pending?.kind === 'declare_attackers');
    expect([allowed(g, [ogre, walker(w)], [cat, walker(w)]), allowed(g, [ogre, walker(w)], [cat, player('alice')])]).toEqual([false, true]);
    g = until(act(g, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [] } } as Action), 'carol', 'main2');
    expect(zone(g, other)).toBe('exile');
    expect(zone(until(g, 'dave', 'upkeep'), other)).toBe('battlefield');
  });

  it('Strixhaven Stadium: at ten points that player loses; Descendants’ Fury: for one that dealt the damage', () => {
    let g = four('Strixhaven Stadium', "Descendants' Fury");
    const stadium = field(g, 'Strixhaven Stadium');
    g.objects[stadium]!.counters = { point: 8 };
    const [ogre, cat] = [field(g, 'Ogre'), field(g, 'Cat')];
    let s = fight(structuredClone(g), [[ogre, player('bob')], [cat, player('carol')]]);
    expect([s.objects[stadium]!.counters.point ?? 0, s.players.bob!.lost || s.players.carol!.lost, s.players.dave!.lost]).toEqual([0, true, false]);
    field(g, "Descendants' Fury");
    const bystander = field(g, 'Giant');
    const [forest, , found] = onTop(g, 'alice', 'Shrine', 'Legend', 'Ogre');
    s = fight(g, [[ogre, player('dave')]], [], { ...yes, choose_objects: (p) => (expect((p as { candidates: string[] }).candidates).toEqual([ogre]), { kind: 'choose_objects', objects: [ogre] }) });
    expect([zone(s, ogre), zone(s, found!), zone(s, bystander), zone(s, forest!)]).toEqual(['graveyard', 'battlefield', 'battlefield', 'library']);
  });

  it('Nahiri’s Lithoforming: X lands go, X cards come, X more lands may be played, tapped', () => {
    let g = game(["Nahiri's Lithoforming"]);
    const lands = [1, 2, 3].map(() => give(g, 'alice', 'Forest', 'battlefield'));
    mana(g);
    const before = hand(g);
    g = play(g, "Nahiri's Lithoforming", { x: 2 }, { sacrifice: { kind: 'sacrifice', objects: lands.slice(0, 2) } as never });
    expect([lands.filter((id) => zone(g, id) === 'graveyard').length, hand(g) - before]).toEqual([2, 2]);
    for (let i = 0; i < 3; i++) {
      const land = give(g, 'alice', 'Forest', 'hand');
      g = act(g, { type: 'play_land', player: 'alice', object: land } as Action);
      expect(g.objects[land]!.tapped).toBe(true);
    }
    const fourth = give(g, 'alice', 'Forest', 'hand');
    expect(legalActions(g, 'alice').some((a) => a.type === 'play_land' && a.object === fourth)).toBe(false);
  });

  it('Estrid’s Invocation: the copy goes and comes back as something else', () => {
    let g = game(["Estrid's Invocation"]);
    const shrine = field(g, 'Shrine');
    mana(g);
    g = play(g, "Estrid's Invocation", {}, { as_enters: { kind: 'as_enters', copy: shrine } as never });
    const copy = g.zones.battlefield.at(-1)!;
    expect(chars(g, g.objects[copy]!).name).toBe('Shrine');
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1', { ...yes, as_enters: { kind: 'as_enters', copy: null } as never });
    expect(zone(g, copy)).toBe('battlefield');
    expect(chars(g, g.objects[copy]!).name).toBe("Estrid's Invocation");
  });

  it('Melee: you say who blocks, and what isn’t blocked stops attacking', () => {
    let g = game(['Melee']);
    const [ogre, giant] = [field(g, 'Ogre'), field(g, 'Giant')];
    const cat = field(g, 'Cat', 'bob');
    g = settle(g, {}, (x) => x.step === 'beginning_of_combat' && x.priority === 'alice' && !x.pending);
    mana(g);
    g = play(g, 'Melee', {}, {}, 'alice');
    g = settle(g, {}, (x) => x.pending?.kind === 'declare_attackers');
    g = act(g, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [ogre, giant].map((attacker) => ({ attacker, target: player('bob') })) } } as Action);
    g = settle(g, {}, (x) => x.pending?.kind === 'declare_blockers');
    expect(g.pending!.player).toBe('alice');
    g = settle(act(g, { type: 'choose', player: 'alice', answer: { kind: 'declare_blockers', blocks: [{ blocker: cat, attacker: ogre }] } } as Action), {}, (x) => x.step === 'main2');
    expect([zone(g, cat), life(g, 'bob'), g.objects[giant]!.tapped, g.objects[ogre]!.tapped]).toEqual(['graveyard', [20], false, true]);
  });

  it('Master Chef: your commander, and whatever comes after it, with one more counter', () => {
    let g = game(['Master Chef']);
    field(g, 'Master Chef');
    mana(g);
    g = play(g, 'Ogre');
    expect(size(g, g.zones.battlefield.at(-1)!)).toEqual([3, 3]);
    const chef = give(g, 'alice', 'Legend', 'hand');
    g.objects[chef]!.commander = true;
    g = settle(act(g, { type: 'cast', player: 'alice', object: chef, autoTap: true } as Action), {});
    expect(size(g, chef)).toEqual([3, 3]);
    g = play(g, 'Ogre');
    expect(size(g, g.zones.battlefield.at(-1)!)).toEqual([4, 4]);
  });

  it('Mindbender Spores: four fungus counters, one fewer each upkeep, and no untapping until then', () => {
    let g = game(['Mindbender Spores']);
    const [wall, ogre] = [field(g, 'Mindbender Spores'), field(g, 'Ogre', 'bob')];
    g = until(g, 'bob', 'main1');
    g = fight(g, [[ogre, player('alice')]], [[wall, ogre]]);
    expect([g.objects[ogre]!.counters.fungus, g.objects[ogre]!.tapped]).toEqual([4, true]);
    for (const left of [3, 2, 1, 0]) {
      g = until(until(g, 'alice', 'main1'), 'bob', 'main1');
      expect([g.objects[ogre]!.counters.fungus ?? 0, g.objects[ogre]!.tapped]).toEqual([left, true]);
    }
    g = until(until(g, 'alice', 'main1'), 'bob', 'main1');
    expect(g.objects[ogre]!.tapped).toBe(false);
  });

  it('Urza, Lord Protector: melded, he uses his loyalty abilities twice each turn (CR 701.42)', () => {
    const stone = makeCard({ name: 'The Mightstone and Weakstone', type_line: 'Legendary Artifact — Powerstone', mana_cost: '{5}', cmc: 5, oracle_text: '' } as never);
    const pool = [CARD['Urza, Lord Protector']!, CARD['Urza, Planeswalker']!, stone];
    expect(pool.every(Boolean)).toBe(true);
    let g = game(['Urza, Planeswalker']);
    const urza = field(g, 'Urza, Planeswalker');
    g.objects[urza]!.counters = { loyalty: 7 };
    g = uses(g, urza, {}, {}, 'alice', 0);
    expect(can(g, urza)).toBeGreaterThan(0);
    g = uses(g, urza, {}, {}, 'alice', 0);
    expect([can(g, urza), loyal(g, urza), life(g, 'alice')]).toEqual([0, 11, [24]]);
  });
});

describe('what was wrong before: "that player controls" (CR 109.5)', () => {
  it('Vial Smasher the Fierce and Curse of the Pierced Heart: only that player’s planeswalkers', () => {
    let g = game(['Curse of the Pierced Heart', 'Teyo, Geometric Tactician']);
    const [mine, theirs] = [field(g, 'Teyo, Geometric Tactician'), field(g, 'Teyo, Geometric Tactician', 'bob')];
    for (const id of [mine, theirs]) g.objects[id]!.counters = { loyalty: 3 };
    const curse = field(g, 'Curse of the Pierced Heart');
    g.objects[curse]!.attachedToPlayer = 'bob';
    const asked: string[][] = [];
    g = until(g, 'bob', 'main1', { choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options.at(-1)! }) as never, choose_objects: (p) => {
      asked.push((p as { candidates: string[] }).candidates);
      return { kind: 'choose_objects', objects: [theirs] };
    } });
    expect([loyal(g, mine), loyal(g, theirs), life(g, 'bob'), asked]).toEqual([3, 2, [20], []]);
  });
  it('Inscription of Abundance and Ferrafor, Young Yew: only what that player has', () => {
    let g = game(['Inscription of Abundance', 'Ferrafor, Young Yew']);
    const [cat, giant] = [field(g, 'Cat'), field(g, 'Giant', 'bob')];
    mana(g);
    g = play(g, 'Inscription of Abundance', { modes: [1], targets: [[player('alice')]] });
    expect(life(g, 'alice')).toEqual([21]);
    g.objects[cat]!.counters = { '+1/+1': 1 };
    g.objects[giant]!.counters = { '+1/+1': 3 };
    const yew = play(g, 'Ferrafor, Young Yew', {}, to(player('alice')));
    expect(tokens(yew, 'alice', 'Saproling')).toHaveLength(1);
  });
  it('Reins of Power and Intellectual Offering: yours and that opponent’s, nobody else’s', () => {
    let g = four('Reins of Power', 'Intellectual Offering');
    const all = ['alice', 'bob', 'carol'].map((p) => field(g, 'Ogre', p));
    const tap = (s: GameState) => all.forEach((id) => (s.objects[id]!.tapped = true));
    tap(g);
    mana(g);
    const s = play(structuredClone(g), 'Reins of Power', { targets: [[player('bob')]] });
    expect([all.map((id) => s.objects[id]!.tapped), all.map((id) => of(s, id))]).toEqual([[false, false, true], ['bob', 'alice', 'carol']]);
    g = play(g, 'Intellectual Offering', {}, { choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options.includes('bob') ? 'bob' : (p as { options: string[] }).options[0]! }) as never });
    expect(all.map((id) => g.objects[id]!.tapped)).toEqual([false, false, true]);
  });
  it('The Curse of Fenric: the Horror named Fenric is legendary', () => {
    let g = game(['The Curse of Fenric']);
    const [saga, ogre] = [field(g, 'The Curse of Fenric'), field(g, 'Ogre', 'bob')];
    g.objects[saga]!.counters = { lore: 1 };
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1', to({ kind: 'object', object: ogre }));
    expect([kinds(g, ogre), chars(g, g.objects[ogre]!).name, size(g, ogre)]).toEqual([['Legendary', 'Creature', 'Horror'], 'Fenric', [6, 6]]);
  });
});

describe('what a text says of “that player” or “next”, kept for later', () => {
  it('Encircling Fissure: only the damage that opponent’s creatures would deal', () => {
    let g = game(['Encircling Fissure']);
    const [mine, his] = [field(g, 'Ogre'), field(g, 'Giant', 'bob')];
    mana(g);
    g = play(g, 'Encircling Fissure', { targets: [[player('bob')]] });
    g = fight(g, [[mine, player('bob')]], [[his, mine]]);
    expect([zone(g, mine), g.objects[his]!.damage]).toEqual(['battlefield', 4 - 1]);
  });

  it('All-Out Assault: the creatures untap for the next attack, not for the one after it (CR 603.7b)', () => {
    let g = game(['All-Out Assault']);
    const cat = field(g, 'Cat');
    mana(g);
    g = play(g, 'All-Out Assault');
    const tapped: boolean[] = [];
    g = fight(g, [[cat, player('bob')]], [], {}, (x) => (x.stack.length === 0 && x.step === 'declare_attackers') || x.step === 'main2');
    tapped.push(g.objects[cat]!.tapped);
    g = fight(g, [[cat, player('bob')]], [], {}, (x) => x.step === 'main2');
    tapped.push(g.objects[cat]!.tapped);
    expect(tapped).toEqual([false, true]);
  });
});
