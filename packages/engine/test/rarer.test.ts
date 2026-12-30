import { describe, expect, it } from 'vitest';
import { chars, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle, vanilla } from './cedh.js';
import { cast, DISCARD, game as table_, no, onTop, pickNamed, tokens, use, yes, zone, type Kinds } from './printed.js';
import { calm, field, fight, hand, life, mana, pay, pick, play, player, size, to, until, walker, wear } from './scenes.js';

/** Still further down the list of cards by how much they are played (grammar/rarer.ts). */
const card = vanilla;
const game: typeof table_ = (names, opts) => table_([...names, SMASH, SLAY], opts);
const named = (...names: string[]): Kinds => ({ choose_objects: pickNamed(...names) });
const obj = (object: string) => ({ kind: 'object', object });
const aim = (...ids: string[]) => ({ targets: ids.map((object) => [obj(object)]) });
const at = (...ps: string[]) => ({ targets: ps.map((p) => [player(p)]) });
const zones = (g: GameState, ...ids: string[]) => ids.map((id) => zone(g, id));
const owner = (g: GameState, ...ids: string[]) => ids.map((id) => g.objects[id]!.controller);
const refused = (f: () => unknown) => expect(f).toThrow();
const has = (g: GameState, id: string, k: string) => chars(g, g.objects[id]!).keywords.some((x) => x.id === k);
const counters = (g: GameState, id: string, kind = '+1/+1') => g.objects[id]!.counters[kind] ?? 0;
const energy = (g: GameState, n: number, who = 'alice') => void ((g.players[who]!.counters ??= {}).energy = n);
const left = (g: GameState, who = 'alice') => g.players[who]!.counters?.energy ?? 0;
const COPIES: Kinds = { copy_targets: { kind: 'copy_targets' } as never };
/** How many cards more a hand has after that. */
const drew = (g: GameState, f: () => GameState, who = 'alice') => {
  const n = hand(g, who);
  return hand(f(), who) - n;
};
const SMASH = card('Smash', 'Instant', '{0}', 'Destroy target artifact.');
const SLAY = card('Slay', 'Instant', '{0}', 'Destroy target creature.');
/** The one spell on the stack. */
const spellOn = (g: GameState) => (g.stack[0] as { object: string }).object;
const enters = (more: object): Kinds => ({ as_enters: { kind: 'as_enters', ...more } as never });
/** The spell, cast this way, and everything that follows. */
const say = (g: GameState, name: string, more: object = {}, replies: Kinds = {}, from = 'hand', who = 'alice') => {
  const id = give(g, who, name, from as never);
  return { g: settle(act(g, { type: 'cast', player: who, object: id, ...more } as Action), { ...COPIES, ...replies }), id };
};
/** Its next chapter, as this player's main phase begins. */
const chapter = (g: GameState, name: string, n: number, replies: Kinds = {}) => {
  const id = field(g, name);
  g.objects[id]!.counters.lore = n - 1;
  return { g: until(until(g, 'bob', 'main1', replies), 'alice', 'main1', replies), id };
};
/** Killed, by whoever may act. */
const dies = (g: GameState, id: string, replies: Kinds = {}) => say(g, 'Slay', aim(id), replies, 'hand', g.priority!).g;
const attack = (g: GameState, attacks: [string, object][], blocks: [string, string][] = [], replies: Kinds = {}) => fight(g, attacks, blocks, { ...DISCARD, ...replies });

describe('whose it is', () => {
  it('enters under an opponent’s control: Xantcha, Abby, Captive Audience (CR 110.2, 800.4a)', () => {
    const greeter = card('Greeter', 'Creature — Human', '{0}', 'Whenever another creature you control enters, you gain 1 life.');
    let g = game(['Xantcha, Sleeper Agent', 'Captive Audience', 'Abby, Merciless Soldier', greeter], { players: 3 });
    for (const p of ['alice', 'bob', 'carol']) field(g, 'Greeter', p);
    mana(g);
    const x = say(g, 'Xantcha, Sleeper Agent', {}, enters({ choice: 'carol' }));
    g = x.g;
    expect([...owner(g, x.id), ...life(g, 'alice', 'bob', 'carol')]).toEqual(['carol', 20, 20, 21]);
    refused(() => say(g, 'Captive Audience', {}, enters({ choice: 'alice' })));
    // She must attack, and can't attack her owner.
    let c = settle(g, calm, (s) => s.active === 'carol' && s.pending?.kind === 'declare_attackers');
    const go = (target: object[]) => act(c, { type: 'choose', player: 'carol', answer: { kind: 'declare_attackers', attacks: target.map((t) => ({ attacker: x.id, target: t })) } } as Action);
    refused(() => go([]));
    refused(() => go([player('alice')]));
    expect(go([player('bob')]).combat).toBeTruthy();
    // Nothing gave carol control of her: she goes when carol does.
    c = settle(act(g, { type: 'concede', player: 'carol' } as Action), calm, (s) => !s.pending && !s.stack.length);
    expect(zone(c, x.id)).toBe('exile');
    mana(g);
    const abby = say(g, 'Abby, Merciless Soldier', { autoTap: true }, enters({ choice: 'bob' }));
    expect([...owner(abby.g, abby.id), tokens(abby.g, 'alice', 'Cordyceps').length]).toEqual(['bob', 3]);
  });

  it('Confusion in the Ranks: the one whose permanent entered chooses, of another’s (CR 601.2c)', () => {
    let g = game(['Confusion in the Ranks'], { players: 3 });
    field(g, 'Confusion in the Ranks', 'carol');
    const [ogre, rock, mine] = [field(g, 'Ogre', 'bob'), field(g, 'Rock', 'bob'), field(g, 'Giant')];
    mana(g);
    let asked = '';
    const choose = (id: string): Kinds => ({ trigger_targets: (p) => ((asked = p.player as string), { kind: 'trigger_targets', targets: [[obj(id)]] } as never) });
    const other = field(g, 'Ogre', 'bob');
    refused(() => say(g, 'Cat', {}, choose(rock)));
    refused(() => say(g, 'Cat', {}, choose(mine)));
    const r = say(g, 'Cat', {}, choose(ogre));
    expect(owner(r.g, other)).toEqual(['bob']);
    g = r.g;
    expect([asked, ...owner(g, r.id, ogre)]).toEqual(['alice', 'bob', 'alice']);
  });

  it('Role Reversal: a permanent type, and kindred isn’t one (CR 110.4)', () => {
    let g = game(['Role Reversal', card('Totem', 'Kindred Artifact — Elf', '{1}'), card('Song', 'Kindred Enchantment — Elf', '{1}')]);
    const [totem, song, rock] = [field(g, 'Totem'), field(g, 'Song', 'bob'), field(g, 'Rock', 'bob')];
    mana(g);
    refused(() => say(g, 'Role Reversal', { targets: [[obj(totem), obj(song)]] }));
    g = say(g, 'Role Reversal', { targets: [[obj(totem), obj(rock)]] }).g;
    expect(owner(g, totem, rock)).toEqual(['bob', 'alice']);
  });

  it('Call for Aid: that player’s creatures, not to attack them with, nor to sacrifice', () => {
    let g = game(['Call for Aid'], { players: 3 });
    const [ogre, cat] = [field(g, 'Ogre', 'bob'), field(g, 'Cat', 'carol')];
    g.objects[ogre]!.tapped = true;
    mana(g);
    g = say(g, 'Call for Aid', at('bob')).g;
    expect([...owner(g, ogre, cat), g.objects[ogre]!.tapped, has(g, ogre, 'haste')]).toEqual(['alice', 'carol', false, true]);
    expect(zone(say(g, 'Edict').g, ogre)).toBe('battlefield');
    refused(() => attack(g, [[ogre, player('bob')]]));
    const after = attack(g, [[ogre, player('carol')]]);
    expect(life(after, 'bob', 'carol')).toEqual([20, 17]);
    expect(owner(until(after, 'bob', 'main1'), ogre)).toEqual(['bob']);
  });

  it('Discerning Financier; Wild Dogs and Ghazbán Ogre to the most life; Loxodon Peacekeeper to the least, by your choice of a tie', () => {
    let g = game(['Discerning Financier', 'Wild Dogs', 'Ghazbán Ogre', 'Loxodon Peacekeeper'], { players: 3 });
    const banker = field(g, 'Discerning Financier');
    g = say(g, 'Treasure Maker').g;
    const [gold] = tokens(g, 'alice', 'Treasure');
    mana(g);
    const n = hand(g);
    const paid = settle(use(g, 'alice', banker, /another player/, aim(gold!)), { choose_option: { kind: 'choose_option', choice: g.players.carol!.name } as never });
    expect([...owner(paid, gold!), hand(paid)]).toEqual(['carol', n + 1]);

    g = game(['Wild Dogs', 'Loxodon Peacekeeper'], { players: 3 });
    const [dogs, elephant] = [field(g, 'Wild Dogs'), field(g, 'Loxodon Peacekeeper')];
    g.players.bob!.life = 25;
    let asked: string[] = [];
    const ask: Kinds = { choose_option: (p) => ((asked = (p as unknown as { options: string[] }).options), { kind: 'choose_option', choice: asked[1]! }) };
    const later = until(until(g, 'bob', 'main1'), 'alice', 'main1', ask);
    expect([...owner(later, dogs), asked.length]).toEqual(['bob', 2]);
    expect(owner(later, elephant)[0]).not.toBe('bob');
    g.players.alice!.life = 25;
    expect(owner(until(until(g, 'bob', 'main1'), 'alice', 'main1', ask), dogs)).toEqual(['alice']);
  });

  it('Slicer: in that player’s hands for the turn, or else a car (CR 701.28a)', () => {
    let g = game(['Slicer, Hired Muscle // Slicer, High-Speed Antagonist'], { players: 3 });
    const slicer = field(g, 'Slicer, Hired Muscle // Slicer, High-Speed Antagonist');
    g.objects[slicer]!.tapped = true;
    const sent: Kinds = { ...yes, declare_attackers: (p) => ({ kind: 'declare_attackers', attacks: (p as { player: string }).player === 'bob' ? [{ attacker: slicer, target: player('carol') }] : [] }) as never };
    const theirs = until(g, 'bob', 'main1', yes);
    expect([...owner(theirs, slicer), theirs.objects[slicer]!.tapped, theirs.objects[slicer]!.goadedBy]).toEqual(['bob', false, ['alice']]);
    expect(zone(say(theirs, 'Edict', {}, {}, 'hand', 'bob').g, slicer)).toBe('battlefield');
    const after = until(theirs, 'carol', 'main1', { ...sent, ...no });
    expect([...owner(after, slicer), ...life(after, 'alice', 'carol')]).toEqual(['alice', 20, 14]);
    const kept = until(g, 'bob', 'main1', no);
    expect([...owner(kept, slicer), kept.objects[slicer]!.face]).toEqual(['alice', 1]);
  });

  it('Kid gloves for the spells of others: Hive Mind (CR 707.10)', () => {
    let g = game(['Hive Mind'], { players: 3 });
    field(g, 'Hive Mind', 'bob');
    const before = ['alice', 'bob', 'carol'].map((p) => hand(g, p));
    g = say(g, 'Free Draw').g;
    expect(['alice', 'bob', 'carol'].map((p, i) => hand(g, p) - before[i]!)).toEqual([1, 1, 1]);
  });
});

