import { describe, expect, it } from 'vitest';
import { legalActions, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give } from './helpers.js';
import { lands, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at as at_, card, counters, dies, game, has, obj, option, owner, refused, say, zones } from './saying.js';
import { attacking, beast, blocking, bob, casts, ending, every, first, free, later, mine, now, onto, picks, plus, these, upkeep, useIts, uses, yard } from './turns.js';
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

/** The most played cards, from 110 on: grammar/beacon.ts. */
const SEE: Kinds = { ...yes, choose_objects: { kind: 'choose_objects', objects: [] } as never };
const NO: Kinds = { may: { kind: 'may', yes: false }, pay: { kind: 'pay', pay: false } as never };
const drain = (g: GameState, who = 'alice') => { Object.keys(g.players[who]!.pool).forEach((c) => { (g.players[who]!.pool as Record<string, number>)[c] = 0; }); g.players[who]!.restricted = []; };
const GOLD = free('Gold', 'Sorcery', 'Create three Treasure tokens.');
const CROWN = free('Crown', 'Sorcery', 'Target player becomes the monarch.');
const DORK = card('Dork', 'Creature — Elf', '{0}', '{T}: Add {G}.', { power: '1', toughness: '1' });
const BURN = free('Burn', 'Instant', 'Burn deals 2 damage to any target.');
/** Makes one the monarch. */
const crowned = (g: GameState, who: string, replies: Kinds = {}) => say(g, 'Crown', at_(who), replies).g;
const rolled = (g: GameState, go: (x: GameState) => GameState, want: (x: GameState) => boolean) => {
  for (let seed = 1; seed < 400; seed++) {
    const x = structuredClone(g);
    (x as unknown as { rng: number }).rng = seed * 7919;
    const s = go(x);
    if (want(s)) return s;
  }
  throw new Error('never');
};

describe('what mana was spent', () => {
  it('Myr Superion, Imperiosaur: only mana of that kind', () => {
    const g = game(['Myr Superion', 'Imperiosaur', DORK, card('Glade', 'Land', '', '{T}: Add {G}.')]);
    const [myr, saur] = [give(g, 'alice', 'Myr Superion', 'hand'), give(g, 'alice', 'Imperiosaur', 'hand')];
    lands(g, 'alice', 3);
    field(g, 'Glade');
    expect([casts(g, myr).length, casts(g, saur).length]).toEqual([0, 0]);
    lands(g, 'alice', 1);
    expect([casts(g, myr).length, casts(g, saur).length]).toEqual([0, 1]);
    const [a, b] = [field(g, 'Dork'), field(g, 'Dork')];
    const s = settle(act(structuredClone(g), casts(g, myr)[0]!));
    expect([zone(s, myr), s.objects[a]!.tapped, s.objects[b]!.tapped]).toEqual(['battlefield', true, true]);
    const t = settle(act(structuredClone(g), casts(g, saur)[0]!));
    expect([zone(t, saur), t.objects[a]!.tapped]).toEqual(['battlefield', false]);
    for (const x of g.zones.battlefield) g.objects[x]!.tapped = true;
    mana(g);
    expect([casts(g, myr).length, casts(g, saur).length]).toEqual([0, 0]);
  });

  it('Hogaak, Arisen Necropolis: no mana at all', () => {
    const g = game(['Hogaak, Arisen Necropolis', beast('Imp', 'Imp', '{B}', { colors: ['B'] }), BEAR]);
    mana(g);
    const hogaak = yard(g, 'Hogaak, Arisen Necropolis');
    for (let i = 0; i < 5; i++) yard(g, 'Bear');
    field(g, 'Imp');
    expect(casts(g, hogaak).length).toBe(0);
    field(g, 'Imp');
    const s = settle(act(g, casts(g, hogaak)[0]!));
    expect([zone(s, hogaak), s.zones.graveyard.alice!.length, spent(s)]).toEqual(['battlefield', 0, 120]);
  });

  it('Forsworn Paladin, Jetmir’s Fixer: with a Treasure', () => {
    const g = game(['Forsworn Paladin', "Jetmir's Fixer", GOLD, BEAR]);
    const s = say(g, 'Gold').g;
    const [paladin, fixer, bear] = [field(s, 'Forsworn Paladin'), field(s, "Jetmir's Fixer"), field(s, 'Bear')];
    const plain = structuredClone(s);
    mana(plain);
    const a = activate(plain, paladin, /Target creature gets/, aim(bear));
    expect([size(a, bear), has(a, bear, 'deathtouch')]).toEqual([[4, 2], false]);
    const b = activate(plain, fixer, /gets/);
    expect([size(b, fixer), counters(b, fixer)]).toEqual([[3, 3], 0]);
    const black = option((p) => (p.options.includes('B') ? 'B' : p.options[0]!));
    const c = activate(structuredClone(s), paladin, /Target creature gets/, { ...aim(bear), autoTap: true }, black);
    expect([size(c, bear), has(c, bear, 'deathtouch'), tokens(c, 'alice', 'Treasure').length]).toEqual([[4, 2], true, 0]);
    expect(counters(activate(s, fixer, /gets/, { autoTap: true }), fixer)).toBe(1);
  });

  it('Paragon of Modernity, Mr. House: how many colors, how many dice', () => {
    const g = game(['Paragon of Modernity', 'Mr. House, President and CEO', GOLD]);
    const paragon = field(g, 'Paragon of Modernity');
    Object.assign(g.players.alice!.pool, { W: 1, U: 1, B: 1 });
    expect(counters(activate(structuredClone(g), paragon, /gets/), paragon)).toBe(1);
    drain(g);
    Object.assign(g.players.alice!.pool, { W: 1, U: 1, C: 1 });
    const two = activate(g, paragon, /gets/);
    expect([counters(two, paragon), size(two, paragon)]).toEqual([0, [3, 3]]);
    const h = say(game(['Mr. House, President and CEO', GOLD]), 'Gold').g;
    const house = field(h, 'Mr. House, President and CEO');
    const plain = structuredClone(h);
    mana(plain);
    const dice = (s: GameState) => (s.turnLog as unknown as { dice?: Record<string, number> }).dice?.alice ?? 0;
    expect(dice(activate(plain, house, /Roll/))).toBe(1);
    h.players.alice!.pool.C = 1;
    expect(dice(activate(h, house, /Roll/, { autoTap: true }))).toBe(4);
  });
});

