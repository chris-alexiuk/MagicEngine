import { describe, expect, it } from 'vitest';
import { chars, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle } from './cedh.js';
import { no, onTop, tokens, use, yes, zone, type Kinds } from './printed.js';
import { aim, at, attack, card, counters, dies, drew, energy, game, has, left, named, obj, owner, refused, say, zones } from './saying.js';
import { calm, field, hand, life, mana, pay, pick, player, size, to, until, wear } from './scenes.js';

/** The next of the list of cards by how much they are played (grammar/seldom.ts). */
type P = { player: string; candidates: string[]; options: string[]; max: number; min: number; count: number };
const objects = (f: (p: P, g: GameState) => string[]): Kinds => ({ choose_objects: (p, g) => ({ kind: 'choose_objects', objects: f(p as unknown as P, g) }) as never });
const option = (f: (p: P) => string): Kinds => ({ choose_option: (p) => ({ kind: 'choose_option', choice: f(p as unknown as P) }) as never });
/** The first of what may be sacrificed or discarded. */
const firsts: Kinds = {
  sacrifice: (p) => ({ kind: 'sacrifice', objects: (p as unknown as P).candidates.slice(0, (p as unknown as P).count) }) as never,
  discard: (p, g) => ({ kind: 'discard', objects: g.zones.hand[(p as unknown as P).player]!.slice(0, (p as unknown as P).count) }) as never,
};
const activate = (g: GameState, id: string, says: RegExp, more: object = {}, replies: Kinds = {}, who = 'alice') => settle(use(g, who, id, says, more), { copy_targets: { kind: 'copy_targets' } as never, ...replies });

describe('time travel (CR 701.56)', () => {
  it('adds to some and takes from others: permanents with time counters, and suspended cards you own', () => {
    const slow = card('Slow Rite', 'Sorcery', '{5}', 'Suspend 3—{1}\nYou gain 7 life.');
    let g = game(['Time Beetle', 'Wibbly-wobbly, Timey-wimey', slow]);
    const [clock, watch, theirs] = [field(g, 'Rock'), field(g, 'Sword'), field(g, 'Rock', 'bob')];
    for (const x of [clock, watch, theirs]) g.objects[x]!.counters.time = 2;
    const rite = give(g, 'alice', 'Slow Rite', 'exile');
    Object.assign(g.objects[rite]!, { suspended: true, counters: { time: 1 } });
    mana(g);
    let seen: string[] = [];
    const n = hand(g);
    let turn = 0;
    g = say(g, 'Wibbly-wobbly, Timey-wimey', {}, { ...yes, ...objects((p) => (turn++ ? [rite] : ((seen = p.candidates), [clock]))) }).g;
    expect(seen.sort()).toEqual([clock, watch, rite].sort());
    expect([counters(g, clock, 'time'), counters(g, watch, 'time'), counters(g, theirs, 'time'), hand(g) - n]).toEqual([3, 2, 2, 1]);
    // The last one gone, it is cast (CR 702.62a).
    expect([zone(g, rite), ...life(g, 'alice')]).toEqual(['graveyard', 27]);
  });
});

describe('votes (CR 701.38)', () => {
  it('Círdan: a card for each vote; those with none may put a permanent card onto the battlefield', () => {
    const g = game(['Círdan the Shipwright'], { players: 3 });
    for (const p of ['alice', 'bob', 'carol']) g.zones.hand[p] = [];
    const [rock, ogre] = [give(g, 'bob', 'Rock', 'hand'), give(g, 'carol', 'Ogre', 'hand')];
    mana(g);
    const r = say(g, 'Círdan the Shipwright', {}, { ...option((p) => (p.player === 'alice' ? 'Alice' : 'Carol')), ...objects((p) => p.candidates.slice(0, 1)) });
    expect([hand(r.g), hand(r.g, 'bob'), hand(r.g, 'carol'), zone(r.g, rock), zone(r.g, ogre)]).toEqual([1, 0, 3, 'battlefield', 'hand']);
  });

  it('Trap the Trespassers: a stun counter for each vote; Illusion of Choice: one player says them all', () => {
    let g = game(['Trap the Trespassers', 'Illusion of Choice'], { players: 3 });
    const [ogre, cat, mine] = [field(g, 'Ogre', 'bob'), field(g, 'Cat', 'carol'), field(g, 'Giant')];
    mana(g);
    let offered: string[] = [];
    let r = say(g, 'Trap the Trespassers', {}, objects((p) => ((offered = p.candidates), [p.player === 'carol' ? ogre : cat]))).g;
    expect(offered).not.toContain(mine);
    expect([ogre, cat].map((x) => [counters(r, x, 'stun'), r.objects[x]!.tapped])).toEqual([[1, true], [2, true]]);
    g = say(g, 'Illusion of Choice').g;
    const asked: string[] = [];
    r = say(g, 'Trap the Trespassers', {}, objects((p) => (asked.push(p.player), [ogre]))).g;
    expect([asked, counters(r, ogre, 'stun')]).toEqual([['alice', 'alice', 'alice'], 3]);
  });
});

