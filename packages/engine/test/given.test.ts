import { describe, expect, it } from 'vitest';
import { activatedAbilities, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give, toStep } from './helpers.js';
import { on, settle, vanilla } from './cedh.js';
import { cast, game, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { field, fight, hand, life, mana, pay, player, size, to, until } from './scenes.js';

/**
 * Keywords given to cards that aren't on the battlefield: "each creature card in your graveyard has unearth {2}{B}" (CR 113.6b), "target instant card
 * in your graveyard gains harmonize until end of turn" (CR 611.2c), for a cost of their own or for the card's mana cost.
 */
const actions = (g: GameState, object: string, type: string): Action[] => legalActions(g, 'alice').filter((a) => a.type === type && (a as { object?: string }).object === object);
const use = (g: GameState, object: string, says: RegExp, more: object = {}, replies: Kinds = {}): GameState => {
  const found = actions(g, object, 'activate').find((a) => says.test(activatedAbilities(g, g.objects[object]!)[(a as { ability?: number }).ability ?? 0]?.text ?? ''));
  if (!found) throw new Error(`not offered: ${says}`);
  return settle(act(g, { ...found, ...more } as Action), replies);
};
const alts = (g: GameState, object: string): (string | undefined)[] => actions(g, object, 'cast').map((a) => (a as { alt?: string }).alt);
const GAIN = vanilla('Gain', 'Sorcery', '{3}{G}', 'You gain 4 life.');
const GOLEM = vanilla('Golem', 'Artifact Creature — Golem', '{3}', '', { power: '3', toughness: '3' });
const NOBLE = vanilla('Noble', 'Creature — Vampire', '{1}{B}', '', { power: '2', toughness: '2' });
const LOOT = vanilla('Loot', 'Instant', '{0}', 'Draw a card.');
const DROP = vanilla('Drop', 'Instant', '{0}', 'Discard a card.');
const RUNE = vanilla('Rune', 'Enchantment', '{5}{W}', 'When Rune enters, you gain 2 life.');
const KILL = vanilla('Kill', 'Instant', '{0}', 'Destroy target creature.');

describe('activated abilities of cards elsewhere', () => {
  it('Sedris: creature cards in the graveyard have unearth, while it is there (CR 702.84a)', () => {
    let g = game(['Sedris, the Traitor King', KILL]);
    const sedris = field(g, 'Sedris, the Traitor King');
    const bear = give(g, 'alice', 'Bear', 'graveyard');
    const forest = give(g, 'alice', 'Forest', 'graveyard');
    mana(g);
    expect([actions(g, bear, 'activate').length, actions(g, forest, 'activate').length]).toEqual([1, 0]);
    const gone = settle(cast(g, 'alice', give(g, 'alice', 'Kill', 'hand'), { targets: [[on(sedris)]] }));
    expect(actions(gone, bear, 'activate')).toEqual([]);
    g = settle(act(g, actions(g, bear, 'activate')[0]!));
    expect([zone(g, bear), g.players.alice!.pool.B]).toEqual(['battlefield', 19]);
    g = until(g, 'bob', 'upkeep');
    expect(zone(g, bear)).toBe('exile');
  });

  it('Tectonic Reformation, Satoru Umezawa: cycling and ninjutsu from the hand (CR 702.29a, 702.49a)', () => {
    let g = game(['Tectonic Reformation', 'Satoru Umezawa']);
    field(g, 'Tectonic Reformation');
    const forest = give(g, 'alice', 'Forest', 'hand');
    mana(g);
    const before = hand(g);
    g = settle(act(g, actions(g, forest, 'activate')[0]!));
    expect([zone(g, forest), hand(g)]).toEqual(['graveyard', before]);
    field(g, 'Satoru Umezawa');
    const bear = field(g, 'Bear');
    const ogre = give(g, 'alice', 'Ogre', 'hand');
    g = fight(g, [[bear, player('bob')]], [], {}, (x) => x.step === 'declare_blockers' && !x.pending && x.priority === 'alice');
    mana(g);
    expect(actions(g, ogre, 'activate')).toHaveLength(1);
  });

  it('Varolz: scavenge for the mana cost; a card without one can’t (CR 118.6, 702.97a)', () => {
    let g = game(['Varolz, the Scar-Striped', vanilla('Bodiless', 'Creature — Spirit', '', '', { power: '4', toughness: '4' })]);
    const varolz = field(g, 'Varolz, the Scar-Striped');
    const [ogre, spirit] = [give(g, 'alice', 'Ogre', 'graveyard'), give(g, 'alice', 'Bodiless', 'graveyard')];
    g.players.alice!.pool.R = 1;
    g.players.alice!.pool.G = 1;
    expect(actions(g, ogre, 'activate')).toEqual([]);
    g.players.alice!.pool.G = 2;
    expect([actions(g, ogre, 'activate').length, actions(g, spirit, 'activate').length]).toEqual([1, 0]);
    g = use(g, ogre, /./, { targets: [[on(varolz)]] });
    expect([zone(g, ogre), g.objects[varolz]!.counters['+1/+1'], g.players.alice!.pool.R]).toEqual(['exile', 3, 0]);
  });

  it('Cursecloth Wrappings: embalm for the mana cost, this turn (CR 702.128a)', () => {
    let g = game(['Cursecloth Wrappings']);
    const [wraps, bear, ogre] = [field(g, 'Cursecloth Wrappings'), give(g, 'alice', 'Bear', 'graveyard'), give(g, 'alice', 'Ogre', 'graveyard')];
    mana(g);
    g = use(g, wraps, /gains embalm/, { targets: [[on(bear)]] });
    expect([actions(g, bear, 'activate').length, actions(g, ogre, 'activate').length]).toEqual([1, 0]);
    const later = until(g, 'alice', 'upkeep');
    mana(later);
    expect(actions(toStep(later, 'main1', 'alice'), bear, 'activate')).toEqual([]);
    g = settle(act(g, actions(g, bear, 'activate')[0]!));
    expect([zone(g, bear), tokens(g, 'alice', 'Bear').length]).toEqual(['exile', 1]);
  });

  it('Wire Surgeons: encore for artifact creatures only (CR 702.141a)', () => {
    const g = game(['Wire Surgeons', GOLEM]);
    field(g, 'Wire Surgeons');
    const [golem, bear] = [give(g, 'alice', 'Golem', 'graveyard'), give(g, 'alice', 'Bear', 'graveyard')];
    mana(g);
    expect([actions(g, golem, 'activate').length, actions(g, bear, 'activate').length]).toEqual([1, 0]);
  });
});

describe('ways to cast cards elsewhere', () => {
  it('Songcrafter Mage: harmonize for the mana cost, less a tapped creature’s power (CR 702.180a)', () => {
    let g = game(['Songcrafter Mage', GAIN]);
    const [gain, ogre] = [give(g, 'alice', 'Gain', 'graveyard'), field(g, 'Ogre')];
    mana(g);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Songcrafter Mage', 'hand')), to(on(gain)));
    expect(alts(g, gain)).toContain('harmonize');
    Object.assign(g.players.alice!.pool, { W: 0, U: 0, B: 0, R: 0, G: 1, C: 0 });
    g = settle(cast(g, 'alice', gain, { alt: 'harmonize', costs: { crew: [ogre] } }));
    expect([life(g, 'alice'), zone(g, gain), g.objects[ogre]!.tapped]).toEqual([[24], 'exile', true]);
  });

  it('Confession Dial: escape for the mana cost and three other cards (CR 702.138a)', () => {
    let g = game(['Confession Dial']);
    const [dial, legend] = [field(g, 'Confession Dial'), give(g, 'alice', 'Legend', 'graveyard')];
    mana(g);
    g = use(g, dial, /gains escape/, { targets: [[on(legend)]] });
    expect(alts(g, legend)).toEqual([]);
    const others = [1, 2, 3].map(() => give(g, 'alice', 'Forest', 'graveyard'));
    expect(alts(g, legend)).toEqual(['escape']);
    g = settle(cast(g, 'alice', legend, { alt: 'escape', costs: { exile: others } }));
    expect([zone(g, legend), others.map((x) => zone(g, x))]).toEqual(['battlefield', ['exile', 'exile', 'exile']]);
  });

  it('Filigree Racer: jump-start, discarding a card (CR 702.133a)', () => {
    let g = game(['Filigree Racer', GAIN]);
    const [racer, gain, ogre, cat] = [field(g, 'Filigree Racer'), give(g, 'alice', 'Gain', 'graveyard'), give(g, 'alice', 'Ogre', 'hand'), field(g, 'Cat')];
    g.players.alice!.counters = { energy: 2 } as never;
    mana(g);
    expect(alts(g, gain)).toEqual([]);
    g = use(g, racer, /crew|power/i, { costs: { crew: [cat] } });
    g = fight(g, [[racer, player('bob')]], [], { ...pay(true), ...to(on(gain)) });
    mana(g);
    expect(alts(g, gain)).toEqual(['jump_start']);
    g = settle(cast(g, 'alice', gain, { alt: 'jump_start', costs: { discard: [ogre] } }));
    expect([zone(g, gain), zone(g, ogre), life(g, 'alice')]).toEqual(['exile', 'graveyard', [24]]);
  });

  it('Iroh, Archmage’s Newt: flashback, only during your turn', () => {
    let g = game(['Iroh, Grand Lotus', vanilla('Shock', 'Instant', '{R}', 'Shock deals 2 damage to any target.')]);
    field(g, 'Iroh, Grand Lotus');
    const shock = give(g, 'alice', 'Shock', 'graveyard');
    mana(g);
    expect(alts(g, shock)).toHaveLength(1);
    g = until(g, 'bob', 'upkeep');
    mana(g);
    expect(alts(g, shock)).toEqual([]);
  });

  it('Falkenrath Gorger: madness for Vampires, for their mana cost (CR 702.35a)', () => {
    let g = game(['Falkenrath Gorger', NOBLE, DROP]);
    field(g, 'Falkenrath Gorger');
    g.zones.hand.alice = [];
    const noble = give(g, 'alice', 'Noble', 'hand');
    mana(g);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Drop', 'hand')), yes);
    expect([zone(g, noble), g.players.alice!.pool.B]).toEqual(['battlefield', 19]);
  });

  it('Norman Osborn: mayhem for what was discarded this turn (CR 702.187b)', () => {
    let g = game(['Norman Osborn // Green Goblin', DROP]);
    const goblin = field(g, 'Norman Osborn // Green Goblin');
    g.objects[goblin]!.face = 1;
    g.zones.hand.alice = [];
    const [old, ogre] = [give(g, 'alice', 'Bear', 'graveyard'), give(g, 'alice', 'Ogre', 'hand')];
    mana(g);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Drop', 'hand')));
    expect([alts(g, ogre), alts(g, old)]).toEqual([['mayhem'], []]);
  });

  it('Bohn: foretold for {2}, then cast for its mana cost less {2}, though Bohn is gone (CR 702.143a)', () => {
    let g = game(['Bohn, Beguiling Balladeer', 'Dream Devourer', GAIN, KILL]);
    const bohn = field(g, 'Bohn, Beguiling Balladeer');
    const gain = give(g, 'alice', 'Gain', 'hand');
    mana(g);
    g = settle(act(g, actions(g, gain, 'foretell')[0]!));
    expect([zone(g, gain), alts(g, gain)]).toEqual(['exile', []]);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Kill', 'hand'), { targets: [[on(bohn)]] }));
    g = toStep(until(g, 'alice', 'upkeep'), 'main1', 'alice');
    Object.assign(g.players.alice!.pool, { W: 0, U: 0, B: 0, R: 0, G: 1, C: 1 });
    expect(alts(g, gain)).toEqual(['foretell']);
    g = settle(cast(g, 'alice', gain, { alt: 'foretell' }));
    expect(life(g, 'alice')).toEqual([24]);
  });

  it('Dream Devourer hears a card being foretold', () => {
    let g = game(['Dream Devourer', GAIN]);
    const devourer = field(g, 'Dream Devourer');
    const gain = give(g, 'alice', 'Gain', 'hand');
    mana(g);
    const [p] = size(g, devourer);
    g = settle(act(g, actions(g, gain, 'foretell')[0]!));
    expect(size(g, devourer)[0]).toBe(p! + 2);
  });

  it('Aminatou, Lorehold: miracle for the first card drawn (CR 702.94a)', () => {
    let g = game(['Aminatou, Veil Piercer', RUNE, LOOT]);
    field(g, 'Aminatou, Veil Piercer');
    g = until(g, 'bob', 'upkeep');
    g = settle(g, {}, (x) => x.priority === 'alice');
    const [rune] = onTop(g, 'alice', 'Rune');
    Object.assign(g.players.alice!.pool, { W: 1, U: 0, B: 0, R: 0, G: 0, C: 1 });
    g = settle(cast(g, 'alice', give(g, 'alice', 'Loot', 'hand')), { ...yes, choose_option: { kind: 'choose_option', choice: 'Reveal it' } });
    expect([zone(g, rune!), life(g, 'alice')]).toEqual(['battlefield', [22]]);
  });

  it('The Necrobloom, The Grim Captain’s Locker, Ninja Teen: dredge, escape and sneak from the graveyard', () => {
    let g = game(['The Necrobloom', "The Grim Captain's Locker", 'Ninja Teen', 'Lorehold, the Historian', LOOT]);
    field(g, 'The Necrobloom');
    const forest = give(g, 'alice', 'Forest', 'graveyard');
    onTop(g, 'alice', 'Bear', 'Bear');
    g = settle(cast(g, 'alice', give(g, 'alice', 'Loot', 'hand')), { choose_objects: { kind: 'choose_objects', objects: [forest] } });
    expect(zone(g, forest)).toBe('hand');
    const [locker, ogre] = [field(g, "The Grim Captain's Locker"), give(g, 'alice', 'Ogre', 'graveyard')];
    [1, 2, 3, 4].forEach(() => give(g, 'alice', 'Forest', 'graveyard'));
    mana(g);
    expect(alts(g, ogre)).toEqual([]);
    g = use(g, locker, /has escape|gains? escape|escape/i);
    expect(alts(g, ogre)).toEqual(['escape']);
    // Ninja Teen: sneak is for the declare blockers step, returning an unblocked attacker (CR 702.190a).
    g = game(['Ninja Teen']);
    const teen = field(g, 'Ninja Teen');
    g.objects[teen]!.classLevel = 3 as never;
    const [cat, bear] = [field(g, 'Cat'), give(g, 'alice', 'Bear', 'graveyard')];
    g = fight(g, [[cat, player('bob')]], [], {}, (x) => x.step === 'declare_blockers' && !x.pending && x.priority === 'alice');
    mana(g);
    expect(alts(g, bear)).toEqual(['sneak']);
  });
});