describe('what a player may ignore, or has to do', () => {
  it('Leonin Arbiter: {2}, and for that player it isn’t there this turn (CR 116.2d)', () => {
    const seek = card('Seek', 'Sorcery', '{0}', 'Search your library for a land card, put it into your hand, then shuffle.');
    let g = game(['Leonin Arbiter', seek, card('Theirs', 'Sorcery', '{0}', 'Target player searches their library for a land card, puts it into their hand, then shuffles.'), card('Hush', 'Artifact', '{2}', "Activated abilities of creatures can't be activated.")], { players: 3 });
    const cat = field(g, 'Leonin Arbiter', 'bob');
    field(g, 'Hush');
    const find: Kinds = { search: (p) => ({ kind: 'search', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) as never };
    const seek_ = (s: GameState) => drew(s, () => say(s, 'Seek', {}, find).g);
    expect(seek_(g)).toBe(0);
    mana(g, 'alice', 1);
    const special = legalActions(g, 'alice').find((a) => a.type === 'activate' && (a as { object: string }).object === cat)!;
    g = act(g, special);
    expect([g.stack.length, Object.values(g.players.alice!.pool).reduce((a, b) => a + b, 0)]).toEqual([0, 4]);
    expect(seek_(g)).toBe(1);
    // For nobody else, and for this turn only.
    expect(drew(g, () => say(g, 'Theirs', at('bob'), find).g, 'bob')).toBe(0);
    expect(seek_(until(until(g, 'bob', 'main1'), 'alice', 'main1'))).toBe(0);
  });

  it('Volrath’s Curse: a permanent, or three cards for Lost in Thought, and the creature is free for the turn', () => {
    let g = game(["Volrath's Curse", 'Lost in Thought']);
    const ogre = field(g, 'Ogre', 'bob');
    const rock = field(g, 'Rock', 'bob');
    const curse = wear(g, "Volrath's Curse", ogre);
    g = until(g, 'bob', 'main1');
    refused(() => attack(g, [[ogre, player('alice')]]));
    expect(legalActions(g, 'alice').some((a) => a.type === 'activate' && (a as { object: string }).object === curse && /ignore/.test(JSON.stringify(a)))).toBe(false);
    const free = use(g, 'bob', curse, /ignore/, { costs: { sacrifice: [rock] } });
    expect([free.stack.length, zone(free, rock)]).toEqual([0, 'graveyard']);
    expect(life(attack(free, [[ogre, player('alice')]]), 'alice')).toEqual([17]);
    const next = until(until(free, 'alice', 'main1'), 'bob', 'main1');
    refused(() => attack(next, [[ogre, player('alice')]]));
  });

  it('Galactus attacks an opponent with the most life, but for the Surfer (CR 508.1d)', () => {
    let g = game(['Galactus, Devourer of Worlds', card("Silver Surfer, Galactus's Herald", 'Creature')], { players: 3 });
    const g1 = field(g, 'Galactus, Devourer of Worlds');
    g.players.alice!.life = 50;
    g.players.bob!.life = 15;
    refused(() => attack(g, []));
    refused(() => attack(g, [[g1, player('bob')]]));
    expect(life(attack(g, [[g1, player('carol')]], [], yes), 'bob')).toEqual([15]);
    field(g, "Silver Surfer, Galactus's Herald");
    expect(life(attack(g, []), 'bob', 'carol')).toEqual([15, 20]);
  });

  it('The Akroan War, chapter II: whatever comes along meanwhile too (CR 611.2c)', () => {
    let g = game(['The Akroan War']);
    const war = field(g, 'The Akroan War');
    g.objects[war]!.counters.lore = 1;
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1');
    const late = field(g, 'Cat', 'bob');
    g = until(g, 'bob', 'main1');
    refused(() => attack(g, []));
    expect(life(attack(g, [[late, player('alice')]]), 'alice')).toEqual([19]);
  });

  it('Secret of Bloodbending: their next combat phase, or their next turn (CR 723.1)', () => {
    let g = game(['Secret of Bloodbending']);
    const cat = field(g, 'Cat', 'bob');
    field(g, 'Ogre');
    mana(g);
    const short = say(g, 'Secret of Bloodbending', at('bob'));
    expect(zone(short.g, short.id)).toBe('exile');
    let s = until(short.g, 'bob', 'main1');
    expect(s.controlled).toBeUndefined();
    s = settle(s, calm, (x) => x.pending?.kind === 'declare_attackers');
    expect(s.controlled).toMatchObject({ player: 'bob', by: 'alice' });
    s = act(s, { type: 'choose', player: s.pending!.player, answer: { kind: 'declare_attackers', attacks: [{ attacker: cat, target: player('alice') }] } } as Action);
    s = settle(s, calm, (x) => x.step === 'main2');
    expect(s.controlled).toBeUndefined();
    // (No second one.)
    s = until(until(s, 'alice', 'main1'), 'bob', 'main1');
    expect(settle(s, calm, (x) => x.pending?.kind === 'declare_attackers' || x.active === 'alice').controlled).toBeUndefined();
    const long = say(g, 'Secret of Bloodbending', { ...at('bob'), extras: ['additional'] });
    expect(until(long.g, 'bob', 'main1').controlled).toMatchObject({ player: 'bob', by: 'alice' });
  });

  it('Witch-king: one with the least power of theirs', () => {
    let g = game(['Witch-king, Bringer of Ruin']);
    const king = field(g, 'Witch-king, Bringer of Ruin');
    const [cat, ogre] = [field(g, 'Cat', 'bob'), field(g, 'Ogre', 'bob')];
    field(g, 'Elf');
    const second = field(g, 'Elf', 'bob');
    const gives = (id: string): Kinds => ({ sacrifice: { kind: 'sacrifice', objects: [id] } as never });
    refused(() => attack(g, [[king, player('bob')]], [], gives(ogre)));
    g = attack(g, [[king, player('bob')]], [], gives(cat));
    expect(zones(g, cat, ogre, second)).toEqual(['graveyard', 'battlefield', 'battlefield']);
  });
});

describe('the least and the most', () => {
  it('Porphyry Nodes, Purging Scythe, Wretched Banquet', () => {
    let g = game(['Porphyry Nodes', 'Purging Scythe', 'Wretched Banquet']);
    const [cat, elf, ogre] = [field(g, 'Cat'), field(g, 'Elf', 'bob'), field(g, 'Ogre', 'bob')];
    mana(g);
    expect(zone(say(g, 'Wretched Banquet', aim(ogre)).g, ogre)).toBe('battlefield');
    expect(zone(say(g, 'Wretched Banquet', aim(elf)).g, elf)).toBe('graveyard');
    field(g, 'Porphyry Nodes');
    const h = until(until(g, 'bob', 'main1'), 'alice', 'main1', named('Elf'));
    expect(zones(h, cat, elf, ogre)).toEqual(['battlefield', 'graveyard', 'battlefield']);
    g = game(['Purging Scythe']);
    const [small, big] = [field(g, 'Cat'), field(g, 'Ogre', 'bob')];
    field(g, 'Purging Scythe');
    g = until(until(g, 'bob', 'main1'), 'alice', 'main1');
    expect(zones(g, small, big)).toEqual(['graveyard', 'battlefield']);
  });

  it('Repay in Kind; Celestial Convergence, won or drawn (CR 104.4b)', () => {
    let g = game(['Repay in Kind', 'Celestial Convergence'], { players: 3 });
    g.players.bob!.life = 3;
    mana(g);
    expect(life(say(g, 'Repay in Kind').g, 'alice', 'bob', 'carol')).toEqual([3, 3, 3]);
    const omen = field(g, 'Celestial Convergence');
    g.objects[omen]!.counters.omen = 2;
    let h = until(until(g, 'bob', 'main1'), 'alice', 'main1');
    expect(h.over).toBeFalsy();
    const last = (x: GameState) => settle(until(x, 'bob', 'main1'), calm, (s) => Boolean(s.over) || (s.active === 'alice' && s.step === 'main1'));
    const drawn = last(h);
    expect([drawn.over, drawn.winner ?? null]).toEqual([true, null]);
    h = until(until(g, 'bob', 'main1'), 'alice', 'main1');
    h.players.carol!.life = 30;
    expect(last(h).winner).toBe('carol');
  });

  it('Fraying Omnipotence, half of each thing rounded up; Split the Party; Tectonic Split', () => {
    let g = game(['Fraying Omnipotence', 'Split the Party', 'Tectonic Split']);
    g.players.bob!.life = 7;
    const mine = [field(g, 'Cat'), field(g, 'Ogre'), field(g, 'Giant')];
    for (const p of ['alice', 'bob']) g.zones.hand[p] = [];
    for (let i = 0; i < 3; i++) give(g, 'bob', 'Rock', 'hand');
    mana(g);
    const h = say(g, 'Fraying Omnipotence', {}, { discard: (p, s) => ({ kind: 'discard', objects: s.zones.hand[p.player as string]!.slice(0, (p as { count: number }).count) }) as never, sacrifice: (p) => ({ kind: 'sacrifice', objects: (p as { candidates: string[] }).candidates.slice(0, (p as { count: number }).count) }) as never }).g;
    expect([...life(h, 'alice', 'bob'), hand(h, 'bob'), mine.filter((x) => zone(h, x) === 'graveyard').length]).toEqual([10, 3, 1, 2]);
    const theirs = ['Cat', 'Ogre', 'Giant'].map((n) => field(g, n, 'bob'));
    const back = say(g, 'Split the Party', at('bob'), named('Cat', 'Giant')).g;
    expect(zones(back, ...theirs)).toEqual(['hand', 'battlefield', 'hand']);
    const lands = [1, 2, 3].map(() => field(g, 'Forest'));
    refused(() => say(g, 'Tectonic Split', { costs: { sacrifice: [lands[0]!] } }));
    const split = say(g, 'Tectonic Split', { costs: { sacrifice: lands.slice(0, 2) } });
    expect([...zones(split.g, ...lands), zone(split.g, split.id)]).toEqual(['graveyard', 'graveyard', 'battlefield', 'battlefield']);
  });

  it('Fall of the First Civilization: three each, and the rest destroyed at once', () => {
    let g = game(['Fall of the First Civilization']);
    const mine = ['Cat', 'Ogre', 'Giant', 'Rock'].map((n) => field(g, n));
    const theirs = ['Cat', 'Ogre'].map((n) => field(g, n, 'bob'));
    const land = field(g, 'Forest');
    const keep: Kinds = { choose_objects: (p, s) => (p.player === 'alice' ? (pickNamed('Ogre', 'Giant', 'Rock') as (a: unknown, b: unknown) => never)(p, s) : ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, (p as { min: number }).min) } as never)) };
    g = chapter(g, 'Fall of the First Civilization', 3, keep).g;
    expect(zones(g, ...mine, ...theirs, land)).toEqual(['graveyard', 'battlefield', 'battlefield', 'battlefield', 'battlefield', 'battlefield', 'battlefield']);
  });
});