describe('spells copied and cast', () => {
  it('Repeated Reverberation: the next instant, sorcery or loyalty ability, whichever comes first, twice', () => {
    const g = game(['Repeated Reverberation']);
    mana(g);
    const ready = say(g, 'Repeated Reverberation').g;
    const one = say(ready, 'Pain', at('bob')).g;
    expect(life(one, 'bob')).toEqual([20 - 9]);
    expect(life(say(one, 'Pain', at('bob')).g, 'bob')).toEqual([20 - 12]);
    // An artifact spell isn't it.
    expect(life(say(say(ready, 'Rock').g, 'Pain', at('bob')).g, 'bob')).toEqual([11]);
    const jace = field(ready, 'Walker');
    ready.objects[jace]!.counters.loyalty = 3;
    expect(drew(ready, () => activate(ready, jace, /Draw a card/))).toBe(3);
  });

  it('Jaya’s Phoenix: the next loyalty ability; Shiko and Narset: a copy, or a card', () => {
    let g = game(["Jaya's Phoenix"]);
    const bird = field(g, "Jaya's Phoenix");
    const jace = field(g, 'Walker');
    g.objects[jace]!.counters.loyalty = 3;
    g = attack(g, [[bird, player('bob')]]);
    expect(drew(g, () => activate(g, jace, /Draw a card/))).toBe(2);

    g = game(['Shiko and Narset, Unified']);
    field(g, 'Shiko and Narset, Unified');
    mana(g);
    g = say(g, 'Rock').g;
    expect(drew(g, () => say(g, 'Pain', at('bob')).g)).toBe(0);
    expect(life(say(g, 'Pain', at('bob')).g, 'bob')).toEqual([14]);
    // It targets nothing: no copy, so a card.
    expect(drew(g, () => say(g, 'Free Draw').g)).toBe(2);
  });

  it('Spelltwine: both copied, and cast if able', () => {
    const g = game(['Spelltwine']);
    const mine = give(g, 'alice', 'Pain', 'graveyard');
    const theirs = give(g, 'bob', 'Costly', 'graveyard');
    const theirs2 = give(g, 'bob', 'Shock', 'graveyard');
    mana(g);
    refused(() => say(g, 'Spelltwine', aim(mine, mine)));
    let r = say(g, 'Spelltwine', aim(mine, theirs), { ...objects((p) => p.candidates), cast_free: (p, s) => ({ kind: 'cast_free', cast: true, ...(s.objects[(p as unknown as { object: string }).object]!.card === 'Pain' ? at('bob') : {}) }) as never });
    expect([...life(r.g, 'alice', 'bob'), ...zones(r.g, mine, theirs, r.id)]).toEqual([25, 17, 'exile', 'exile', 'exile']);
    // Declined, they are cast all the same.
    r = say(g, 'Spelltwine', aim(mine, theirs2), { ...objects((p) => p.candidates), ...no });
    expect(life(r.g, 'alice', 'bob').reduce((a, b) => a + b)).toBe(35);
  });

  it('March of Reckless Joy: up to two of them, till the end of your next turn', () => {
    const g = game(['March of Reckless Joy']);
    const top = onTop(g, 'alice', 'Cat', 'Ogre', 'Giant');
    mana(g);
    let r = say(g, 'March of Reckless Joy', { x: 3 }).g;
    const cast = (s: GameState, id: string) => settle(act(s, { type: 'cast', player: 'alice', object: id, autoTap: true } as Action));
    r = cast(r, top[0]!);
    const later = until(until(r, 'bob', 'main1'), 'alice', 'main1');
    mana(later);
    r = cast(later, top[2]!);
    expect(zones(r, ...top)).toEqual(['battlefield', 'exile', 'battlefield']);
    refused(() => cast(r, top[1]!));
    const over = until(until(later, 'bob', 'main1'), 'alice', 'main1');
    mana(over);
    refused(() => cast(over, top[1]!));
  });

  it('Dargo: {2} less for each sacrificed for it, and for each before (CR 601.2f)', () => {
    const altar = card('Altar', 'Artifact', '{0}', 'Sacrifice an artifact: You gain 1 life.');
    const g = game(['Dargo, the Shipwrecker', altar]);
    const [a, b_, rock] = [field(g, 'Altar'), field(g, 'Sword'), field(g, 'Rock')];
    let r = settle(use(g, 'alice', a, /gain 1 life/, { costs: { sacrifice: [b_] } }));
    const paid = (s: GameState, n: number, sacrifice: string[]) => {
      Object.assign(s.players.alice!.pool, { W: 0, U: 0, B: 0, R: 1, G: 0, C: n });
      return say(s, 'Dargo, the Shipwrecker', { costs: { sacrifice } }).g;
    };
    refused(() => paid(r, 3, []));
    expect(tokens(paid(r, 4, []), 'alice', 'x').length).toBe(0);
    refused(() => paid(r, 1, [rock]));
    r = paid(r, 2, [rock]);
    expect(zone(r, rock)).toBe('graveyard');
  });

  it('Swallowed by Leviathan and Rowan’s Grim Search', () => {
    let g = game(['Swallowed by Leviathan', "Rowan's Grim Search"]);
    mana(g);
    g = act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Costly', 'hand') } as Action);
    const costly = (g.stack[0] as { object: string }).object;
    give(g, 'alice', 'Rock', 'graveyard');
    onTop(g, 'alice', 'Cat', 'Ogre');
    const asked: string[] = [];
    const drown = (yes_: boolean) => say(g, 'Swallowed by Leviathan', aim(costly), { surveil: (p) => ({ kind: 'surveil', top: [], graveyard: (p as unknown as { objects: string[] }).objects }) as never, pay: (p) => (asked.push((p as unknown as { cost: string }).cost), { kind: 'pay', pay: yes_ }) as never }).g;
    expect(life(drown(false), 'alice')).toEqual([20]);
    expect(life(drown(true), 'alice')).toEqual([25]);
    expect(asked[0]).toBe('{3}');

    g = game(["Rowan's Grim Search"]);
    const top = onTop(g, 'alice', 'Cat', 'Ogre', 'Giant', 'Rock', 'Sword');
    const food = field(g, 'Rock');
    mana(g);
    const r = say(g, "Rowan's Grim Search", { extras: ['bargain'], costs: { sacrifice: [food] } }, objects(() => [top[2]!, top[0]!]));
    expect([...zones(r.g, ...top.slice(0, 4)), ...life(r.g, 'alice')]).toEqual(['hand', 'graveyard', 'hand', 'graveyard', 18]);
    const plain = say(g, "Rowan's Grim Search");
    expect(zones(plain.g, ...top.slice(0, 3))).toEqual(['hand', 'hand', 'library']);
  });

  it('Blood on the Snow: X is the snow mana spent (CR 107.4h)', () => {
    const drift = card('Drift', 'Basic Snow Land — Swamp', '', '({T}: Add {B}.)');
    const g = game(['Blood on the Snow', drift, card('Bog', 'Basic Land — Swamp', '', '({T}: Add {B}.)')]);
    const ogre = field(g, 'Ogre', 'bob');
    const cat = give(g, 'alice', 'Cat', 'graveyard');
    const giant = give(g, 'alice', 'Giant', 'graveyard');
    for (let i = 0; i < 2; i++) field(g, 'Drift');
    for (let i = 0; i < 4; i++) field(g, 'Bog');
    const r = say(g, 'Blood on the Snow', { modes: [0], autoTap: true }, objects((p) => p.candidates.slice(0, 1))).g;
    expect(zones(r, ogre, cat, giant)).toEqual(['graveyard', 'battlefield', 'graveyard']);
  });

  it('Aurelia’s Fury: those dealt damage; Commander’s Insight; Parker Luck', () => {
    let g = game(["Aurelia's Fury", "Commander's Insight", 'Parker Luck'], { players: 3 });
    const [giant, cat, jace] = [field(g, 'Giant', 'bob'), field(g, 'Cat', 'carol'), field(g, 'Walker', 'carol')];
    g.objects[jace]!.counters.loyalty = 3;
    mana(g);
    mana(g, 'bob');
    mana(g, 'carol');
    const r = say(g, "Aurelia's Fury", { x: 4, targets: [[obj(giant), player('bob'), obj(jace)]], divide: [1, 2, 1] }).g;
    expect([r.objects[giant]!.tapped, r.objects[cat]!.tapped, r.objects[jace]!.tapped, ...life(r, 'bob')]).toEqual([true, false, false, 18]);
    const theirs = settle(act(r, { type: 'pass', player: 'alice' } as Action), {}, (s) => s.priority === 'bob');
    refused(() => say(theirs, 'Free Draw', {}, {}, 'hand', 'bob'));
    const carols = settle(act(r, { type: 'pass', player: 'alice' } as Action), {}, (s) => s.priority === 'carol');
    expect(drew(carols, () => say(carols, 'Free Draw', {}, {}, 'hand', 'carol').g, 'carol')).toBe(1);

    g = game(['Parker Luck'], { players: 3 });
    field(g, 'Parker Luck');
    const [ogre] = onTop(g, 'bob', 'Ogre');
    const [big] = onTop(g, 'carol', 'Giant');
    const end = { trigger_targets: { kind: 'trigger_targets', targets: [[player('bob')], [player('carol')]] } as never };
    const lucky = until(g, 'bob', 'upkeep', end);
    expect([...life(lucky, 'bob', 'carol'), zone(lucky, ogre!), zone(lucky, big!)]).toEqual([15, 17, 'hand', 'hand']);
    refused(() => until(g, 'bob', 'upkeep', { trigger_targets: { kind: 'trigger_targets', targets: [[player('bob')], [player('bob')]] } as never }));
  });
});