describe('the monarch', () => {
  it('Garland, Royal Kidnapper: theirs, as long as they wear the crown', () => {
    const g = game(['Garland, Royal Kidnapper', CROWN, BEAR, free('Edict', 'Sorcery', 'Target player sacrifices a creature.')], { players: 3 });
    mana(g);
    const garland = field(g, 'Garland, Royal Kidnapper');
    const [his, hers] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'carol')];
    const s = crowned(g, 'bob', onto(his));
    expect([owner(s, his, hers), size(s, his), size(s, garland)]).toEqual([['alice', 'carol'], [4, 4], [3, 4]]);
    const forced = say(structuredClone(s), 'Edict', at_('alice')).g;
    expect(zones(forced, his, garland)).toEqual(['battlefield', 'graveyard']);
    const t = crowned(s, 'carol', onto(hers));
    expect(owner(t, his, hers)).toEqual(['bob', 'alice']);
    expect(owner(crowned(t, 'alice'), his, hers)).toEqual(['bob', 'carol']);
  });

  it('Fealty to the Realm: whoever is the monarch has it', () => {
    const g = game(['Fealty to the Realm', CROWN, BEAR], { players: 3 });
    mana(g);
    const bear = field(g, 'Bear', 'carol');
    const s = say(g, 'Fealty to the Realm', aim(bear)).g;
    expect(owner(s, bear)).toEqual(['alice']);
    const t = crowned(s, 'bob');
    expect(owner(t, bear)).toEqual(['bob']);
    const u = settle(until(t, 'bob', 'main1'), {}, (x) => x.pending?.kind === 'declare_attackers');
    const go = (target: object | null) => act(u, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: target ? [{ attacker: bear, target }] : [] } } as never);
    refused(() => go(null));
    refused(() => go(alice));
    expect(go(carol).pending?.kind).not.toBe('declare_attackers');
  });

  it('Knights of the Black Rose, Jared Carthalion', () => {
    const g = game(['Knights of the Black Rose', 'Jared Carthalion, True Heir', CROWN]);
    mana(g);
    const { g: s } = say(g, 'Knights of the Black Rose');
    expect(life(crowned(structuredClone(s), 'bob'), 'alice', 'bob')).toEqual([20, 20]);
    expect(life(crowned(mine(s), 'bob'), 'alice', 'bob')).toEqual([22, 18]);
    const { g: t } = say(g, 'Jared Carthalion, True Heir', {}, to(bob));
    expect(t.monarch).toBe('bob');
    expect(crowned(structuredClone(t), 'alice').monarch).toBe('bob');
    expect(crowned(mine(t), 'alice').monarch).toBe('alice');
  });
});