describe('energy, evidence and what they buy', () => {
  it('Aether Spike: {1} for each {E} paid', () => {
    let g = game(['Aether Spike'], { players: 2 });
    mana(g);
    g = act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Costly', 'hand') } as Action);
    const costly = spellOn(g);
    const spike = (x: number, theirs: boolean) => say(g, 'Aether Spike', aim(costly), { pay: (p) => ((p as { x?: object }).x ? { kind: 'pay', pay: x > 0, x } : { kind: 'pay', pay: theirs }) as never }).g;
    let r = spike(2, false);
    expect([...life(r, 'alice'), left(r)]).toEqual([20, 0]);
    const cost = (s: GameState) => Object.values(s.players.alice!.pool).reduce((a, b) => a + b, 0);
    const none = spike(0, false);
    expect([...life(none, 'alice'), left(none)]).toEqual([25, 2]);
    r = spike(1, true);
    expect([...life(r, 'alice'), left(r), cost(none) - cost(r)]).toEqual([25, 1, 1]);
  });

  it('Behemoth of Vault 0: as much {E} as its mana value; Suppression Ray: only what it tapped', () => {
    let g = game(['Behemoth of Vault 0', 'Suppression Ray // Orderly Plaza']);
    const [beast, big] = [field(g, 'Behemoth of Vault 0'), field(g, 'Big Rock', 'bob')];
    energy(g, 4);
    expect(zone(dies(g, beast, { ...to(obj(big)), ...pay(true) }), big)).toBe('battlefield');
    energy(g, 6);
    const r = dies(g, beast, { ...to(obj(big)), ...pay(true) });
    expect([zone(r, big), left(r)]).toEqual(['graveyard', 1]);

    g = game(['Suppression Ray // Orderly Plaza']);
    const [ogre, cat, giant] = [field(g, 'Ogre', 'bob'), field(g, 'Cat', 'bob'), field(g, 'Giant', 'bob')];
    g.objects[cat]!.tapped = true;
    energy(g, 3);
    mana(g);
    let offered: string[] = [];
    const h = say(g, 'Suppression Ray // Orderly Plaza', at('bob'), { pay: { kind: 'pay', pay: true, x: 1 } as never, choose_objects: (p) => ((offered = (p as { candidates: string[] }).candidates), { kind: 'choose_objects', objects: [giant] }) }).g;
    expect(offered.sort()).toEqual([ogre, giant].sort());
    expect([ogre, cat, giant].map((x) => [h.objects[x]!.tapped, counters(h, x, 'stun')])).toEqual([[true, 0], [true, 0], [true, 1]]);
  });

  it('evidence as something resolves: enough of it, and cards say when it was (CR 701.59)', () => {
    let g = game(['Sample Collector', 'Izoni, Center of the Web', 'Evidence Examiner', 'Surveillance Monitor', 'Lamplight Phoenix']);
    const troll = field(g, 'Sample Collector');
    const cat = field(g, 'Cat');
    field(g, 'Surveillance Monitor');
    const yard = ['Shock', 'Shock', 'Shock', 'Insight'].map((n) => give(g, 'alice', n, 'graveyard'));
    const two: Kinds = { choose_objects: [{ kind: 'choose_objects', objects: yard.slice(0, 2) } as never, { kind: 'choose_objects', objects: [yard[2]!] } as never] };
    refused(() => attack(g, [[troll, player('bob')]], [], { ...yes, ...to(obj(cat)), choose_objects: { kind: 'choose_objects', objects: [] } }));
    // Two Shocks aren't enough: one more.
    let r = attack(g, [[troll, player('bob')]], [], { ...yes, ...to(obj(cat)), ...two });
    expect([counters(r, cat), ...zones(r, ...yard), tokens(r, 'alice', 'Thopter').length]).toEqual([1, 'exile', 'exile', 'exile', 'graveyard', 1]);
    r = attack(g, [[troll, player('bob')]], [], no);
    expect([counters(r, cat), zone(r, yard[0]!)]).toEqual([0, 'graveyard']);
    // Without enough of it there is nothing to say yes to.
    g.zones.graveyard.alice = yard.slice(0, 1);
    expect(counters(attack(g, [[troll, player('bob')]], [], { ...yes, ...to(obj(cat)) }), cat)).toBe(0);

    g = game(['Lamplight Phoenix']);
    const bird = field(g, 'Lamplight Phoenix');
    const giant = give(g, 'alice', 'Giant', 'graveyard');
    r = dies(g, bird, { ...yes, ...named('Giant') });
    expect([...zones(r, bird, giant), r.objects[bird]!.tapped]).toEqual(['battlefield', 'exile', true]);
    // It pays for itself with nothing: it is exiled first.
    g.zones.graveyard.alice = [];
    expect(zone(dies(g, bird, yes), bird)).toBe('graveyard');
  });

  it('Incinerator of the Guilty, for any X; Memory Vampire; Deadly Cover-Up', () => {
    let g = game(['Incinerator of the Guilty', 'Memory Vampire', 'Deadly Cover-Up']);
    const dragon = field(g, 'Incinerator of the Guilty');
    const [ogre, big, mine] = [field(g, 'Ogre', 'bob'), field(g, 'Giant', 'bob'), field(g, 'Cat')];
    give(g, 'alice', 'Giant', 'graveyard');
    let most = 0;
    const x = (n: number): Kinds => ({ ...yes, choose_option: (p) => ((most = Math.max(...(p as unknown as { options: string[] }).options.map(Number))), { kind: 'choose_option', choice: String(n) }) as never, ...named('Giant') });
    const r = attack(g, [[dragon, player('bob')]], [], x(3));
    expect([most, ...zones(r, ogre, big, mine), r.objects[big]!.damage]).toEqual([5, 'graveyard', 'battlefield', 'battlefield', 3]);

    g = game(['Memory Vampire']);
    const vampire = field(g, 'Memory Vampire');
    const top = onTop(g, 'bob', 'Giant', 'Cat', 'Rock', 'Rock', 'Rock');
    give(g, 'alice', 'Big Rock', 'graveyard');
    give(g, 'alice', 'Big Rock', 'graveyard');
    const milled = attack(g, [[vampire, player('bob')]], [], {
      ...yes,
      trigger_targets: [{ kind: 'trigger_targets', targets: [[player('bob')]] } as never, { kind: 'trigger_targets', targets: [[obj(top[0]!)]] } as never],
      choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates }) as never,
    });
    expect([zone(milled, top[0]!), ...owner(milled, top[0]!), zone(milled, top[1]!)]).toEqual(['battlefield', 'alice', 'graveyard']);

    g = game(['Deadly Cover-Up']);
    const [a, b_] = [field(g, 'Ogre'), field(g, 'Cat', 'bob')];
    const [dead, held, deep] = [give(g, 'bob', 'Rock', 'graveyard'), give(g, 'bob', 'Rock', 'hand'), give(g, 'bob', 'Rock', 'library')];
    const giant = give(g, 'alice', 'Giant', 'graveyard');
    const bolt = give(g, 'alice', 'Big Rock', 'graveyard');
    mana(g);
    const n = hand(g, 'bob');
    const all: Kinds = { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.filter((c) => [dead, held, deep].includes(c)).slice(0, (p as { max: number }).max) }) as never, search: (p) => ({ kind: 'search', objects: (p as { candidates: string[] }).candidates }) as never };
    const plain = say(g, 'Deadly Cover-Up').g;
    expect(zones(plain, a, b_, dead)).toEqual(['graveyard', 'graveyard', 'graveyard']);
    const full = say(g, 'Deadly Cover-Up', { extras: ['collect_evidence'], costs: { exile: [giant, bolt] } }, all).g;
    expect([...zones(full, a, b_, dead, held, deep), hand(full, 'bob')]).toEqual(['graveyard', 'graveyard', 'exile', 'exile', 'exile', n]);
  });
});