describe('what comes back, and what is chosen', () => {
  it('Adarkar Valkyrie, Deep-Cavern Bat, Matter Reshaper, Midnight Tilling', () => {
    let g = game(['Adarkar Valkyrie', 'Deep-Cavern Bat', 'Matter Reshaper', 'Midnight Tilling']);
    const [angel, theirs] = [field(g, 'Adarkar Valkyrie'), field(g, 'Ogre', 'bob')];
    refused(() => use(g, 'alice', angel, /dies this turn/, aim(angel)));
    let r = activate(g, angel, /dies this turn/, aim(theirs));
    r = dies(r, theirs);
    expect([zone(r, theirs), ...owner(r, theirs)]).toEqual(['battlefield', 'alice']);

    g.zones.hand.bob = [];
    const held = [give(g, 'bob', 'Rock', 'hand'), give(g, 'bob', 'Forest', 'hand')];
    mana(g);
    let offered: string[] = [];
    const bat = say(g, 'Deep-Cavern Bat', {}, objects((p) => ((offered = p.candidates), [held[0]!])));
    expect([offered, zone(bat.g, held[0]!)]).toEqual([[held[0]], 'exile']);
    expect(zone(dies(bat.g, bat.id), held[0]!)).toBe('hand');
    expect(zone(say(g, 'Deep-Cavern Bat', {}, objects(() => [])).g, held[0]!)).toBe('hand');

    const thing = field(g, 'Matter Reshaper');
    const [cat] = onTop(g, 'alice', 'Cat');
    expect(zone(dies(g, thing, yes), cat!)).toBe('battlefield');
    expect(zone(dies(g, thing, no), cat!)).toBe('hand');
    const [giant] = onTop(g, 'alice', 'Giant');
    expect(zone(dies(g, thing, yes), giant!)).toBe('hand');

    const top = onTop(g, 'alice', 'Shock', 'Rock', 'Ogre', 'Pain');
    r = say(g, 'Midnight Tilling', {}, named('Ogre')).g;
    expect(zones(r, ...top)).toEqual(['graveyard', 'graveyard', 'hand', 'graveyard']);
  });

  it('Rejoin the Fight: each opponent another one, for you; Tasigur: an opponent’s choice', () => {
    let g = game(['Rejoin the Fight', 'Tasigur, the Golden Fang'], { players: 3 });
    const yard = ['Cat', 'Ogre', 'Giant'].map((n) => give(g, 'alice', n, 'graveyard'));
    onTop(g, 'alice', 'Rock', 'Rock', 'Rock');
    mana(g);
    const asked: [string, number][] = [];
    const r = say(g, 'Rejoin the Fight', {}, objects((p) => (asked.push([p.player, p.candidates.length]), [p.candidates[0]!]))).g;
    expect(asked).toEqual([['bob', 3], ['carol', 2]]);
    expect([...zones(r, ...yard), ...owner(r, yard[0]!, yard[1]!)]).toEqual(['battlefield', 'battlefield', 'graveyard', 'alice', 'alice']);

    g = game(['Tasigur, the Golden Fang'], { players: 3 });
    const fang = field(g, 'Tasigur, the Golden Fang');
    const [land, rock, ogre] = ['Forest', 'Rock', 'Ogre'].map((n) => give(g, 'alice', n, 'graveyard'));
    onTop(g, 'alice', 'Forest', 'Forest');
    mana(g);
    let who = '';
    let offered: string[] = [];
    const back = activate(g, fang, /opponent's choice/, {}, { ...pick(/Carol/), ...objects((p) => ((who = p.player), (offered = p.candidates), [rock!])) });
    expect([who, offered.includes(land!), ...zones(back, rock!, ogre!)]).toEqual(['carol', false, 'hand', 'graveyard']);
  });

  it('Puca’s Covenant: another card, as many counters as it had (CR 603.10a); Mirko; Recommission', () => {
    let g = game(["Puca's Covenant", 'Mirko, Obsessive Theorist', 'Recommission']);
    field(g, "Puca's Covenant");
    const [cat, plain] = [field(g, 'Cat'), field(g, 'Cat')];
    g.objects[cat]!.counters['+1/+1'] = 2;
    g.objects[cat]!.counters.charge = 1;
    const [ogre, giant] = [give(g, 'alice', 'Ogre', 'graveyard'), give(g, 'alice', 'Giant', 'graveyard')];
    const back = (x: string, target: string) => dies(g, x, { ...yes, ...to(obj(target)) });
    expect(zone(back(cat, ogre), ogre)).toBe('hand');
    give(g, 'alice', 'Rock', 'graveyard');
    refused(() => back(cat, giant));
    refused(() => back(cat, cat));
    expect(zone(dies(g, plain), ogre)).toBe('graveyard');

    g = game(['Mirko, Obsessive Theorist', 'Recommission']);
    const mirko = field(g, 'Mirko, Obsessive Theorist');
    const [small, big] = [give(g, 'alice', 'Cat', 'graveyard'), give(g, 'alice', 'Ogre', 'graveyard')];
    g.objects[mirko]!.counters['+1/+1'] = 1;
    const r = until(g, 'bob', 'upkeep', { ...yes, ...to(obj(small)) });
    expect([zone(r, small), counters(r, small, 'finality'), zone(r, big)]).toEqual(['battlefield', 1, 'graveyard']);
    mana(g);
    const rock = give(g, 'alice', 'Rock', 'graveyard');
    expect(counters(say(g, 'Recommission', aim(big)).g, big)).toBe(1);
    expect(counters(say(g, 'Recommission', aim(rock)).g, rock)).toBe(0);
  });

  it('Synthetic Destiny: as many as were exiled, at the next end step; Lich’s Mastery', () => {
    let g = game(['Synthetic Destiny', "Lich's Mastery"]);
    const gone = [field(g, 'Cat'), field(g, 'Bear')];
    const top = onTop(g, 'alice', 'Rock', 'Ogre', 'Forest', 'Giant', 'Elf');
    mana(g);
    const r = say(g, 'Synthetic Destiny').g;
    expect(zones(r, ...gone, top[1]!)).toEqual(['exile', 'exile', 'library']);
    expect(zones(until(r, 'bob', 'upkeep'), ...top)).toEqual(['library', 'battlefield', 'library', 'battlefield', 'library']);

    g = game(["Lich's Mastery"]);
    const lich = field(g, "Lich's Mastery");
    const [rock, dead] = [field(g, 'Rock'), give(g, 'alice', 'Shock', 'graveyard')];
    g.zones.hand.alice = [];
    const held = give(g, 'alice', 'Forest', 'hand');
    let offered: string[] = [];
    const hurt = say(g, 'Pain', at('alice'), { ...objects((p) => ((offered = p.candidates), p.candidates.filter((x) => [rock, dead, held].includes(x)))) }).g;
    expect(offered).toEqual(expect.arrayContaining([lich, rock, dead, held]));
    expect(zones(hurt, rock, dead, held, lich)).toEqual(['exile', 'exile', 'exile', 'battlefield']);
  });

  it('Mordenkainen; Shadow Kin', () => {
    let g = game(['Mordenkainen', 'Shadow Kin']);
    const wizard = field(g, 'Mordenkainen');
    g.objects[wizard]!.counters.loyalty = 10;
    const [held, deep] = [[...g.zones.hand.alice!], [...g.zones.library.alice!]];
    const r = activate(g, wizard, /Exchange your hand/);
    expect([[...r.zones.hand.alice!].sort(), [...r.zones.library.alice!].sort()]).toEqual([[...deep].sort(), [...held].sort()]);
    expect(hand(until(r, 'bob', 'main1'))).toBe(deep.length);

    g = game(['Shadow Kin']);
    const kin = field(g, 'Shadow Kin');
    onTop(g, 'alice', 'Rock', 'Forest', 'Forest', 'Forest', 'Forest');
    const theirs = onTop(g, 'bob', 'Rock', 'Rock', 'Giant', 'Rock', 'Rock');
    g = until(g, 'bob', 'end');
    const [giant] = onTop(g, 'bob', 'Giant');
    const copied = until(g, 'alice', 'main1', named('Giant'));
    expect([size(copied, kin), zone(copied, giant!), zone(copied, theirs[0]!)]).toEqual([[5, 5], 'exile', 'hand']);
    expect(size(until(g, 'alice', 'main1', objects(() => [])), kin)).toEqual([2, 2]);
  });
});

describe('attacks, and what follows them', () => {
  it('Eumidian Wastewaker: a card or a permanent from both, and a card for each land', () => {
    const g = game(['Eumidian Wastewaker'], { players: 3 });
    const bug = field(g, 'Eumidian Wastewaker');
    const [land, theirs] = [field(g, 'Forest'), field(g, 'Forest', 'bob')];
    g.zones.hand.bob = [];
    const n = hand(g);
    const r = attack(g, [[bug, player('bob')]], [], { ...pick(/Sacrifice/), sacrifice: (p) => ({ kind: 'sacrifice', objects: [(p as unknown as P).candidates.includes(land) ? land : theirs] }) as never });
    expect([...zones(r, land, theirs), hand(r) - n]).toEqual(['graveyard', 'graveyard', 2]);
    g.zones.hand.alice = [];
    const rock = give(g, 'alice', 'Rock', 'hand');
    const kept = attack(g, [[bug, player('bob')]], [], { ...pick(/Discard/), ...firsts });
    // Bob has no card: he sacrifices.
    expect([...zones(kept, land, theirs, rock), hand(kept)]).toEqual(['battlefield', 'graveyard', 'graveyard', 1]);
  });

  it('Ezio, Frodo: who loses the game, and when', () => {
    let g = game(['Ezio Auditore da Firenze', card('City', 'Land', '', '{T}: Add one mana of any color.')], { players: 3 });
    const ezio = field(g, 'Ezio Auditore da Firenze');
    g.players.bob!.life = 13;
    for (let i = 0; i < 5; i++) field(g, 'City');
    const kill = (s: GameState) => {
      const c = settle(s, calm, (x) => x.pending?.kind === 'declare_attackers');
      return settle(act(c, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: ezio, target: player('bob') }] } } as Action), { ...calm, ...pay(true) }, (x) => (x.step === 'main2' && !x.stack.length && !x.pending) || Boolean(x.players.bob!.lost));
    };
    expect(kill(g).players.bob!.lost).toBe(true);
    g.players.bob!.life = 14;
    expect(kill(g).players.bob!.lost).toBeFalsy();

    g = game(["Frodo, Sauron's Bane"], { players: 3 });
    const frodo = field(g, "Frodo, Sauron's Bane");
    mana(g);
    const same = activate(g, frodo, /If Frodo is a Scout/);
    expect(chars(same, same.objects[frodo]!).subtypes).toContain('Citizen');
    let r = activate(g, frodo, /If Frodo is a Citizen/);
    mana(r);
    r = activate(r, frodo, /If Frodo is a Scout/);
    expect([chars(r, r.objects[frodo]!).subtypes, size(r, frodo), has(r, frodo, 'lifelink')]).toEqual([['Halfling', 'Rogue'], [2, 3], true]);
    r.players.alice!.ringTempted = 3;
    const bearer: Kinds = objects((p) => [p.candidates[0]!]);
    const once = attack(r, [[frodo, player('bob')]], [], bearer);
    expect([Boolean(once.players.bob!.lost), once.players.alice!.ringTempted]).toEqual([false, 4]);
    r.players.alice!.ringTempted = 4;
    expect(attack(r, [[frodo, player('bob')]], [], bearer).players.bob!.lost).toBe(true);
  });

  it('Heroes in a Half Shell: each that dealt some of it; Nettling Nuisance: goaded for good', () => {
    const ninja = card('Shadow', 'Creature — Human Ninja', '{0}', '', { power: '1', toughness: '1' });
    let g = game(['Heroes in a Half Shell', 'Nettling Nuisance', ninja], { players: 3 });
    const heroes = field(g, 'Heroes in a Half Shell');
    const [a, b_, cat] = [field(g, 'Shadow'), field(g, 'Shadow'), field(g, 'Cat')];
    const wall = field(g, 'Ogre', 'bob');
    const n = hand(g);
    const r = attack(g, [[a, player('bob')], [b_, player('bob')], [cat, player('bob')]], [[wall, b_]]);
    expect([counters(r, a), counters(r, cat), counters(r, heroes), hand(r) - n]).toEqual([1, 0, 0, 1]);

    g = game(['Nettling Nuisance'], { players: 3 });
    const fae = field(g, 'Nettling Nuisance');
    const hit = attack(g, [[fae, player('bob')]]);
    const [pirate] = tokens(hit, 'bob', 'Pirate');
    const theirs = until(hit, 'bob', 'main1');
    refused(() => attack(theirs, []));
    refused(() => attack(theirs, [[pirate!, player('alice')]]));
    expect(life(attack(theirs, [[pirate!, player('carol')]]), 'carol')).toEqual([16]);
  });

  it('Craig Boone, The Motherlode, Aurora Shifter', () => {
    let g = game(['Craig Boone, Novac Guard', 'The Motherlode, Excavator', 'Aurora Shifter']);
    const craig = field(g, 'Craig Boone, Novac Guard');
    const cat = field(g, 'Cat');
    const [ogre, giant] = [field(g, 'Ogre', 'bob'), field(g, 'Giant', 'bob')];
    g.objects[craig]!.counters.quest = 1;
    const shot = (yes_: boolean) => attack(g, [[craig, player('bob')], [cat, player('bob')]], [], { ...to(obj(ogre)), ...pay(yes_) });
    let r = shot(false);
    expect([counters(r, craig, 'quest'), zone(r, ogre), ...life(r, 'alice', 'bob')]).toEqual([3, 'graveyard', 26, 16]);
    r = shot(true);
    expect([zone(r, ogre), ...life(r, 'bob')]).toEqual(['battlefield', 13]);
    expect(counters(attack(g, [[craig, player('bob')]]), craig, 'quest')).toBe(1);

    g = game(['The Motherlode, Excavator', card('Mine', 'Land', '', '{T}: Add {C}.')]);
    const digger = field(g, 'The Motherlode, Excavator');
    const [mine, forest] = [field(g, 'Mine', 'bob'), field(g, 'Mine', 'bob')];
    const wall = field(g, 'Giant', 'bob');
    energy(g, 4);
    r = attack(g, [[digger, player('bob')]], [], { ...pay(true), ...to(obj(mine)) });
    expect([zone(r, mine), zone(r, forest), left(r), ...life(r, 'bob')]).toEqual(['graveyard', 'battlefield', 0, 15]);
    expect(life(attack(g, [[digger, player('bob')]], [[wall, digger]], { ...pay(true), ...to(obj(mine)) }), 'bob')).toEqual([15]);
    expect(life(attack(g, [[digger, player('bob')]], [[wall, digger]], pay(false)), 'bob')).toEqual([20]);

    g = game(['Aurora Shifter']);
    const shifter = field(g, 'Aurora Shifter');
    const giant2 = field(g, 'Giant');
    energy(g, 2);
    r = attack(g, [[shifter, player('bob')]], [], { ...pay(true), ...to(obj(giant2)) });
    expect([size(r, shifter), left(r), ...life(r, 'bob')]).toEqual([[5, 5], 5, 15]);
    // It is one still, and may become another.
    const again = attack(until(until(r, 'bob', 'main1'), 'alice', 'main1'), [[shifter, player('bob')]], [], { ...pay(true), ...to(obj(giant2)) });
    expect(left(again)).toBe(8);
  });

  it('Grub: a copy of the blighted creature; Daretti; Sanctuary Warden', () => {
    let g = game(['Grub, Storied Matriarch // Grub, Notorious Auntie', 'Daretti, Rocketeer Engineer', 'Sanctuary Warden']);
    const grub = field(g, 'Grub, Storied Matriarch // Grub, Notorious Auntie');
    g.objects[grub]!.face = 1;
    const giant = field(g, 'Giant');
    const r = attack(g, [[grub, player('bob')]], [], { ...yes, ...objects(() => [giant]) });
    const [copy] = tokens(r, 'alice', 'Giant');
    expect([counters(r, giant, '-1/-1'), size(r, copy!), ...life(r, 'bob')]).toEqual([1, [5, 5], 13]);
    expect(tokens(until(r, 'bob', 'upkeep'), 'alice', 'Giant')).toEqual([]);

    g = game(['Daretti, Rocketeer Engineer', 'Sanctuary Warden']);
    const [rock, old] = [field(g, 'Rock'), give(g, 'alice', 'Big Rock', 'graveyard')];
    mana(g);
    const d = say(g, 'Daretti, Rocketeer Engineer', {}, { ...yes, ...to(obj(old)), sacrifice: { kind: 'sacrifice', objects: [rock] } as never });
    expect([...zones(d.g, rock, old), size(d.g, d.id)]).toEqual(['graveyard', 'battlefield', [5, 5]]);
    expect(zones(say(g, 'Daretti, Rocketeer Engineer', {}, { ...no, ...to(obj(old)) }).g, rock, old)).toEqual(['battlefield', 'graveyard']);
    const w = say(g, 'Sanctuary Warden', {}, { ...yes });
    expect([counters(w.g, w.id, 'shield'), tokens(w.g, 'alice', 'Citizen').length]).toEqual([1, 1]);
  });

  it('Conclave Sledge-Captain: three backups, each its own (CR 702.165)', () => {
    const g = game(['Conclave Sledge-Captain']);
    const [cat, bear] = [field(g, 'Cat'), field(g, 'Bear')];
    mana(g);
    const aims = [cat, cat, bear].map((x) => ({ kind: 'trigger_targets', targets: [[obj(x)]] }) as never);
    const r = say(g, 'Conclave Sledge-Captain', {}, { trigger_targets: aims });
    expect([counters(r.g, cat), counters(r.g, bear), counters(r.g, r.id), has(r.g, cat, 'trample'), has(r.g, bear, 'trample')]).toEqual([2, 1, 0, true, true]);
    // It has what the captain does, twice over.
    const n = attack(r.g, [[cat, player('bob')]]);
    expect(counters(n, cat)).toBeGreaterThan(5);
  });
});