describe('rules of their own', () => {
  it('Crafty Cutpurse: their tokens are yours for a turn', () => {
    const g = game(['Crafty Cutpurse', free('Raise', 'Instant', 'Each player creates a 1/1 white Soldier creature token.')], { players: 3 });
    mana(g);
    const s = say(g, 'Crafty Cutpurse').g;
    const t = say(structuredClone(s), 'Raise').g;
    expect(['alice', 'bob', 'carol'].map((p) => tokens(t, p, 'Soldier').length)).toEqual([3, 0, 0]);
    expect(tokens(say(later(s), 'Raise', {}, {}, 'hand', 'bob').g, 'bob', 'Soldier').length).toBe(1);
  });

  it('Sengir, the Dark Baron: what they had as the turn began', () => {
    const g = game(['Sengir, the Dark Baron', free('Doom', 'Sorcery', 'Target player loses 15 life.')], { players: 3 });
    field(g, 'Sengir, the Dark Baron');
    g.players.bob!.life = 18;
    const t = mine(g);
    const s = say(say(t, 'Doom', at_('bob')).g, 'Doom', at_('bob')).g;
    expect([s.players.bob!.lost, life(s, 'alice')]).toEqual([true, [38]]);
  });

  it('Yurlok of Scorch Thrash: mana burns', () => {
    const g = game(['Yurlok of Scorch Thrash', BEAR]);
    const yurlok = field(g, 'Yurlok of Scorch Thrash');
    g.players.alice!.pool.G = 1;
    const s = act(g, legalActions(g, 'alice').find((a) => a.type === 'activate_mana' && a.object === yurlok)!);
    expect([s.stack.length, spent(s), spent(s, 'bob')]).toEqual([0, 3, 3]);
    s.players.alice!.pool.B = 0;
    expect(life(until(s, 'alice', 'beginning_of_combat'), 'alice', 'bob')).toEqual([18, 17]);
  });

  it('Reed Richards, Smartest Man: the first card that isn’t the draw step’s', () => {
    const g = game(['Reed Richards, Smartest Man', free('Read', 'Instant', 'Draw two cards.')]);
    field(g, 'Reed Richards, Smartest Man');
    const n = deck(g).length;
    const s = say(g, 'Read').g;
    expect(n - deck(s).length).toBe(5);
    expect(n - deck(say(s, 'Read').g).length).toBe(7);
    const t = until(later(s), 'alice', 'main1');
    expect(n - deck(t).length).toBe(6);
    expect(n - deck(say(t, 'Read').g).length).toBe(11);
  });

  it('Uba Mask: no hand, but a card to play', () => {
    const g = game(['Uba Mask', BEAR, ZIP]);
    field(g, 'Uba Mask');
    const t = until(g, 'bob', 'upkeep');
    const [bear] = onTop(t, 'bob', 'Bear');
    const n = hand(t, 'bob');
    const s = until(t, 'bob', 'main1');
    expect([hand(s, 'bob') - n, zone(s, bear!), casts(s, bear!, 'bob').length, casts(s, bear!).length]).toEqual([0, 'exile', 1, 0]);
    const next = mine(s);
    expect(casts(until(next, 'bob', 'main1'), bear!, 'bob').length).toBe(0);
    const played = settle(act(s, casts(s, bear!, 'bob')[0]!));
    expect(owner(played, bear!)).toEqual(['bob']);
  });

  it('Island Sanctuary: only what flies, or walks on Islands', () => {
    const bird = beast('Bird', 'Bird', '{0}', { oracle_text: 'Flying', keywords: ['Flying'] });
    const g = game(['Island Sanctuary', BEAR, bird]);
    field(g, 'Island Sanctuary');
    const [bear, fowl] = [field(g, 'Bear', 'bob'), field(g, 'Bird', 'bob')];
    const skip = option((p) => p.options.find((o) => /skip/.test(o)) ?? p.options[0]!);
    const n = deck(g).length;
    const t = until(later(g), 'alice', 'main1', skip);
    expect(deck(t).length).toBe(n);
    refused(() => raid(t, [bear]));
    expect(life(raid(t, [fowl]), 'alice')).toEqual([18]);
    const drew = until(later(g), 'alice', 'main1', option((p) => p.options.find((o) => /Draw/.test(o)) ?? p.options[0]!));
    expect([deck(drew).length, life(raid(drew, [bear]), 'alice')]).toEqual([n - 1, [18]]);
  });

  it('Sanctum Prelate, Savage Summoning', () => {
    const g = game(['Sanctum Prelate', card('Two', 'Instant', '{2}', 'You gain 1 life.'), beast('Cub', 'Bear', '{2}'), ZIP]);
    mana(g);
    const s = say(g, 'Sanctum Prelate', {}, { as_enters: { kind: 'as_enters', choice: '2' } as never }).g;
    const [two, cub, zip] = ['Two', 'Cub', 'Zip'].map((n) => give(s, 'alice', n, 'hand'));
    expect([two!, cub!, zip!].map((x) => casts(s, x).length)).toEqual([0, 1, 1]);
    const h = game(['Savage Summoning', BEAR, free('Nope', 'Instant', 'Counter target spell.')]);
    mana(h);
    const t = until(h, 'bob', 'main1');
    mana(t);
    const bear = give(t, 'alice', 'Bear', 'hand');
    const asked = act(t, { type: 'pass', player: 'bob' } as never);
    expect(casts(asked, bear).length).toBe(0);
    const ready = say(asked, 'Savage Summoning').g;
    const on = ready.priority === 'alice' ? ready : act(ready, { type: 'pass', player: 'bob' } as never);
    const stack = act(on, casts(on, bear)[0]!);
    const done = settle(stack);
    expect([zone(done, bear), counters(done, bear)]).toEqual(['battlefield', 1]);
  });

  it('Wayta, Trainer Prodigy: cheaper at home, and twice hurt', () => {
    const sore = beast('Sore', 'Ogre', '{0}', { oracle_text: 'Whenever this creature is dealt damage, you gain 1 life.', power: '1', toughness: '6' });
    const g = game(['Wayta, Trainer Prodigy', sore, TITAN]);
    const [wayta, mine_, his] = [field(g, 'Wayta, Trainer Prodigy'), field(g, 'Sore'), field(g, 'Titan', 'bob')];
    g.players.alice!.pool.G = 1;
    refused(() => activate(structuredClone(g), wayta, /fights/, { targets: [[obj(mine_)], [obj(his)]] }));
    const s = activate(g, wayta, /fights/, { targets: [[obj(mine_)], [obj(wayta)]] });
    expect([s.objects[mine_]!.damage, s.objects[wayta]!.damage, life(s, 'alice')]).toEqual([1, 1, [22]]);
  });
});