describe('cards from here to there', () => {
  it('Gerrard’s Hourglass Pendant, Second Sunrise, Gerrard: what died this turn, from the battlefield', () => {
    let g = game(["Gerrard's Hourglass Pendant", 'Second Sunrise', 'Gerrard, Weatherlight Hero']);
    const old = give(g, 'alice', 'Giant', 'graveyard');
    const glass = field(g, "Gerrard's Hourglass Pendant");
    const [cat, rock, theirs] = [field(g, 'Cat'), field(g, 'Rock'), field(g, 'Ogre', 'bob')];
    const discarded = give(g, 'alice', 'Ogre', 'hand');
    g = act(g, { type: 'manual', player: 'alice', op: { kind: 'move', object: discarded, to: 'graveyard' } } as never as Action);
    for (const x of [cat, theirs]) g = dies(g, x);
    g = say(g, 'Smash', aim(rock)).g;
    mana(g);
    const back = settle(use(g, 'alice', glass, /Return/));
    expect([...zones(back, cat, theirs, old, discarded, glass), back.objects[cat]!.tapped]).toEqual(['battlefield', 'graveyard', 'graveyard', 'graveyard', 'exile', true]);
    const all = say(g, 'Second Sunrise').g;
    expect([...zones(all, cat, theirs, old, discarded), ...owner(all, theirs), all.objects[cat]!.tapped]).toEqual(['battlefield', 'battlefield', 'graveyard', 'graveyard', 'bob', false]);
    const hero = field(g, 'Gerrard, Weatherlight Hero');
    const last = dies(g, hero);
    expect(zones(last, hero, cat, theirs)).toEqual(['exile', 'battlefield', 'graveyard']);
  });

  it('Saffi: that creature, if it was put into your graveyard', () => {
    let g = game(['Saffi Eriksdotter']);
    const [saffi, ogre, theirs] = [field(g, 'Saffi Eriksdotter'), field(g, 'Ogre'), field(g, 'Ogre', 'bob')];
    let r = settle(use(g, 'alice', saffi, /graveyard this turn/, aim(ogre)));
    r = dies(r, ogre);
    expect(zones(r, saffi, ogre)).toEqual(['graveyard', 'battlefield']);
    expect(zone(dies(r, ogre), ogre)).toBe('graveyard');
    r = settle(use(g, 'alice', saffi, /graveyard this turn/, aim(theirs)));
    expect(zone(dies(r, theirs), theirs)).toBe('graveyard');
    expect(zone(until(until(settle(use(g, 'alice', saffi, /graveyard this turn/, aim(ogre))), 'bob', 'main1'), 'alice', 'main1'), ogre)).toBe('battlefield');
  });

  it('Blood for Bones, Body Launderer, Anzrag’s Rampage', () => {
    let g = game(['Blood for Bones', 'Body Launderer', "Anzrag's Rampage"]);
    const [cat, giant, ogre] = [field(g, 'Cat'), give(g, 'alice', 'Giant', 'graveyard'), give(g, 'alice', 'Ogre', 'graveyard')];
    mana(g);
    const r = say(g, 'Blood for Bones', { costs: { sacrifice: [cat] } }, { choose_objects: [{ kind: 'choose_objects', objects: [giant] } as never, { kind: 'choose_objects', objects: [ogre] } as never] });
    expect(zones(r.g, cat, giant, ogre)).toEqual(['graveyard', 'battlefield', 'hand']);

    const boss = field(g, 'Body Launderer');
    const power3 = [...size(g, boss)][0]!;
    expect(power3).toBeLessThan(5);
    give(g, 'alice', 'Cat', 'graveyard');
    refused(() => dies(g, boss, to(obj(giant))));
    expect(zone(dies(g, boss, to(obj(ogre))), ogre)).toBe('battlefield');

    g = game(["Anzrag's Rampage"]);
    const [mine, a, b_] = [field(g, 'Rock'), field(g, 'Rock', 'bob'), field(g, 'Big Rock', 'bob')];
    const top = onTop(g, 'alice', 'Giant', 'Shock', 'Ogre');
    mana(g);
    g = say(g, "Anzrag's Rampage", {}, named('Giant')).g;
    expect([...zones(g, mine, a, b_, ...top), has(g, top[0]!, 'haste')]).toEqual(['battlefield', 'graveyard', 'graveyard', 'battlefield', 'exile', 'library', true]);
    expect(zone(until(g, 'bob', 'main1'), top[0]!)).toBe('hand');
  });

  it('Search for Blex, Greenhouse, Endless Detour', () => {
    let g = game(['Blex, Vexing Pest // Search for Blex', 'Greenhouse // Rickety Gazebo', 'Endless Detour']);
    mana(g);
    let top = onTop(g, 'alice', 'Giant', 'Shock', 'Ogre', 'Cat', 'Rock');
    const r = say(g, 'Blex, Vexing Pest // Search for Blex', { face: 1 }, named('Giant', 'Cat')).g;
    expect([...zones(r, ...top), ...life(r, 'alice')]).toEqual(['hand', 'graveyard', 'graveyard', 'hand', 'graveyard', 14]);
    g = game(['Greenhouse // Rickety Gazebo', 'Endless Detour']);
    const room = field(g, 'Greenhouse // Rickety Gazebo');
    g.objects[room]!.unlocked = [true, false];
    top = onTop(g, 'alice', 'Giant', 'Shock', 'Ogre', 'Cat', 'Rock');
    mana(g);
    const open = legalActions(g, 'alice').find((a) => a.type === 'unlock')!;
    const h = settle(act(g, open), named('Giant', 'Cat'));
    expect(zones(h, ...top)).toEqual(['hand', 'graveyard', 'graveyard', 'hand', 'library']);
    const [land, buried, ogre] = [field(g, 'Forest', 'bob'), give(g, 'bob', 'Shock', 'graveyard'), field(g, 'Ogre', 'bob')];
    refused(() => say(g, 'Endless Detour', aim(land)));
    let asked = '';
    const bottom: Kinds = { choose_option: (p) => ((asked = p.player as string), { kind: 'choose_option', choice: (p as unknown as { options: string[] }).options.find((o) => /bottom/i.test(o))! }) as never };
    const put = say(g, 'Endless Detour', aim(buried), bottom).g;
    expect([put.zones.library.bob!.at(-1), asked]).toEqual([buried, 'bob']);
    expect(zone(say(g, 'Endless Detour', aim(ogre), bottom).g, ogre)).toBe('library');
  });

  it('Rootweaver Druid: one of theirs for you', () => {
    let g = game(['Rootweaver Druid'], { players: 3 });
    mana(g);
    const find: Kinds = {
      may: (p) => ({ kind: 'may', yes: p.player === 'bob' }) as never,
      search: (p) => ({ kind: 'search', objects: (p as { candidates: string[] }).candidates.slice(0, 3) }) as never,
      choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) as never,
    };
    for (let i = 0; i < 3; i++) give(g, 'bob', 'Forest', 'library');
    const were = new Set(g.zones.battlefield);
    g = say(g, 'Rootweaver Druid', {}, find).g;
    const got = g.zones.battlefield.filter((x) => !were.has(x) && /Forest|Mountain|Island/.test(g.cards[g.objects[x]!.card]!.name));
    expect([got.length, got.filter((x) => g.objects[x]!.controller === 'alice').length, got.every((x) => g.objects[x]!.tapped && g.objects[x]!.owner === 'bob')]).toEqual([3, 1, true]);
  });

  it('Protection Racket and Sin Prodder: what the others would rather pay', () => {
    let g = game(['Protection Racket', 'Sin Prodder'], { players: 3 });
    field(g, 'Protection Racket');
    let top = onTop(g, 'alice', 'Ogre', 'Giant', 'Cat');
    let r = until(until(g, 'carol', 'main1'), 'alice', 'main1', { may: (p) => ({ kind: 'may', yes: p.player === 'bob' }) as never, pay: (p) => ({ kind: 'pay', pay: p.player === 'bob' }) as never });
    expect([...zones(r, top[0]!, top[1]!), ...life(r, 'bob', 'carol')]).toEqual(['exile', 'hand', 17, 20]);
    g = game(['Sin Prodder'], { players: 3 });
    field(g, 'Sin Prodder');
    top = onTop(g, 'alice', 'Ogre', 'Giant');
    const asked: string[] = [];
    r = until(until(g, 'carol', 'main1'), 'alice', 'main1', { may: (p) => (asked.push(p.player as string), { kind: 'may', yes: true }) as never });
    expect([zone(r, top[0]!), ...life(r, 'bob', 'carol'), asked]).toEqual(['graveyard', 17, 20, ['bob']]);
    r = until(until(g, 'carol', 'main1'), 'alice', 'main1', no);
    expect([zone(r, top[0]!), ...life(r, 'bob', 'carol')]).toEqual(['hand', 20, 20]);
  });

  it('Soulfire Eruption: a card for each, and the cards to play till the end of your next turn', () => {
    let g = game(['Soulfire Eruption']);
    const ogre = field(g, 'Ogre', 'bob');
    const top = onTop(g, 'alice', 'Cat', 'Giant', 'Shock');
    mana(g);
    g = say(g, 'Soulfire Eruption', { targets: [[player('bob'), obj(ogre)]] }).g;
    expect([...life(g, 'bob'), ...zones(g, ogre, ...top)]).toEqual([19, 'graveyard', 'exile', 'exile', 'library']);
    const later = until(until(g, 'bob', 'main1'), 'alice', 'main1');
    mana(later);
    expect(zone(settle(act(later, { type: 'cast', player: 'alice', object: top[1]! } as Action)), top[1]!)).toBe('battlefield');
  });
});