describe('rules and the like', () => {
  it('Verdeloth: once for a Saproling Treefolk; Runadi: three counters or more; Ashes of the Abhorrent', () => {
    let g = game(['Verdeloth the Ancient', 'Runadi, Behemoth Caller', card('Sprout', 'Creature — Saproling Treefolk', '{0}', '', { power: '1', toughness: '1' })]);
    const old = field(g, 'Verdeloth the Ancient');
    const both = field(g, 'Sprout');
    expect([size(g, old), size(g, both)]).toEqual([[4, 7], [2, 2]]);
    field(g, 'Runadi, Behemoth Caller');
    g.objects[both]!.counters['+1/+1'] = 2;
    expect(has(g, both, 'haste')).toBe(false);
    g.objects[both]!.counters['+1/+1'] = 3;
    expect(has(g, both, 'haste')).toBe(true);

    g = game(['Ashes of the Abhorrent', card('Ghoul', 'Creature — Zombie', '{0}', 'Flashback {0}\n{1}, Exile this card from your graveyard: You gain 3 life.', { power: '1', toughness: '1' })]);
    const ghoul = give(g, 'alice', 'Ghoul', 'graveyard');
    mana(g);
    const can = (s: GameState) => legalActions(s, 'alice').filter((a) => (a as { object?: string }).object === ghoul).map((a) => a.type);
    expect(can(g)).toContain('activate');
    const ashes = field(g, 'Ashes of the Abhorrent');
    expect([can(g), zone(g, ashes)]).toEqual([[], 'battlefield']);
    const cat = field(g, 'Cat');
    expect(life(dies(g, cat), 'alice')).toEqual([21]);
  });

  it('The Valeyard: the choice twice (CR 701.55)', () => {
    const mean = card('Mean', 'Creature — Human', '{0}', 'When Mean enters, target opponent faces a villainous choice — That player loses 2 life, or you draw a card.', { power: '1', toughness: '1' });
    const g = game(['The Valeyard', mean]);
    const once: string[] = [];
    expect(life(say(g, 'Mean', {}, option((p) => (once.push(p.player), p.options[0]!))).g, 'bob')).toEqual([18]);
    field(g, 'The Valeyard');
    const twice: string[] = [];
    const r = say(g, 'Mean', {}, option((p) => p.options[twice.push(p.player) - 1]!)).g;
    expect([once, twice, ...life(r, 'bob')]).toEqual([['bob'], ['bob', 'bob'], 18]);
  });

  it('Zidane: what an opponent takes from you; Belbe; Obeka', () => {
    let g = game(['Zidane, Tantalus Thief', 'Belbe, Corrupted Observer', 'Obeka, Brute Chronologist', card('Swap', 'Sorcery', '{0}', 'Target opponent gains control of target creature you control.')], { players: 3 });
    field(g, 'Zidane, Tantalus Thief');
    const cat = field(g, 'Cat');
    const r = say(g, 'Swap', { targets: [[player('bob')], [obj(cat)]] }).g;
    expect([...owner(r, cat), tokens(r, 'alice', 'Treasure').length]).toEqual(['bob', 1]);

    g = game(['Belbe, Corrupted Observer'], { players: 3 });
    const elf = field(g, 'Belbe, Corrupted Observer');
    const mainTwo = attack(g, [[elf, player('bob')]]);
    expect(mainTwo.players.alice!.pool.C).toBe(2);
    // On another's turn it is theirs, for each of alice's opponents.
    const theirs = until(g, 'bob', 'main1');
    const biter = field(theirs, 'Cat', 'bob');
    expect(attack(theirs, [[biter, player('carol')]]).players.bob!.pool.C).toBe(2);
    const other = until(g, 'bob', 'main1');
    const nibbler = field(other, 'Cat', 'bob');
    expect(attack(other, [[nibbler, player('alice')]]).players.bob!.pool.C).toBe(0);

    g = game(['Obeka, Brute Chronologist'], { players: 3 });
    const ogre = field(g, 'Obeka, Brute Chronologist');
    const late = until(g, 'bob', 'main1');
    const mine = settle(act(late, { type: 'pass', player: 'bob' } as Action), {}, (s) => s.priority === 'alice' || s.priority === 'carol');
    const at_ = mine.priority === 'alice' ? mine : settle(act(mine, { type: 'pass', player: mine.priority! } as Action), {}, (s) => s.priority === 'alice');
    let asked = '';
    const end = (yes_: boolean) => settle(use(at_, 'alice', ogre, /end the turn/), { ...calm, may: (p) => ((asked = (p as unknown as P).player), { kind: 'may', yes: yes_ }) as never }, (s) => !s.stack.length && !s.pending);
    expect([end(true).turn === at_.turn && end(true).step === 'main1', asked]).toEqual([false, 'bob']);
    expect(end(false).step).toBe('main1');
  });

  it('Invasion of Tarkir with none; Jace; Devourer of Destiny', () => {
    let g = game(['Invasion of Tarkir // Defiant Thundermaw', 'Jace, Reality Sculptor', card('Wyrm', 'Creature — Dragon', '{5}')]);
    const [ogre, giant] = [field(g, 'Ogre', 'bob'), field(g, 'Giant', 'bob')];
    mana(g);
    const siege = (n: number, aimed: string) => {
      const s = structuredClone(g);
      const held = [give(s, 'alice', 'Wyrm', 'hand'), give(s, 'alice', 'Wyrm', 'hand')];
      return say(s, 'Invasion of Tarkir // Defiant Thundermaw', {}, { ...objects(() => held.slice(0, n)), ...to(obj(aimed)), as_enters: { kind: 'as_enters', choice: 'bob' } as never }).g;
    };
    expect([siege(0, ogre).objects[ogre]!.damage, zone(siege(1, ogre), ogre), siege(2, giant).objects[giant]!.damage]).toEqual([2, 'graveyard', 4]);

    g = game(['Jace, Reality Sculptor', card('Jace Too', 'Legendary Planeswalker — Jace', '{3}', '+1: Draw a card.', { loyalty: '3' })], { players: 3 });
    const jace = field(g, 'Jace, Reality Sculptor');
    const too = field(g, 'Jace Too');
    g.objects[jace]!.counters.loyalty = 20;
    g.objects[too]!.counters.loyalty = 4;
    refused(() => use(g, 'alice', jace, /bottom card/));
    g.objects[too]!.counters.loyalty = 5;
    const last = g.zones.library.bob!.at(-1);
    const r = activate(g, jace, /bottom card/);
    expect([r.zones.library.bob, r.zones.library.carol!.length, r.zones.library.alice!.length]).toEqual([[last], 1, g.zones.library.alice!.length]);
  });

  it('Neerdiv: out of the graveyard; Amzu: the greatest mana value among them; Jenson', () => {
    let g = game(['Neerdiv, Devious Diver', card('Relic', 'Artifact', '{4}', '{0}, Exile this card from your graveyard: You gain 3 life.'), card('Again', 'Sorcery', '{0}', 'You gain 1 life.\nFlashback {0}')]);
    const diver = field(g, 'Neerdiv, Devious Diver');
    const [relic, again] = [give(g, 'alice', 'Relic', 'graveyard'), give(g, 'alice', 'Again', 'graveyard')];
    const offer = (id: string) => legalActions(g, 'alice').find((a) => (a as { object?: string }).object === id)!;
    let r = settle(act(g, offer(relic)));
    expect([hand(r) - hand(g), counters(r, diver), ...life(r, 'alice')]).toEqual([1, 1, 23]);
    r = settle(act(g, offer(again)));
    expect([hand(r) - hand(g), counters(r, diver)]).toEqual([1, 1]);
    expect(counters(say(g, 'Again').g, diver)).toBe(0);

    g = game(["Amzu, Swarm's Hunger", 'Jenson Carthalion, Druid Exile', card('Sweep', 'Sorcery', '{0}', 'Exile all cards from your graveyard.'), card('Rainbow', 'Creature — Bird', '{W}{U}{B}{R}{G}'), card('Pair', 'Creature — Bird', '{W}{U}')]);
    field(g, "Amzu, Swarm's Hunger");
    for (const n of ['Cat', 'Giant', 'Rock']) give(g, 'alice', n, 'graveyard');
    const swept = say(g, 'Sweep', {}, yes).g;
    const [bug] = tokens(swept, 'alice', 'Insect');
    expect(counters(swept, bug!)).toBe(5);

    g = game(['Jenson Carthalion, Druid Exile', card('Rainbow', 'Creature — Bird', '{W}{U}{B}{R}{G}'), card('Pair', 'Creature — Bird', '{W}{U}')]);
    field(g, 'Jenson Carthalion, Druid Exile');
    mana(g);
    const scry: Kinds = { scry: (p) => ({ kind: 'scry', top: (p as unknown as { objects: string[] }).objects, bottom: [] }) as never };
    expect(tokens(say(g, 'Pair', {}, scry).g, 'alice', 'Angel').length).toBe(0);
    expect(tokens(say(g, 'Rainbow', {}, scry).g, 'alice', 'Angel').length).toBe(1);
  });

  it('Opportunistic Dragon, Pumpkin Bombs, Confiscation Coup, Leadership Vacuum, Floodpits Drowner', () => {
    let g = game(['Opportunistic Dragon', 'Pumpkin Bombs', 'Confiscation Coup', 'Leadership Vacuum', 'Floodpits Drowner', card('Golem', 'Artifact Creature — Golem', '{3}', 'Flying', { power: '3', toughness: '3' })]);
    const golem = field(g, 'Golem', 'bob');
    mana(g);
    const dragon = say(g, 'Opportunistic Dragon', {}, to(obj(golem)));
    expect([...owner(dragon.g, golem), has(dragon.g, golem, 'flying')]).toEqual(['alice', false]);
    const next = until(until(dragon.g, 'bob', 'main1'), 'alice', 'main1');
    refused(() => attack(next, [[golem, player('bob')]]));
    const free = dies(dragon.g, dragon.id);
    expect([...owner(free, golem), has(free, golem, 'flying')]).toEqual(['bob', true]);

    const bombs = field(g, 'Pumpkin Bombs');
    g.objects[bombs]!.counters.fuse = 1;
    const threw = activate(g, bombs, /fuse counter/, { costs: { discard: g.zones.hand.alice!.slice(0, 2) } });
    expect([hand(threw) - hand(g), counters(threw, bombs, 'fuse'), ...life(threw, 'bob'), ...owner(threw, bombs)]).toEqual([1, 2, 18, 'bob']);

    energy(g, 0);
    const coup = say(g, 'Confiscation Coup', aim(golem), pay(true)).g;
    expect([...owner(coup, golem), left(coup)]).toEqual(['alice', 1]);
    const big = field(g, 'Giant', 'bob');
    const poor = say(g, 'Confiscation Coup', aim(big), pay(true)).g;
    expect([...owner(poor, big), left(poor)]).toEqual(['bob', 4]);

    const legend = field(g, 'Legend', 'bob');
    g.objects[legend]!.commander = true;
    const vacuum = say(g, 'Leadership Vacuum', at('bob')).g;
    expect(zones(vacuum, legend, big)).toEqual(['command', 'battlefield']);

    const fish = field(g, 'Floodpits Drowner');
    g.objects[big]!.counters.stun = 1;
    const gone = activate(g, fish, /Shuffle/, aim(big));
    expect([...zones(gone, fish, big), gone.zones.library.bob!.includes(big), gone.zones.library.alice!.includes(fish)]).toEqual(['library', 'library', true, true]);
  });

  it('Spry and Mighty, Valgavoth’s Onslaught, The Cyber-Controller', () => {
    let g = game(['Spry and Mighty', "Valgavoth's Onslaught", 'The Cyber-Controller'], { players: 3 });
    const [cat, giant] = [field(g, 'Cat'), field(g, 'Giant')];
    mana(g);
    let r = say(g, 'Spry and Mighty', {}, objects(() => [cat, giant])).g;
    expect([size(r, cat), size(r, giant), has(r, cat, 'trample'), drew(g, () => say(g, 'Spry and Mighty', {}, objects(() => [cat, giant])).g)]).toEqual([[5, 5], [9, 9], true, 4]);

    r = say(g, "Valgavoth's Onslaught", { x: 2 }, objects((p) => [p.candidates[0]!])).g;
    const down = r.zones.battlefield.filter((x) => r.objects[x]!.faceDown);
    expect(down.map((x) => [counters(r, x), size(r, x)])).toEqual([[2, [4, 4]], [2, [4, 4]]]);

    const [ogre] = onTop(g, 'bob', 'Ogre', 'Rock');
    const [bear] = onTop(g, 'carol', 'Bear', 'Forest');
    const cyber = say(g, 'The Cyber-Controller', { x: 2 }).g;
    const made = [ogre!, bear!].map((x) => [zone(cyber, x), ...owner(cyber, x), Boolean(cyber.objects[x]!.faceDown), chars(cyber, cyber.objects[x]!).subtypes, size(cyber, x)]);
    expect(made).toEqual([['battlefield', 'alice', true, ['Cyberman'], [3, 3]], ['battlefield', 'alice', true, ['Cyberman'], [3, 3]]]);
  });

  it('Zoyowa, Osseous Sticktwister: those who would rather not', () => {
    let g = game(['Zoyowa Lava-Tongue', 'Osseous Sticktwister'], { players: 3 });
    field(g, 'Zoyowa Lava-Tongue');
    const rock = field(g, 'Rock', 'bob');
    const cat = field(g, 'Cat');
    g = dies(g, cat);
    const mixed = { ...option((p) => (p.player === 'bob' ? p.options.find((o) => /acrifice/.test(o))! : p.options.at(-1)!)), ...firsts };
    const r = until(g, 'bob', 'upkeep', mixed);
    expect([...life(r, 'bob', 'carol'), zone(r, rock)]).toEqual([20, 17, 'graveyard']);

    g = game(['Osseous Sticktwister']);
    field(g, 'Osseous Sticktwister');
    g.zones.hand.bob = [];
    const land = field(g, 'Forest', 'bob');
    for (const n of ['Cat', 'Shock', 'Insight', 'Rock']) give(g, 'alice', n, 'graveyard');
    // A land won't do, and he has no card: nothing to be asked.
    const s = until(g, 'bob', 'upkeep');
    expect([...life(s, 'alice', 'bob'), zone(s, land)]).toEqual([22, 18, 'battlefield']);
  });

  it('Secrets of the Dead, Vega: your graveyard is the one with your cards; another player’s hand isn’t yours', () => {
    const g = game(['Secrets of the Dead', 'Vega, the Watcher', 'Memory Plunder', 'Think Twice']);
    const theirs = give(g, 'bob', 'Think Twice', 'graveyard');
    const mine = give(g, 'alice', 'Think Twice', 'graveyard');
    give(g, 'bob', 'Smash', 'graveyard');
    mana(g);
    const secrets = field(g, 'Secrets of the Dead');
    const plunder = () => say(g, 'Memory Plunder', aim(theirs), { ...yes, cast_free: { kind: 'cast_free', cast: true } as never });
    // Each of them draws a card itself.
    expect(drew(g, () => plunder().g)).toBe(1);
    const again = () => settle(act(g, { type: 'cast', player: 'alice', object: mine }), {});
    expect(drew(g, again)).toBe(2);
    // Anywhere other than her hand: both of them.
    g.objects[secrets]!.card = 'Vega, the Watcher';
    expect([drew(g, () => plunder().g), drew(g, again)]).toEqual([2, 2]);
  });

  it('Deathbringer Regent, Ran and Shaw, Teferi’s Talent, Pirated Copy, Sidequest', () => {
    let g = game(['Deathbringer Regent', 'Ran and Shaw', "Teferi's Talent", 'Pirated Copy', 'Sidequest: Catch a Fish // Cooking Campsite', card('Wyrm', 'Creature — Dragon', '{5}')]);
    const cats = [1, 2, 3, 4].map(() => field(g, 'Cat'));
    mana(g);
    expect(zones(say(g, 'Deathbringer Regent').g, ...cats)).toEqual(Array(4).fill('battlefield'));
    const fifth = field(g, 'Ogre', 'bob');
    const swept = say(g, 'Deathbringer Regent');
    expect(zones(swept.g, ...cats, fifth, swept.id)).toEqual([...Array(5).fill('graveyard'), 'battlefield']);

    for (let i = 0; i < 3; i++) give(g, 'alice', 'Wyrm', 'graveyard');
    const pair = say(g, 'Ran and Shaw').g;
    const twins = pair.zones.battlefield.filter((x) => pair.cards[pair.objects[x]!.card]!.name === 'Ran and Shaw');
    expect(twins.map((x) => Boolean(pair.objects[x]!.token)).sort()).toEqual([false, true]);

    const jace = field(g, 'Walker');
    g.objects[jace]!.counters.loyalty = 11;
    wear(g, "Teferi's Talent", jace);
    const drawn = say(g, 'Free Draw').g;
    expect(counters(drawn, jace, 'loyalty')).toBe(12);

    g = game(['Pirated Copy', 'Sidequest: Catch a Fish // Cooking Campsite']);
    const ogre = field(g, 'Ogre');
    mana(g);
    const copy = say(g, 'Pirated Copy', {}, { as_enters: { kind: 'as_enters', copy: ogre } as never });
    expect(chars(copy.g, copy.g.objects[copy.id]!).subtypes).toEqual(expect.arrayContaining(['Ogre', 'Pirate']));
    // The Ogre it copied has the same name.
    expect(drew(copy.g, () => attack(copy.g, [[ogre, player('bob')]]))).toBe(1);

    g = game(['Sidequest: Catch a Fish // Cooking Campsite']);
    const quest = field(g, 'Sidequest: Catch a Fish // Cooking Campsite');
    const look = until(g, 'bob', 'main1');
    const [cat] = onTop(look, 'alice', 'Cat');
    const caught = until(look, 'alice', 'main1', { ...yes, ...objects((p) => p.candidates) });
    expect([zone(caught, cat!), caught.objects[quest]!.face, tokens(caught, 'alice', 'Food').length]).toEqual(['hand', 1, 1]);
    const missed = until(look, 'alice', 'main1', { ...no, ...objects(() => []) });
    expect([missed.objects[quest]!.face ?? 0, tokens(missed, 'alice', 'Food').length]).toEqual([0, 0]);
  });
});