describe('copies of cards', () => {
  const LUCK = card('Luck', 'Sorcery', '{3}', 'You gain 3 life.');
  it('Elite Arcanist: the exiled card, for its mana value', () => {
    const g = game(['Elite Arcanist', card('Leech', 'Instant', '{3}', 'You gain 3 life.')]);
    mana(g);
    const leech = give(g, 'alice', 'Leech', 'hand');
    const { g: s, id } = say(g, 'Elite Arcanist', {}, { ...yes, ...these(leech) });
    expect(zone(s, leech)).toBe('exile');
    const t = until(later(s), 'alice', 'main1');
    drain(t);
    expect(uses(t, id).length).toBe(0);
    t.players.alice!.pool.C = 3;
    const done = useIts(t, id, {}, yes);
    expect([life(done, 'alice'), zone(done, leech), spent(done)]).toEqual([[23], 'exile', 0]);
  });

  it('Reversal of Fortune; Saruman of Many Colors', () => {
    const g = game(['Reversal of Fortune', LUCK, BEAR]);
    mana(g);
    const luck = give(g, 'bob', 'Luck', 'hand');
    const s = say(g, 'Reversal of Fortune', at_('bob'), { ...yes, ...these(luck) }).g;
    expect([life(s, 'alice', 'bob'), zone(s, luck)]).toEqual([[23, 20], 'hand']);
    const h = game(['Saruman of Many Colors', LUCK, ZIP, card('Four', 'Sorcery', '{4}', 'You gain 4 life.'), card('Big', 'Sorcery', '{5}', 'You gain 5 life.')]);
    mana(h);
    field(h, 'Saruman of Many Colors');
    const [big, luck2] = onTop(h, 'bob', 'Big', 'Luck');
    const t = say(say(h, 'Zip').g, 'Four', {}, { ...yes, ...onto(luck2!) }).g;
    expect([zone(t, luck2!), zone(t, big!), life(t, 'alice')]).toEqual(['exile', 'graveyard', [28]]);
  });

  it('Zethi, Arcane Blademaster: every card with a kick', () => {
    const g = game(['Zethi, Arcane Blademaster', card('Jab', 'Instant', '{1}', 'You gain 1 life.')]);
    mana(g);
    const jabs = [yard(g, 'Jab'), yard(g, 'Jab')];
    const { g: s, id } = say(g, 'Zethi, Arcane Blademaster', { kicked: 2 }, { trigger_targets: { kind: 'trigger_targets', targets: [jabs.map(obj)] } as never });
    expect(jabs.map((x) => [zone(s, x), counters(s, x, 'kick')])).toEqual([['exile', 1], ['exile', 1]]);
    s.objects[id]!.sick = false;
    const land = lands(s, 'alice', 3);
    const t = attacking(s, [id], { ...yes, ...every });
    expect([life(t, 'alice'), land.filter((x) => t.objects[x]!.tapped).length, zones(t, ...jabs)]).toEqual([[22], 2, ['exile', 'exile']]);
  });

  it('Eye of the Storm: more each time', () => {
    const g = game(['Eye of the Storm', ZIP, card('Zap', 'Instant', '{1}', 'You gain 5 life.')]);
    mana(g);
    field(g, 'Eye of the Storm');
    const { g: s, id } = say(g, 'Zip', {}, { ...yes, ...every });
    expect([life(s, 'alice'), zone(s, id)]).toEqual([[21], 'exile']);
    const t = say(s, 'Zap', {}, { ...yes, ...every }).g;
    expect([life(t, 'alice'), t.zones.exile.length]).toEqual([[27], 2]);
  });

  it('Wizard’s Spellbook: for its cost, for {1}, for nothing', () => {
    const g = game(["Wizard's Spellbook", LUCK]);
    const book = field(g, "Wizard's Spellbook");
    const luck = yard(g, 'Luck', 'bob');
    g.players.alice!.pool.C = 3;
    const go = (x: GameState) => activate(x, book, /Roll/, aim(luck), { ...yes, ...every });
    for (const left of [0, 2, 3]) {
      const s = rolled(g, go, (x) => life(x, 'alice')[0] === 23 && spent(x) === left);
      expect(zone(s, luck)).toBe('exile');
    }
  });

  it('Curie, Emergent Intelligence: draws, and becomes', () => {
    const bot = card('Bot', 'Artifact Creature — Construct', '{0}', 'Flying', { power: '4', toughness: '4', keywords: ['Flying'] });
    const g = game(['Curie, Emergent Intelligence', bot, GROW]);
    mana(g);
    const [curie, his] = [field(g, 'Curie, Emergent Intelligence'), field(g, 'Bot')];
    plus(g, curie, 3);
    const n = deck(g).length;
    const s = until(attacking(structuredClone(g), [curie]), 'alice', 'main2');
    expect(n - deck(s).length).toBe(1);
    const t = activate(g, curie, /becomes a copy/, { costs: { exile: [his] } });
    expect([size(t, curie), has(t, curie, 'flying'), zone(t, his)]).toEqual([[7, 7], true, 'exile']);
    expect(n - deck(until(attacking(t, [curie]), 'alice', 'main2')).length).toBe(4);
  });

  it('Spinerock Tyrant: twice, and it withers', () => {
    const g = game(['Spinerock Tyrant', BURN, TITAN, ZIP]);
    field(g, 'Spinerock Tyrant');
    const titan = field(g, 'Titan', 'bob');
    const s = say(g, 'Burn', aim(titan), { ...yes, ...KEEP }).g;
    expect([counters(s, titan, '-1/-1'), s.objects[titan]!.damage]).toEqual([4, 0]);
    const once = say(structuredClone(g), 'Burn', aim(titan), NO).g;
    expect([counters(once, titan, '-1/-1'), once.objects[titan]!.damage]).toEqual([0, 2]);
    expect(life(say(g, 'Zip', {}, { ...yes, ...KEEP }).g, 'alice')).toEqual([21]);
  });
});