describe('copies and tokens', () => {
  it('The Mimeoplasm: the one, with counters for the other (CR 614.12, 707.5)', () => {
    let g = game(['The Mimeoplasm']);
    const [cat, giant] = [give(g, 'alice', 'Cat', 'graveyard'), give(g, 'bob', 'Giant', 'graveyard')];
    mana(g);
    const two: Kinds = { as_enters: [{ kind: 'as_enters', copy: cat } as never, { kind: 'as_enters', copy: giant } as never] };
    let r = say(g, 'The Mimeoplasm', {}, two);
    expect([...size(r.g, r.id), counters(r.g, r.id), ...zones(r.g, cat, giant)]).toEqual([6, 6, 5, 'exile', 'exile']);
    r = say(g, 'The Mimeoplasm', {}, enters({ copy: null }));
    expect([...zones(r.g, r.id, cat, giant)]).toEqual(['graveyard', 'graveyard', 'graveyard']);
    g.zones.graveyard.bob = [];
    r = say(g, 'The Mimeoplasm');
    expect(zones(r.g, r.id, cat)).toEqual(['graveyard', 'graveyard']);
  });

  it('Red Sun’s Twilight: copies of what it destroyed, tokens too; Battle for Bretagard; Aeve', () => {
    let g = game(["Red Sun's Twilight", 'Battle for Bretagard', 'Aeve, Progenitor Ooze'], { players: 2 });
    const [rock, big] = [field(g, 'Rock', 'bob'), field(g, 'Big Rock', 'bob')];
    mana(g);
    let r = say(g, "Red Sun's Twilight", { x: 4, targets: [[obj(rock), obj(big)]] }).g;
    expect([...zones(r, rock, big), tokens(r, 'alice', 'Rock').length]).toEqual(['graveyard', 'graveyard', 0]);
    r = say(g, "Red Sun's Twilight", { x: 5, targets: [[obj(rock), obj(big)]] }).g;
    expect([tokens(r, 'alice', 'Rock').length, tokens(r, 'alice', 'Big Rock').length, has(r, tokens(r, 'alice', 'Rock')[0]!, 'haste')]).toEqual([1, 1, true]);
    expect(tokens(until(r, 'bob', 'main1'), 'alice', 'Rock').length).toBe(0);

    for (let i = 0; i < 2; i++) g = say(g, 'Treasure Maker').g;
    const kinds: Kinds = { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) as never };
    r = chapter(g, 'Battle for Bretagard', 3, kinds).g;
    expect(tokens(r, 'alice', 'Treasure').length).toBe(3);
    refused(() => chapter(g, 'Battle for Bretagard', 3, { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates }) as never }));

    // Storm (CR 702.40a): each copy becomes a token, and those aren't legendary.
    mana(g);
    const first = say(g, 'Free Draw').g;
    mana(first);
    const aeve = say(first, 'Aeve, Progenitor Ooze');
    expect(tokens(aeve.g, 'alice', 'Aeve').length).toBeGreaterThan(1);
    expect(zone(aeve.g, aeve.id)).toBe('battlefield');
  });

  it('Attempted Murder: this many of the one and that many of the other', () => {
    for (const rng of [1, 2, 3, 4]) {
      let g = game(['Attempted Murder']);
      const giant = field(g, 'Giant', 'bob');
      g.rng = rng;
      mana(g);
      g = say(g, 'Attempted Murder', { x: 2, ...aim(giant) }).g;
      expect(counters(g, giant, '-1/-1') / 2 + tokens(g, 'alice', 'Storm Crow').length).toBe(2);
    }
  });

  it('Brimaz: a Phyrexian creature or an artifact creature; Baral and Kari Zev; Widespread Brutality', () => {
    let g = game(['Brimaz, Blight of Oreskos', 'Baral and Kari Zev', 'Widespread Brutality', card('Golem', 'Artifact Creature — Golem', '{3}')]);
    field(g, 'Brimaz, Blight of Oreskos');
    mana(g);
    const r = say(g, 'Golem').g;
    const [egg] = tokens(r, 'alice', 'Incubator');
    expect(counters(r, egg!)).toBe(3);
    expect(tokens(say(g, 'Ogre').g, 'alice', 'Incubator').length + tokens(say(g, 'Rock').g, 'alice', 'Incubator').length).toBe(0);

    g = game(['Baral and Kari Zev']);
    field(g, 'Baral and Kari Zev');
    g.zones.hand.alice = [];
    give(g, 'alice', 'Free Draw', 'hand');
    give(g, 'alice', 'Insight', 'hand');
    mana(g);
    let seen: string[] = [];
    const cast_: Kinds = { choose_objects: (p, s) => ((seen = (p as { candidates: string[] }).candidates.map((x) => s.cards[s.objects[x]!.card]!.name)), { kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) as never, ...yes };
    let s = say(g, 'Shock', at('bob'), cast_).g;
    expect([tokens(s, 'alice', 'First Mate Ragavan').length, hand(s)]).toEqual([0, 2]);
    expect(seen).not.toContain('Insight');
    s = say(g, 'Shock', at('bob'), { ...no, choose_objects: { kind: 'choose_objects', objects: [] } }).g;
    expect(tokens(s, 'alice', 'First Mate Ragavan').length).toBe(1);

    g = game(['Widespread Brutality']);
    const [cat, ogre] = [field(g, 'Cat'), field(g, 'Ogre', 'bob')];
    mana(g);
    g = say(g, 'Widespread Brutality').g;
    expect([zone(g, cat), g.objects[ogre]!.damage, tokens(g, 'alice', 'Zombie Army').length]).toEqual(['graveyard', 2, 1]);
  });
});

describe('combat and after', () => {
  it('Etrata: three of theirs under a hit counter, and she goes home (CR 104.3e)', () => {
    const g = game(['Etrata, the Silencer'], { players: 3 });
    const etrata = field(g, 'Etrata, the Silencer');
    const [ogre, cat] = [field(g, 'Ogre', 'bob'), field(g, 'Cat', 'bob')];
    const marked = [give(g, 'bob', 'Rock', 'exile'), give(g, 'carol', 'Rock', 'exile')];
    for (const x of marked) g.objects[x]!.counters.hit = 1;
    let r = attack(g, [[etrata, player('bob')]], [], to(obj(ogre)));
    expect([...zones(r, etrata, ogre, cat), counters(r, ogre, 'hit'), r.players.bob!.lost]).toEqual(['library', 'exile', 'battlefield', 1, false]);
    const third = give(g, 'bob', 'Rock', 'exile');
    g.objects[third]!.counters.hit = 1;
    r = attack(g, [[etrata, player('bob')]], [], to(obj(ogre)));
    expect([r.players.bob!.lost, r.players.carol!.lost]).toEqual([true, false]);
  });

  it('Ayara’s Oathsworn, at exactly four; Fear of Burning Alive, with delirium', () => {
    let g = game(["Ayara's Oathsworn", 'Fear of Burning Alive']);
    const knight = field(g, "Ayara's Oathsworn");
    const find: Kinds = { search: (p) => ({ kind: 'search', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) as never };
    const after = (n: number) => {
      g.objects[knight]!.counters['+1/+1'] = n;
      const r = attack(g, [[knight, player('bob')]], [], find);
      return [counters(r, knight), hand(r) - hand(g)];
    };
    expect([after(2), after(3), after(4)]).toEqual([[3, 0], [4, 1], [4, 0]]);
    g = game(['Fear of Burning Alive']);
    const giant = field(g, 'Giant', 'bob');
    mana(g);
    expect(say(g, 'Fear of Burning Alive').g.objects[giant]!.damage ?? 0).toBe(0);
    for (const n of ['Cat', 'Shock', 'Insight', 'Rock']) give(g, 'alice', n, 'graveyard');
    expect(say(g, 'Fear of Burning Alive', {}, to(obj(giant))).g.objects[giant]!.damage).toBe(4);
  });

  it('Fumiko’s bushido; Godsend, one of them; Malignus', () => {
    let g = game(['Fumiko the Lowblood', 'Godsend', 'Malignus', card('Fog', 'Instant', '{0}', 'Prevent all combat damage that would be dealt this turn.')]);
    const samurai = field(g, 'Fumiko the Lowblood');
    const two = [field(g, 'Ogre', 'bob'), field(g, 'Cat', 'bob')];
    g = until(g, 'bob', 'main1');
    refused(() => attack(g, [[two[0]!, player('alice')]]));
    const met = attack(g, two.map((x) => [x, player('alice')]), [[samurai, two[0]!]]);
    expect(size(met, samurai)).toEqual([5, 4]);

    g = game(['Godsend', 'Malignus', card('Fog', 'Instant', '{0}', 'Prevent all combat damage that would be dealt this turn.')]);
    const cat = field(g, 'Cat');
    wear(g, 'Godsend', cat);
    const both = [field(g, 'Giant', 'bob'), field(g, 'Bear', 'bob')];
    const cut = attack(g, [[cat, player('bob')]], both.map((x) => [x, cat]), named('Giant'));
    expect(zones(cut, ...both)).toEqual(['exile', 'graveyard']);
    refused(() => say(until(cut, 'bob', 'main1'), 'Giant', {}, {}, 'hand', 'bob'));
    const spirit = field(g, 'Malignus');
    const fogged = say(g, 'Fog').g;
    expect(life(attack(fogged, [[spirit, player('bob')], [cat, player('bob')]]), 'bob')).toEqual([10]);
  });

  it('Kaito, once more this turn; Kiora’s ward against one permanent', () => {
    let g = game(['Kaito, Dancing Shadow', 'Kiora, the Crashing Wave']);
    const kaito = field(g, 'Kaito, Dancing Shadow');
    const cat = field(g, 'Cat');
    g.objects[kaito]!.counters.loyalty = 5;
    const draw = (s: GameState) => settle(use(s, 'alice', kaito, /Draw a card/));
    refused(() => draw(draw(g)));
    const r = attack(g, [[cat, player('bob')]], [], { ...yes, ...named('Cat') });
    expect(zone(r, cat)).toBe('hand');
    const n = hand(r);
    expect(hand(draw(draw(r)))).toBe(n + 2);
    refused(() => draw(draw(draw(r))));

    g = game(['Kiora, the Crashing Wave']);
    const kiora = field(g, 'Kiora, the Crashing Wave');
    g.objects[kiora]!.counters.loyalty = 2;
    const [ogre, bear] = [field(g, 'Ogre', 'bob'), field(g, 'Bear', 'bob')];
    g = settle(use(g, 'alice', kiora, /prevent all damage/, aim(ogre)));
    expect(say(g, 'Pain', aim(ogre)).g.objects[ogre]!.damage ?? 0).toBe(0);
    g = attack(until(g, 'bob', 'main1'), [[ogre, player('alice')], [bear, player('alice')]]);
    expect(life(g, 'alice')).toEqual([18]);
    expect(zone(say(until(g, 'alice', 'main1'), 'Pain', aim(ogre)).g, ogre)).toBe('graveyard');
  });

  it('Legion’s Initiative and Golden Guardian: gone, and back', () => {
    let g = game(["Legion's Initiative", 'Golden Guardian // Gold-Forge Garrison', card('Borrow', 'Sorcery', '{0}', 'Gain control of target creature.')]);
    const [flag, ogre, theirs] = [field(g, "Legion's Initiative"), field(g, 'Ogre'), field(g, 'Cat', 'bob')];
    g = say(g, 'Borrow', aim(theirs)).g;
    mana(g);
    g = settle(use(g, 'alice', flag, /Exile all creatures/));
    expect(zones(g, flag, ogre, theirs)).toEqual(['exile', 'exile', 'exile']);
    g = settle(g, calm, (s) => s.pending?.kind === 'declare_attackers' || s.step === 'main2');
    expect([...zones(g, ogre, theirs), ...owner(g, ogre, theirs), has(g, ogre, 'haste'), has(g, theirs, 'haste')]).toEqual(['battlefield', 'battlefield', 'alice', 'bob', true, true]);

    g = game(['Golden Guardian // Gold-Forge Garrison']);
    const golem = field(g, 'Golden Guardian // Gold-Forge Garrison');
    const [giant, cat] = [field(g, 'Giant'), field(g, 'Cat')];
    mana(g);
    const fought = settle(use(g, 'alice', golem, /fights/, aim(giant)));
    expect([zone(fought, golem), fought.objects[golem]!.face, ...zones(fought, giant)]).toEqual(['battlefield', 1, 'battlefield']);
    const won = settle(use(g, 'alice', golem, /fights/, aim(cat)));
    expect([won.objects[golem]!.face, zone(won, cat)]).toEqual([0, 'graveyard']);
    expect(zone(dies(until(won, 'bob', 'main1'), golem), golem)).toBe('graveyard');
  });

  it('Immortal Obligation: goaded, and never against you, while the counter is there', () => {
    let g = game(['Immortal Obligation'], { players: 3 });
    const ogre = give(g, 'bob', 'Ogre', 'graveyard');
    const mine = field(g, 'Giant');
    mana(g);
    g = say(g, 'Immortal Obligation', aim(ogre)).g;
    expect([...owner(g, ogre), counters(g, ogre, 'duty')]).toEqual(['bob', 1]);
    g.objects[ogre]!.sick = false;
    refused(() => attack(g, [[mine, player('bob')]], [[ogre, mine]]));
    expect(life(attack(g, [[mine, player('bob')]]), 'bob')).toEqual([15]);
    const b_ = until(g, 'bob', 'main1');
    refused(() => attack(b_, [[ogre, player('alice')]]));
    refused(() => attack(b_, []));
    expect(life(attack(b_, [[ogre, player('carol')]]), 'carol')).toEqual([17]);
    b_.objects[ogre]!.counters.duty = 0;
    expect(life(attack(b_, [[ogre, player('alice')]]), 'alice')).toEqual([17]);
  });

  it('Nuka-Nuke Launcher: till the end of that player’s next turn; Pia’s Revolution', () => {
    let g = game(['Nuka-Nuke Launcher', "Pia's Revolution"], { players: 3 });
    const giant = field(g, 'Giant');
    wear(g, 'Nuka-Nuke Launcher', giant);
    const rads = (s: GameState, who: string) => s.players[who]!.counters?.rad ?? 0;
    g = attack(g, [[giant, player('bob')]]);
    const theirs = say(until(g, 'bob', 'main1'), 'Free Draw', {}, {}, 'hand', 'bob').g;
    expect(rads(theirs, 'bob')).toBe(2);
    expect(rads(say(g, 'Free Draw').g, 'alice')).toBe(0);
    const late = until(until(g, 'carol', 'main1'), 'alice', 'main1');
    expect(rads(settle(act(late, { type: 'pass', player: 'alice' } as Action), {}, (s) => s.priority === 'bob'), 'bob')).toBe(0);
    const after = settle(act(late, { type: 'pass', player: 'alice' } as Action), {}, (s) => s.priority === 'bob');
    expect(rads(say(after, 'Free Draw', {}, {}, 'hand', 'bob').g, 'bob')).toBe(0);

    g = game(["Pia's Revolution"]);
    field(g, "Pia's Revolution");
    const stone = field(g, 'Rock');
    let r = say(g, 'Smash', aim(stone), pay(false)).g;
    expect([zone(r, stone), ...life(r, 'bob')]).toEqual(['hand', 20]);
    r = say(g, 'Smash', aim(stone), { ...yes, ...pay(true) }).g;
    expect([zone(r, stone), ...life(r, 'bob')]).toEqual(['graveyard', 17]);
  });

  it('Intellect Devourer; Unidentified Hovership', () => {
    let g = game(['Intellect Devourer', 'Unidentified Hovership'], { players: 3 });
    for (const p of ['bob', 'carol']) g.zones.hand[p] = [];
    const held = [give(g, 'bob', 'Rock', 'hand'), give(g, 'carol', 'Cat', 'hand'), give(g, 'carol', 'Ogre', 'hand')];
    mana(g);
    const r = say(g, 'Intellect Devourer', {}, named('Rock', 'Cat'));
    expect(zones(r.g, ...held)).toEqual(['exile', 'exile', 'hand']);
    r.g.players.alice!.pool = { W: 0, U: 0, B: 0, R: 2, G: 0, C: 0 };
    expect(zone(settle(act(r.g, { type: 'cast', player: 'alice', object: held[1]! } as Action)), held[1]!)).toBe('battlefield');
    expect(zones(dies(r.g, r.id), ...held)).toEqual(['hand', 'hand', 'hand']);

    g = game(['Unidentified Hovership']);
    const bear = field(g, 'Bear', 'bob');
    mana(g);
    const ship = say(g, 'Unidentified Hovership', {}, to(obj(bear)));
    expect(zone(ship.g, bear)).toBe('exile');
    const count = (s: GameState) => s.zones.battlefield.filter((x) => s.objects[x]!.faceDown && s.objects[x]!.controller === 'bob').length;
    const gone = say(ship.g, 'Smash', aim(ship.id), { choose_objects: (p) => ({ kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) as never }).g;
    expect(count(gone)).toBe(1);
  });

  it('Mistbreath Elder, Sage of Hours, Sigurd, Starving Revenant', () => {
    let g = game(['Mistbreath Elder', 'Sage of Hours', 'Sigurd, Jarl of Ravensthorpe', 'Starving Revenant', 'The Akroan War']);
    const elder = field(g, 'Mistbreath Elder');
    let r = until(until(g, 'bob', 'main1'), 'alice', 'main1', no);
    expect([zone(r, elder), counters(r, elder)]).toEqual(['battlefield', 0]);
    expect(zone(until(until(g, 'bob', 'main1'), 'alice', 'main1', yes), elder)).toBe('hand');
    const cat = field(g, 'Cat');
    r = until(until(g, 'bob', 'main1'), 'alice', 'main1', yes);
    expect([...zones(r, elder, cat), counters(r, elder)]).toEqual(['battlefield', 'hand', 1]);

    g = game(['Sage of Hours']);
    const sage = field(g, 'Sage of Hours');
    const turns = (n: number) => {
      g.objects[sage]!.counters['+1/+1'] = n;
      return settle(use(g, 'alice', sage, /extra turn/)).extraTurns?.length ?? 0;
    };
    expect([turns(4), turns(5), turns(9), turns(10)]).toEqual([0, 1, 1, 2]);

    g = game(['Sigurd, Jarl of Ravensthorpe', 'The Akroan War']);
    const jarl = field(g, 'Sigurd, Jarl of Ravensthorpe');
    const war = field(g, 'The Akroan War');
    g.objects[war]!.counters.lore = 1;
    mana(g);
    g = attack(g, [[jarl, player('bob')]]);
    mana(g);
    const boast = (says: RegExp) => counters(settle(use(g, 'alice', jarl, /lore counter/, aim(war)), { ...pick(says), trigger_targets: { kind: 'trigger_targets', targets: [[]] } as never }), war, 'lore');
    expect([boast(/Put/), boast(/Remove/)]).toEqual([2, 0]);

    g = game(['Starving Revenant']);
    const top = onTop(g, 'alice', 'Giant', 'Cat', 'Ogre');
    mana(g);
    const n = hand(g);
    r = say(g, 'Starving Revenant', {}, { surveil: { kind: 'surveil', top: [top[1]!], graveyard: [top[0]!] } as never }).g;
    expect([hand(r) - n, ...life(r, 'alice'), ...zones(r, ...top)]).toEqual([1, 17, 'graveyard', 'hand', 'library']);
  });

  it('counters shared out as it resolves: Feast, Crashing Wave, Invoke Justice, Blessing of Frost; Eventide’s Shadow', () => {
    let g = game(['Feast of the Victorious Dead', 'Crashing Wave', 'Invoke Justice', 'Blessing of Frost', "Eventide's Shadow", card('Snowfield', 'Snow Land', '', '{T}: Add {G}.')]);
    field(g, 'Feast of the Victorious Dead');
    const [cat, bear, x, y] = [field(g, 'Cat'), field(g, 'Bear'), field(g, 'Elf'), field(g, 'Elf', 'bob')];
    g = dies(dies(g, x), y);
    const spread = (...ids: string[]): Kinds => ({ choose_objects: ids.map((id) => ({ kind: 'choose_objects', objects: [id] }) as never) });
    let r = settle(g, { ...calm, ...spread(cat, bear) }, (s) => s.active === 'bob');
    expect([...life(r, 'alice'), counters(r, cat), counters(r, bear)]).toEqual([22, 1, 1]);
    mana(g);
    const ogre = field(g, 'Ogre', 'bob');
    r = say(g, 'Crashing Wave', { x: 1, ...aim(ogre) }, spread(ogre, ogre, ogre)).g;
    expect(counters(r, ogre, 'stun')).toBe(3);
    const giant = give(g, 'alice', 'Giant', 'graveyard');
    r = say(g, 'Invoke Justice', { targets: [[obj(giant)], [player('alice')]] }, spread(cat, cat, giant, giant)).g;
    expect([zone(r, giant), counters(r, giant), counters(r, cat)]).toEqual(['battlefield', 2, 2]);
    g.players.alice!.pool = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
    for (let i = 0; i < 4; i++) field(g, i < 3 ? 'Snowfield' : 'Forest');
    const n = hand(g);
    r = say(g, 'Blessing of Frost', { autoTap: true }, spread(cat, cat, cat)).g;
    expect([counters(r, cat), hand(r) - n]).toEqual([3, 1]);

    mana(g);
    g.objects[cat]!.counters = { '+1/+1': 2, stun: 1 };
    g.objects[ogre]!.counters = { '+1/+1': 1 };
    const m = hand(g);
    let took = 0;
    r = say(g, "Eventide's Shadow", {}, { ...named('Cat', 'Ogre'), choose_option: (p) => (took++ < 3 ? { kind: 'choose_option', choice: (p as unknown as { options: string[] }).options[0]! } : { kind: 'choose_option', choice: 'Done' }) as never }).g;
    expect([hand(r) - m, ...life(r, 'alice')]).toEqual([3, 17]);
  });

  it('The Capitoline Triad; Ultimate Magic: Meteor; Voracious Bibliophile; Scarlet Spider; Umbris', () => {
    let g = game(['The Capitoline Triad', 'Ultimate Magic: Meteor', 'Voracious Bibliophile', 'Scarlet Spider, Ben Reilly', 'Umbris, Fear Manifest'], { players: 3 });
    const triad = field(g, 'The Capitoline Triad');
    const cat = field(g, 'Cat');
    const rocks = Array.from({ length: 6 }, () => give(g, 'alice', 'Big Rock', 'graveyard'));
    const ogre = give(g, 'alice', 'Ogre', 'graveyard');
    const made = (exile: string[]) => settle(use(g, 'alice', triad, /emblem/, { costs: { exile } }));
    refused(() => made(rocks.slice(0, 5)));
    refused(() => made([...rocks.slice(0, 5), ogre]));
    expect(size(made(rocks), cat)).toEqual([9, 9]);

    g = game(['Ultimate Magic: Meteor'], { players: 3 });
    const [r1, land, l2, own] = [field(g, 'Rock', 'bob'), field(g, 'Forest', 'bob'), field(g, 'Forest', 'carol'), field(g, 'Rock')];
    mana(g);
    expect(zones(say(g, 'Ultimate Magic: Meteor').g, r1, land, l2, own)).toEqual(Array(4).fill('battlefield'));
    const foretold = give(g, 'alice', 'Ultimate Magic: Meteor', 'hand');
    let later = act(g, legalActions(g, 'alice').find((a) => a.type === 'foretell' && (a as { object: string }).object === foretold)!);
    later = until(until(later, 'bob', 'main1'), 'alice', 'main1');
    mana(later);
    const hit = settle(act(later, legalActions(later, 'alice').find((a) => a.type === 'cast' && (a as { object: string }).object === foretold)!), { choose_objects: (p) => ({ kind: 'choose_objects', objects: [(p as { candidates: string[] }).candidates.includes(r1) ? r1 : l2] }) as never });
    expect(zones(hit, r1, land, l2, own)).toEqual(['graveyard', 'battlefield', 'graveyard', 'battlefield']);

    g = game(['Voracious Bibliophile', card('Fork', 'Sorcery', '{0}', 'Fork deals 1 damage to each of two targets.')]);
    field(g, 'Voracious Bibliophile');
    mana(g);
    expect(drew(g, () => say(g, 'Fork', { targets: [[player('bob'), player('alice')]] }).g)).toBe(2);
    expect(drew(g, () => say(g, 'Costly').g)).toBe(0);

    g = game(['Scarlet Spider, Ben Reilly', 'Umbris, Fear Manifest'], { players: 3 });
    const giant = field(g, 'Giant');
    g.objects[giant]!.tapped = true;
    mana(g);
    const spider = say(g, 'Scarlet Spider, Ben Reilly', { alt: 'web_slinging', costs: { returned: [giant] } });
    expect([counters(spider.g, spider.id), zone(spider.g, giant)]).toEqual([5, 'hand']);
    const plain = say(g, 'Scarlet Spider, Ben Reilly');
    expect(counters(plain.g, plain.id)).toBe(0);
    for (const p of ['bob', 'carol', 'alice']) give(g, p, 'Rock', 'exile');
    const fear = field(g, 'Umbris, Fear Manifest');
    expect(size(g, fear)).toEqual([3, 3]);
  });

  it('Marina’s Grimoire, Split Decision, Divine Intervention, Broadcast Takeover, planes nowhere (CR 701.31a)', () => {
    let g = game(["Marina Vendrell's Grimoire", 'Split Decision', 'Divine Intervention', 'Broadcast Takeover', 'Path of the Enigma', 'Start the TARDIS', 'TARDIS']);
    field(g, "Marina Vendrell's Grimoire");
    g.players.alice!.life = 2;
    let r = say(g, 'Pain', at('alice'), { discard: (p, s) => ({ kind: 'discard', objects: s.zones.hand.alice!.slice(0, (p as { count: number }).count) }) as never }).g;
    expect([r.players.alice!.lost, ...life(r, 'alice')]).toEqual([false, -1]);
    r.zones.hand.alice = [];
    r = say(r, 'Pain', at('alice')).g;
    expect(r.players.alice!.lost).toBe(true);

    g = game(['Split Decision', 'Broadcast Takeover', 'Divine Intervention', 'Path of the Enigma', 'Start the TARDIS']);
    mana(g);
    const start = act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Costly', 'hand') } as Action);
    const vote = (a: string, b_: string): Kinds => ({ choose_option: (p) => ({ kind: 'choose_option', choice: p.player === 'alice' ? a : b_ }) as never });
    const split = (a: string, b_: string) => life(say(start, 'Split Decision', aim(spellOn(start)), vote(a, b_)).g, 'alice');
    expect([split('denial', 'denial'), split('denial', 'duplication')]).toEqual([[20], [30]]);

    const [rock, mine] = [field(g, 'Rock', 'bob'), field(g, 'Rock')];
    g.objects[rock]!.tapped = g.objects[mine]!.tapped = true;
    r = say(g, 'Broadcast Takeover').g;
    expect([...owner(r, rock), r.objects[rock]!.tapped, r.objects[mine]!.tapped, has(r, rock, 'haste')]).toEqual(['alice', false, true, true]);

    expect(drew(g, () => say(g, 'Path of the Enigma', at('alice'), vote('planeswalk', 'chaos')).g)).toBe(4);
    expect(drew(g, () => say(g, 'Start the TARDIS', {}, { surveil: (p) => ({ kind: 'surveil', top: (p as { objects: string[] }).objects, graveyard: [] }) as never }).g)).toBe(1);

    const peace = field(g, 'Divine Intervention');
    g.objects[peace]!.counters.intervention = 1;
    r = settle(until(g, 'bob', 'main1'), calm, (s) => Boolean(s.over) || (s.active === 'alice' && s.step === 'main1'));
    expect([r.over, r.winner ?? null]).toEqual([true, null]);
  });
});

describe('robots, converted (CR 701.28)', () => {
  const DFC = ['Arcee, Sharpshooter // Arcee, Acrobatic Coupe', 'Blaster, Combat DJ // Blaster, Morale Booster', 'Blitzwing, Cruel Tormentor // Blitzwing, Adaptive Assailant', 'Cyclonus, the Saboteur // Cyclonus, Cybertronian Fighter', 'Flamewar, Brash Veteran // Flamewar, Streetwise Operative', "Goldbug, Humanity's Ally // Goldbug, Scrappy Scout", 'Jetfire, Ingenious Scientist // Jetfire, Air Guardian', 'Megatron, Tyrant // Megatron, Destructive Force', 'Optimus Prime, Hero // Optimus Prime, Autobot Leader', 'Prowl, Stoic Strategist // Prowl, Pursuit Vehicle', 'Soundwave, Sonic Spy // Soundwave, Superior Captain', 'Ultra Magnus, Tactician // Ultra Magnus, Armored Carrier'];
  const robot = (g: GameState, name: string, face = 0) => {
    const id = field(g, DFC.find((n) => n.startsWith(name))!);
    g.objects[id]!.face = face;
    return id;
  };
  const table = (...more: Parameters<typeof game>[0]) => game([...DFC, ...more], { players: 3 });
  const face = (g: GameState, id: string) => g.objects[id]!.face;

  it('Arcee: a counter for each; Jetfire: that much for artifacts', () => {
    let g = table(card('Twin', 'Instant', '{0}', 'Two target creatures get +1/+0 until end of turn.'));
    const arcee = robot(g, 'Arcee', 1);
    const [cat, ogre, theirs] = [field(g, 'Cat'), field(g, 'Ogre'), field(g, 'Bear', 'bob')];
    let r = say(g, 'Twin', { targets: [[obj(cat), obj(ogre)]] }).g;
    expect([counters(r, arcee), face(r, arcee)]).toEqual([2, 0]);
    r = say(g, 'Twin', { targets: [[obj(cat), obj(theirs)]] }).g;
    expect([counters(r, arcee), face(r, arcee)]).toEqual([1, 0]);

    g = table();
    const jet = robot(g, 'Jetfire');
    const rock = field(g, 'Rock');
    g.objects[jet]!.counters['+1/+1'] = 2;
    g.objects[rock]!.counters['+1/+1'] = 1;
    g.players.alice!.pool = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
    r = settle(use(g, 'alice', jet, /Target player adds/, { x: 3, ...at('alice'), costs: { removed: [{ object: jet, counter: '+1/+1', n: 2 }, { object: rock, counter: '+1/+1', n: 1 }] } }));
    expect([face(r, jet), counters(r, jet), counters(r, rock)]).toEqual([1, 0, 0]);
    refused(() => say(r, 'Costly'));
    const rocky = say(r, 'Rock');
    expect(zone(rocky.g, rocky.id)).toBe('battlefield');
  });

  it('Blaster: modular for the rest, nontoken (CR 702.43a); its counters, X of them', () => {
    let g = table(card('Golem', 'Artifact Creature — Golem', '{3}'), card('Truck', 'Artifact — Vehicle', '{2}', 'Crew 1', { power: '3', toughness: '3' }));
    const dj = robot(g, 'Blaster');
    mana(g);
    const [golem, truck, ogre] = [say(g, 'Golem'), say(g, 'Truck'), say(g, 'Ogre')];
    expect([counters(golem.g, golem.id), counters(truck.g, truck.id), counters(ogre.g, ogre.id)]).toEqual([1, 1, 0]);
    expect(counters(dies(golem.g, golem.id, { ...yes, ...to(obj(dj)) }), dj)).toBe(1);
    g.objects[dj]!.face = 1;
    g.objects[dj]!.counters['+1/+1'] = 3;
    const rock = field(g, 'Rock');
    const move = (x: number) => settle(use(g, 'alice', dj, /Move X/, { x, ...aim(rock) }));
    let r = move(2);
    expect([counters(r, dj), counters(r, rock), has(r, rock, 'haste'), face(r, dj)]).toEqual([1, 2, true, 1]);
    r = move(3);
    expect([counters(r, rock), face(r, dj)]).toEqual([3, 0]);
  });

  it('Blitzwing: the life they lost, once more; flying or indestructible as chance has it', () => {
    let g = table();
    const jet = robot(g, 'Blitzwing');
    const end = (s: GameState) => settle(s, { ...calm, ...to(player('bob')) }, (x) => x.active === 'bob');
    let r = end(say(g, 'Pain', at('bob')).g);
    expect([...life(r, 'bob'), face(r, jet)]).toEqual([14, 0]);
    r = end(g);
    expect([...life(r, 'bob'), face(r, jet)]).toEqual([20, 1]);
    const got = new Set<string>();
    g = table();
    const plane = robot(g, 'Blitzwing', 1);
    for (let i = 1; i < 12; i++) {
      g.rng = i;
      const s = settle(g, calm, (x) => x.pending?.kind === 'declare_attackers');
      expect(Number(has(s, plane, 'flying')) + Number(has(s, plane, 'indestructible'))).toBe(1);
      got.add(has(s, plane, 'flying') ? 'flying' : 'indestructible');
    }
    expect(got.size).toBe(2);
  });

  it('Cyclonus: another beginning phase after combat; Flamewar’s secrets', () => {
    let g = table();
    const jet = robot(g, 'Cyclonus', 1);
    const forest = field(g, 'Forest');
    g.objects[forest]!.tapped = true;
    const n = hand(g);
    let r = attack(g, [[jet, player('bob')]]);
    expect([face(r, jet), r.objects[forest]!.tapped, hand(r) - n, r.turn === g.turn]).toEqual([0, false, 1, true]);

    g = table();
    const bike = robot(g, 'Flamewar', 1);
    const top = onTop(g, 'alice', 'Giant', 'Cat', 'Ogre');
    r = attack(g, [[bike, player('bob')]]);
    expect([face(r, bike), ...zones(r, ...top), counters(r, top[0]!, 'intel'), r.objects[top[0]!]!.hiddenFor]).toEqual([0, 'exile', 'exile', 'library', 1, '']);
    const theirs = give(r, 'bob', 'Rock', 'exile');
    r.objects[theirs]!.counters.intel = 1;
    mana(r);
    r.zones.hand.alice = r.zones.hand.alice!.slice(0, 2);
    const back = settle(use(r, 'alice', bike, /intel/));
    expect([hand(back), ...zones(back, top[0]!, top[1]!, theirs)]).toEqual([2, 'hand', 'hand', 'exile']);
  });

  it('Goldbug, Megatron, Optimus Prime, Prowl', () => {
    let g = table(card('Knight', 'Creature — Human Knight', '{W}'));
    robot(g, 'Goldbug', 1);
    mana(g);
    mana(g, 'bob');
    const against = (name: string) => {
      const id = give(g, 'alice', name, 'hand');
      const s = act(act(g, { type: 'cast', player: 'alice', object: id } as Action), { type: 'pass', player: 'alice' } as Action);
      return zone(settle(act(s, { type: 'cast', player: 'bob', object: give(s, 'bob', 'Counterspell', 'hand'), ...aim(id) } as Action)), id);
    };
    expect([against('Knight'), against('Ogre')]).toEqual(['battlefield', 'graveyard']);

    g = table();
    const tank = robot(g, 'Megatron', 1);
    const [big, giant, ogre] = [field(g, 'Big Rock'), field(g, 'Giant', 'bob'), field(g, 'Ogre', 'bob')];
    let r = attack(g, [[tank, player('bob')]], [], { ...yes, ...named('Big Rock'), ...to(obj(ogre)) });
    expect([zone(r, big), zone(r, ogre), ...life(r, 'bob'), face(r, tank)]).toEqual(['graveyard', 'graveyard', 20 - 2 - 7, 1]); // (Converted by that, and again after combat.)
    r = attack(g, [[tank, player('bob')]], [], { ...yes, ...named('Big Rock'), ...to(obj(giant)) });
    expect([zone(r, giant), ...life(r, 'bob')]).toEqual(['graveyard', 16]);

    g = table();
    const prime = robot(g, 'Optimus', 1);
    const [cat, bear] = [field(g, 'Cat'), field(g, 'Bear')];
    const wall = field(g, 'Elf', 'bob');
    r = attack(g, [[cat, player('bob')]]);
    expect([counters(r, cat), face(r, prime), ...life(r, 'bob')]).toEqual([2, 0, 17]);
    r = attack(g, [[bear, player('bob')]]);
    expect([counters(r, cat), face(r, prime)]).toEqual([2, 1]);
    r = attack(g, [[cat, player('bob')]], [[wall, cat]], { assign_combat_damage: (p) => ({ kind: 'assign_combat_damage', assignments: Object.fromEntries((p as { choices: { attacker: string; suggested: object[] }[] }).choices.map((c) => [c.attacker, c.suggested])) }) as never });
    expect([face(r, prime), ...life(r, 'bob')]).toEqual([0, 18]);

    g = table();
    const police = robot(g, 'Prowl');
    const [mine, theirs] = [field(g, 'Ogre'), field(g, 'Cat', 'bob')];
    g.objects[mine]!.tapped = g.objects[theirs]!.tapped = true;
    g = attack(g, [[police, player('bob')]], [], to(obj(theirs)));
    expect(zone(g, theirs)).toBe('exile');
    expect(drew(g, () => say(g, 'Free Draw').g)).toBe(1);
    g = until(g, 'bob', 'main1');
    mana(g, 'bob');
    const m = hand(g);
    r = settle(act(g, { type: 'cast', player: 'bob', object: theirs } as Action));
    expect([zone(r, theirs), hand(r) - m, face(r, police)]).toEqual(['battlefield', 1, 1]);
  });

  it('Soundwave and Ultra Magnus', () => {
    let g = table(card('Horde', 'Sorcery', '{0}', 'Create two 2/2 green Wolf creature tokens.'));
    const deck = robot(g, 'Soundwave');
    g = say(g, 'Horde').g;
    const wolves = tokens(g, 'alice', 'Wolf');
    for (const w of wolves) g.objects[w]!.sick = false;
    const [four, three] = [give(g, 'bob', 'Pain', 'graveyard'), give(g, 'bob', 'Costly', 'graveyard')];
    expect(four).toBeTruthy();
    // Four damage: nothing of mana value 4. (Pain is 0, Costly 3.)
    let r = attack(g, wolves.map((w) => [w, player('bob')]), [], yes);
    expect([zone(r, three), face(r, deck)]).toEqual(['graveyard', 0]);
    g.objects[wolves[0]!]!.counters['-1/-1'] = 1;
    r = attack(g, wolves.map((w) => [w, player('bob')]), [], { ...yes, ...to(obj(three)) });
    expect([zone(r, three), ...life(r, 'alice', 'bob'), face(r, deck)]).toEqual(['exile', 25, 17, 1]);
    r = attack(g, wolves.map((w) => [w, player('bob')]), [], { ...no, ...to(obj(three)) });
    expect([zone(r, three), ...life(r, 'alice'), face(r, deck)]).toEqual(['exile', 20, 0]);
    // Turned over, it makes Ravage of an odd spell; and only once of two (CR 701.28e).
    g.objects[deck]!.face = 1;
    mana(g);
    let s = act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Shock', 'hand'), ...at('bob') } as Action);
    s = act(s, { type: 'cast', player: 'alice', object: give(s, 'alice', 'Shock', 'hand'), ...at('bob') } as Action);
    s = settle(s);
    expect([tokens(s, 'alice', 'Ravage').length, face(s, deck)]).toEqual([1, 0]);
    expect(tokens(say(g, 'Pain', at('bob')).g, 'alice', 'Laserbeak').length).toBe(1);

    g = table(card('Golem', 'Artifact Creature — Golem', '{8}', '', { power: '1', toughness: '1' }));
    const truck = robot(g, 'Ultra Magnus');
    const golem = give(g, 'alice', 'Golem', 'hand');
    r = attack(g, [[truck, player('bob')]], [], { ...yes, ...named('Golem'), ...pick(/Bob/) });
    expect([zone(r, golem), r.objects[golem]!.tapped, ...life(r, 'bob'), face(r, truck)]).toEqual(['battlefield', true, 12, 1]);
    g.objects[truck]!.face = 1;
    expect(face(attack(g, [[truck, player('bob')]]), truck)).toBe(1);
    const giant = field(g, 'Giant');
    r = attack(g, [[truck, player('bob')], [giant, player('bob')]]);
    expect([face(r, truck), has(r, giant, 'indestructible')]).toEqual([0, true]);
  });

  it('what only another target makes affordable is offered; what the sacrificed creature was, for the permanent it paid for (CR 608.2h)', () => {
    let g = game(["This Town Ain't Big Enough"]);
    for (const n of ['Ogre', 'Giant']) field(g, n, 'bob');
    const mine = field(g, 'Rock');
    g.zones.hand.alice = [];
    const spell = give(g, 'alice', "This Town Ain't Big Enough", 'hand');
    mana(g, 'alice', 0);
    g.players.alice!.pool.U = 2;
    const offered = legalActions(g, 'alice').filter((a) => a.type === 'cast' && (a as { object: string }).object === spell);
    expect(offered.length).toBe(1);
    expect(zone(settle(act(g, offered[0]!)), mine)).toBe('hand');

    g = game(['Adipose Offspring']);
    const ogre = field(g, 'Ogre');
    mana(g);
    const made = say(g, 'Adipose Offspring', { alt: 'emerge', costs: { sacrifice: [ogre] } });
    expect(tokens(made.g, 'alice', 'Alien').length).toBe(3);
  });

  it('its own ability turns it over only once (CR 701.27f); Voltaic Visionary', () => {
    let g = table('Voltaic Visionary // Volt-Charged Berserker');
    const jet = robot(g, 'Jetfire', 1);
    mana(g);
    let s = use(g, 'alice', jet, /Transform|Convert/);
    s = use(s, 'alice', jet, /Transform|Convert/);
    s = settle(s);
    expect([face(s, jet), counters(s, jet)]).toEqual([0, 3]);

    g = game(['Voltaic Visionary // Volt-Charged Berserker']);
    const wizard = field(g, 'Voltaic Visionary // Volt-Charged Berserker');
    const [land] = onTop(g, 'alice', 'Forest');
    g.zones.hand.alice = [];
    g = settle(use(g, 'alice', wizard, /Exile the top card/));
    expect([zone(g, land!), face(g, wizard)]).toEqual(['exile', 0]);
    g = settle(act(g, { type: 'play_land', player: 'alice', object: land! } as Action));
    expect([zone(g, land!), face(g, wizard)]).toEqual(['battlefield', 1]);
  });
});