describe('one of a kind', () => {
  it('Fisher’s Talent: fish, sharks, octopuses', () => {
    const g = game(["Fisher's Talent", BEAR]);
    mana(g);
    const talent = field(g, "Fisher's Talent");
    const to2 = later(g);
    onTop(to2, 'alice', 'Forest');
    const n = hand(to2);
    const s = until(to2, 'alice', 'main1', SEE);
    expect([tokens(s, 'alice', 'Fish').length, hand(s) - n]).toEqual([1, 2]);
    onTop(to2, 'alice', 'Bear');
    expect(tokens(until(to2, 'alice', 'main1', SEE), 'alice', 'Fish').length).toBe(0);
    to2.objects[talent]!.classLevel = 2;
    onTop(to2, 'alice', 'Forest');
    const shark = until(structuredClone(to2), 'alice', 'main1', SEE);
    expect([tokens(shark, 'alice', 'Fish').length, size(shark, tokens(shark, 'alice', 'Shark')[0]!)]).toEqual([0, [3, 3]]);
    to2.objects[talent]!.classLevel = 3;
    const eight = until(to2, 'alice', 'main1', SEE);
    expect(size(eight, tokens(eight, 'alice', 'Octopus')[0]!)).toEqual([8, 8]);
  });

  it('Depala, Pilot Exemplar: every Dwarf and Vehicle', () => {
    const cart = card('Cart', 'Artifact — Vehicle', '{0}', 'Crew 1', { power: '3', toughness: '3' });
    const g = game(['Depala, Pilot Exemplar', cart, beast('Gim', 'Dwarf'), BEAR]);
    const [depala, car] = [field(g, 'Depala, Pilot Exemplar'), field(g, 'Cart')];
    mana(g);
    const top = onTop(g, 'alice', 'Gim', 'Bear', 'Cart');
    const s = useIts(g, car, { costs: { crew: [depala] } }, { pay: { kind: 'pay', pay: true, x: 3 } as never });
    expect([size(s, car), zones(s, ...top)]).toEqual([[4, 4], ['hand', 'library', 'hand']]);
  });

  it('Squee’s Revenge: all the flips, or nothing', () => {
    const g = game(["Squee's Revenge"]);
    mana(g);
    const n = deck(g).length;
    const go = (x: GameState) => say(x, "Squee's Revenge", {}, option(() => '2')).g;
    rolled(g, go, (s) => n - deck(s).length === 4);
    rolled(g, go, (s) => n - deck(s).length === 0);
    for (let i = 1; i < 30; i++) {
      (g as unknown as { rng: number }).rng = i * 104729;
      expect([0, 4]).toContain(n - deck(go(structuredClone(g))).length);
    }
  });

  it('Taii Wakeen, Perfect Shot: exactly enough', () => {
    const g = game(['Taii Wakeen, Perfect Shot', BURN, BEAR, TITAN]);
    const taii = field(g, 'Taii Wakeen, Perfect Shot');
    const [bear, titan] = [field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob')];
    const n = deck(g).length;
    expect(n - deck(say(structuredClone(g), 'Burn', aim(bear)).g).length).toBe(1);
    expect(n - deck(say(structuredClone(g), 'Burn', aim(titan)).g).length).toBe(0);
    mana(g);
    const s = activate(g, taii, /plus X/, { x: 5 });
    const t = say(structuredClone(s), 'Burn', aim(titan)).g;
    expect([zone(t, titan), n - deck(t).length]).toEqual(['graveyard', 1]);
    expect(life(say(s, 'Burn', at_('bob')).g, 'bob')).toEqual([13]);
  });

  it('Overseer of Vault 76: three quests done', () => {
    const g = game(['Overseer of Vault 76', BEAR]);
    const [seer, bear] = [field(g, 'Overseer of Vault 76'), field(g, 'Bear')];
    plus(g, seer, 2, 'quest');
    const t = until(structuredClone(g), 'alice', 'beginning_of_combat');
    expect(counters(settle(t, yes, (x) => x.step !== 'beginning_of_combat'), bear)).toBe(0);
    plus(g, seer, 3, 'quest');
    const s = attacking(g, [bear], { ...yes, ...first });
    expect([counters(s, seer, 'quest'), counters(s, bear), counters(s, seer), has(s, bear, 'vigilance')]).toEqual([0, 1, 1, true]);
  });

  it('Overencumbered: heavy to carry', () => {
    const g = game(['Overencumbered', BEAR]);
    mana(g);
    const bear = field(g, 'Bear', 'bob');
    const s = say(g, 'Overencumbered', { targets: [[bob]] }).g;
    expect(['Clue', 'Food', 'Junk'].map((n) => tokens(s, 'bob', n).length)).toEqual([1, 1, 1]);
    const poor = until(structuredClone(s), 'bob', 'main2', { ...NO, declare_attackers: (() => { throw new Error('asked'); }) as never });
    expect(life(poor, 'alice')).toEqual([20]);
    const paid = { pay: { kind: 'pay', pay: true } as never };
    lands(s, 'bob', 3);
    const rich = settle(until(s, 'bob', 'main1'), paid, (x) => x.pending?.kind === 'declare_attackers');
    const hit = act(rich, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [{ attacker: bear, target: alice }] } } as never);
    expect(life(until(hit, 'bob', 'main2'), 'alice')).toEqual([18]);
  });

  it('Loot Dispute; Stardew Valley', () => {
    const g = game(['Loot Dispute', BEAR], { players: 3 });
    const bear = field(g, 'Bear');
    field(g, 'Loot Dispute');
    g.initiative = 'bob';
    expect(tokens(attacking(structuredClone(g), [bear]), 'alice', 'Treasure').length).toBe(1);
    expect(tokens(attacking(g, [bear], {}, carol), 'alice', 'Treasure').length).toBe(0);
    const h = game(['Stardew Valley', BEAR]);
    mana(h);
    const [farm, cub] = [field(h, 'Stardew Valley'), field(h, 'Bear')];
    const n = hand(h);
    const s = activate(structuredClone(h), farm, /Choose target/, aim(cub), yes);
    expect([hand(s) - n, owner(s, cub)]).toEqual([1, ['bob']]);
    expect(owner(activate(h, farm, /Choose target/, aim(cub), NO), cub)).toEqual(['alice']);
  });

  it('The Seventh Doctor: guess', () => {
    const g = game(['The Seventh Doctor', card('Six', 'Sorcery', '{6}', 'You gain 6 life.')]);
    const doctor = field(g, 'The Seventh Doctor');
    for (const x of g.zones.hand.alice!.splice(0)) { g.zones.library.alice!.push(x); g.objects[x]!.zone = 'library'; }
    const six = give(g, 'alice', 'Six', 'hand');
    const say_ = (re: RegExp): Kinds => ({ ...yes, ...these(six), ...option((p) => p.options.find((o) => re.test(o))!) });
    const wrong = attacking(structuredClone(g), [doctor], say_(/isn't/));
    expect([life(wrong, 'alice'), tokens(wrong, 'alice', 'Clue').length]).toEqual([[26], 0]);
    const right = attacking(g, [doctor], say_(/is greater/));
    expect([life(right, 'alice'), tokens(right, 'alice', 'Clue').length, zone(right, six)]).toEqual([[20], 1, 'hand']);
  });

  it('Starlight Spectacular: one after another', () => {
    const g = game(['Starlight Spectacular', BEAR]);
    field(g, 'Starlight Spectacular');
    const [a, b, c] = [field(g, 'Bear'), field(g, 'Bear'), field(g, 'Bear')];
    const s = attacking(g, [a], picks((p) => [[c, a, b].find((x) => p.candidates.includes(x))!]));
    expect([size(s, c), size(s, a), size(s, b)]).toEqual([[2, 2], [3, 3], [4, 4]]);
  });

  it('Icingdeath, Frost Tyrant: its sword', () => {
    const g = game(['Icingdeath, Frost Tyrant', BEAR, TITAN]);
    mana(g);
    const [ice, bear, his] = [field(g, 'Icingdeath, Frost Tyrant'), field(g, 'Bear'), field(g, 'Titan', 'bob')];
    const s = dies(g, ice);
    const tongue = s.zones.battlefield.find((x) => s.objects[x]!.token)!;
    expect([...now(s, tongue).supertypes, ...now(s, tongue).colors]).toEqual(['Legendary', 'W']);
    const t = useIts(s, tongue, aim(bear));
    const u = attacking(t, [bear], onto(his));
    expect([size(u, bear), u.objects[his]!.tapped]).toEqual([[4, 2], true]);
  });

  it('The Creation of Avacyn: face up, then down to earth', () => {
    const g = game(['The Creation of Avacyn', TITAN, card('Six', 'Creature — Angel', '{6}', '', { power: '6', toughness: '6' })]);
    mana(g);
    const [six] = onTop(g, 'alice', 'Six');
    const s = say(g, 'The Creation of Avacyn', {}, find(six!)).g;
    expect([zone(s, six!), s.objects[six!]!.hiddenFor]).toEqual(['exile', 'alice']);
    const two = mine(s);
    expect([life(two, 'alice'), two.objects[six!]!.hiddenFor]).toEqual([[14], undefined]);
    expect([zone(mine(structuredClone(two), yes), six!), zone(mine(two, NO), six!)]).toEqual(['battlefield', 'hand']);
  });

  it('Etrata, Deadly Fugitive: masks', () => {
    const g = game(['Etrata, Deadly Fugitive', BEAR, card('Trick', 'Instant', '{5}', 'You gain 5 life.')]);
    const etrata = field(g, 'Etrata, Deadly Fugitive');
    const [trick, bear] = onTop(g, 'bob', 'Trick', 'Bear');
    const s = until(attacking(g, [etrata]), 'alice', 'main2');
    expect([owner(s, trick!), Boolean(s.objects[trick!]!.faceDown), size(s, trick!), zone(s, bear!)]).toEqual([['alice'], true, [2, 2], 'library']);
    s.players.alice!.pool.U = 2;
    s.players.alice!.pool.B = 2;
    const up = settle(act(s, { ...uses(s, trick!).at(-1)!, autoTap: true } as never), yes);
    expect([life(up, 'alice'), zone(up, trick!)]).toEqual([[25], 'graveyard']);
  });

  it('Primeval Spawn: only for mana', () => {
    const g = game(['Primeval Spawn', free('Cheat', 'Sorcery', 'You may put a creature card from your hand onto the battlefield.'), card('Five', 'Sorcery', '{5}', 'You gain 5 life.'), card('Six', 'Sorcery', '{6}', 'You gain 6 life.')]);
    mana(g);
    const spawn = give(g, 'alice', 'Primeval Spawn', 'hand');
    expect(zone(say(structuredClone(g), 'Cheat', {}, { ...yes, ...these(spawn) }).g, spawn)).toBe('exile');
    const s = settle(act(g, casts(g, spawn)[0]!));
    expect(zone(s, spawn)).toBe('battlefield');
    const top = onTop(s, 'alice', 'Five', 'Five', 'Six');
    const t = dies(s, spawn, { ...yes, ...picks((p) => p.candidates.filter((x) => top.includes(x)).slice(0, 2)) });
    expect([life(t, 'alice'), t.zones.exile.length]).toEqual([[30], 8]);
  });

  it('Mutated Cultist: counters into mana', () => {
    const g = game(['Mutated Cultist', TITAN, card('Six', 'Sorcery', '{6}', 'You gain 6 life.')]);
    mana(g);
    const titan = field(g, 'Titan', 'bob');
    plus(g, titan, 2);
    plus(g, titan, 1, 'charge');
    const s = say(structuredClone(g), 'Mutated Cultist', {}, onto(titan)).g;
    expect([counters(s, titan), counters(s, titan, 'charge')]).toEqual([0, 0]);
    drain(s);
    s.players.alice!.pool.C = 3;
    expect(life(say(s, 'Six').g, 'alice')).toEqual([26]);
    g.players.bob!.poison = 4;
    (g.players.bob!.counters ??= {}).rad = 2;
    const t = say(g, 'Mutated Cultist', {}, to(bob)).g;
    expect([t.players.bob!.poison, t.players.bob!.counters?.rad ?? 0]).toEqual([0, 0]);
  });

  it('Cryptic Gateway: kin of both', () => {
    const g = game(['Cryptic Gateway', beast('Elf', 'Elf Warrior'), beast('Orc', 'Orc Warrior'), beast('Sprite', 'Elf Faerie'), beast('Soldier', 'Human Warrior'), beast('Hybrid', 'Orc Elf')]);
    const gate = field(g, 'Cryptic Gateway');
    const [elf, orc] = [field(g, 'Elf'), field(g, 'Orc')];
    const inHand = ['Sprite', 'Soldier', 'Hybrid'].map((n) => give(g, 'alice', n, 'hand'));
    const seen: string[] = [];
    const s = useIts(g, gate, { costs: { crew: [elf, orc] } }, { ...yes, ...picks((p) => { seen.push(...p.candidates); return [inHand[1]!]; }) });
    expect([seen.sort(), zone(s, inHand[1]!)]).toEqual([[inHand[1]!, inHand[2]!].sort(), 'battlefield']);
  });

  it('Indulge // Excess; Hand of Vecna; Weeping Angel', () => {
    const g = game(['Indulge // Excess', BEAR, 'Hand of Vecna', beast('Vecna', 'Zombie'), 'Weeping Angel', TITAN]);
    mana(g);
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear')];
    const s = until(attacking(g, [a, b]), 'alice', 'main2');
    mana(s);
    const excess = yard(s, 'Indulge // Excess');
    expect(tokens(settle(act(s, casts(s, excess)[0]!)), 'alice', 'Treasure').length).toBe(2);
    const held = field(g, 'Hand of Vecna');
    const vecna = field(g, 'Vecna');
    const n = hand(g);
    const on = settle(act(structuredClone(g), { ...uses(g, held).find((x) => JSON.stringify(x).length)!, targets: [[obj(a)]], autoTap: true } as never));
    expect([on.objects[held]!.attachedTo?.id, life(on, 'alice')[0]! === 20 || life(on, 'alice')[0]! === 20 - n]).toEqual([a, true]);
    const t = attacking(on, [a], these(vecna));
    expect([size(t, vecna), size(t, a)]).toEqual([[2 + n, 2 + n], [2, 2]]);
    const angel = field(g, 'Weeping Angel');
    const titan = field(g, 'Titan', 'bob');
    const u = until(blocking(g, [angel], [[titan, angel]], first), 'alice', 'main2');
    expect(zones(u, titan, angel)).toEqual(['library', 'battlefield']);
  });

  it('Lucy MacLean, Positively Armed: share', () => {
    const g = game(['Lucy MacLean, Positively Armed', free('Man', 'Sorcery', 'Create a 1/1 white Soldier creature token.')], { players: 3 });
    field(g, 'Lucy MacLean, Positively Armed');
    const n = deck(g).length;
    refused(() => say(structuredClone(g), 'Man', {}, { ...yes, ...to(alice) }));
    const s = say(g, 'Man', {}, { ...yes, ...to(carol) }).g;
    expect([['alice', 'bob', 'carol'].map((p) => tokens(s, p, 'Soldier').length), n - deck(s).length]).toEqual([[1, 0, 1], 1]);
  });

  it('Denry Klin, Editor in Chief: as he is', () => {
    const g = game(['Denry Klin, Editor in Chief', BEAR]);
    mana(g);
    const { g: s, id } = say(g, 'Denry Klin, Editor in Chief', {}, { as_enters: { kind: 'as_enters', choice: 'vigilance' } as never });
    expect([counters(s, id, 'vigilance'), has(s, id, 'vigilance')]).toEqual([2, true]);
    plus(s, id, 2);
    const { g: t, id: bear } = say(s, 'Bear');
    expect([counters(t, bear), counters(t, bear, 'vigilance'), counters(t, id)]).toEqual([2, 2, 2]);
  });

  it('Indominus Rex, Alpha: the best of each', () => {
    const g = game(['Indominus Rex, Alpha', beast('Bat', 'Bat', '{0}', { oracle_text: 'Flying, lifelink', keywords: ['Flying', 'Lifelink'] }), beast('Dog', 'Dog', '{0}', { oracle_text: 'First strike', keywords: ['First strike'] })]);
    mana(g);
    const [bat, dog] = [give(g, 'alice', 'Bat', 'hand'), give(g, 'alice', 'Dog', 'hand')];
    const n = deck(g).length;
    const { g: s, id } = say(g, 'Indominus Rex, Alpha', {}, { ...these(bat, dog), discard: { kind: 'discard', objects: [bat, dog] } as never });
    expect([Object.keys(s.objects[id]!.counters).sort(), zones(s, bat, dog), n - deck(s).length]).toEqual([['first_strike', 'flying', 'lifelink'], ['graveyard', 'graveyard'], 3]);
  });
});
