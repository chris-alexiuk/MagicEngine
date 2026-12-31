import { describe, expect, it } from 'vitest';
import { legalActions, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give } from './helpers.js';
import { lands, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at as at_, card, counters, dies, enters, game, has, obj, option, owner, refused, say, zones } from './saying.js';
import { attacking, beast, blocking, bob, casts, ending, first, free, later, mine, no, now, onto, picks, plus, these, upkeep, uses, yard } from './turns.js';
import { calm, field, hand, life, mana, pay, player, size, to, until, wear } from './scenes.js';

const alice = player('alice');
const carol = player('carol');
const BEAR = beast('Bear', 'Bear');
const TITAN = beast('Titan', 'Giant', '{0}', { power: '7', toughness: '7' });
const tinted = (name: string, color: string) => beast(name, name, '{0}', { colors: [color] });
const [RED, GREEN, WHITE, BLUE] = [tinted('Goblin', 'R'), tinted('Elf', 'G'), tinted('Knight', 'W'), tinted('Merfolk', 'U')];
const GROW = free('Grow', 'Instant', 'Put a +1/+1 counter on target creature.');
const look = picks(() => []);
const color = (c: string) => option(() => c);
const deck = (g: GameState, who = 'alice') => g.zones.library[who]!;
const grave = (g: GameState, who = 'alice') => g.zones.graveyard[who]!.length;
/** Puts the cards back the other way round. */
const reversed: Kinds = { scry: ((p: { objects: string[] }) => ({ kind: 'scry', top: p.objects.slice().reverse(), bottom: [] })) as never };
const bin: Kinds = { discard: ((p: { player: string; count: number }, g: GameState) => ({ kind: 'discard', objects: g.zones.hand[p.player]!.slice(0, p.count) })) as never };
const find = (...ids: string[]): Kinds => ({ search: ((p: { candidates: string[] }) => ({ kind: 'search', objects: ids.filter((x) => p.candidates.includes(x)) })) as never });
const GIVE: Kinds = { sacrifice: ((p: { candidates: string[]; count: number }) => ({ kind: 'sacrifice', objects: p.candidates.slice(0, p.count) })) as never };
/** They attack, and nothing more is decided than what it costs. */
const goes = (g: GameState, ids: string[], replies: Kinds = {}, target: object = bob) => attacking(g, ids, { ...first, ...GIVE, ...replies }, target);
/** Bob attacks with it, and Alice is to block. */
const under = (g: GameState, ...ids: string[]) => {
  const t = settle(until(g, 'bob', 'main1'), {}, (x) => x.pending?.kind === 'declare_attackers');
  return settle(act(t, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: ids.map((attacker) => ({ attacker, target: alice })) } } as never), {}, (x) => x.pending?.kind === 'declare_blockers');
};
const block = (g: GameState, ...blocks: [string, string][]) => act(g, { type: 'choose', player: 'alice', answer: { kind: 'declare_blockers', blocks: blocks.map(([blocker, attacker]) => ({ blocker, attacker })) } } as never);

/** On down the list: grammar/acme.ts, entries 830 to 1010. */
describe('entries 830 to 1010', () => {
  it('Tahngarth’s Glare: each puts the other’s three back', () => {
    const g = game(["Tahngarth's Glare", BEAR]);
    mana(g);
    onTop(g, 'alice', 'Bear', 'Bear', 'Bear');
    onTop(g, 'bob', 'Bear', 'Bear', 'Bear');
    const [mine_, his] = [deck(g).slice(0, 4), deck(g, 'bob').slice(0, 4)];
    const s = say(g, "Tahngarth's Glare", at_('bob'), reversed).g;
    const turned = (l: string[]) => [l[2], l[1], l[0], l[3]];
    expect([deck(s).slice(0, 4), deck(s, 'bob').slice(0, 4)]).toEqual([turned(mine_), turned(his)]);
  });

  it('Sealed Fate, Cruel Fate, Ransack: out of an opponent’s library', () => {
    const g = game(['Sealed Fate', 'Cruel Fate', 'Ransack', BEAR]);
    mana(g);
    const top = onTop(g, 'bob', 'Bear', 'Bear', 'Bear', 'Bear', 'Bear').slice(0, 0).concat(deck(g, 'bob').slice(0, 5));
    const sealed = say(structuredClone(g), 'Sealed Fate', { ...at_('bob'), x: 3 }, these(top[1]!)).g;
    expect([zone(sealed, top[1]!), deck(sealed, 'bob').slice(0, 2).sort()]).toEqual(['exile', [top[0], top[2]].sort()]);
    const cruel = say(structuredClone(g), 'Cruel Fate', at_('bob'), these(top[4]!)).g;
    expect([zone(cruel, top[4]!), deck(cruel, 'bob').slice(0, 4).sort()]).toEqual(['graveyard', top.slice(0, 4).sort()]);
    const split: Kinds = { scry: ((p: { objects: string[] }) => ({ kind: 'scry', top: p.objects.slice(3), bottom: p.objects.slice(0, 3) })) as never };
    const ransack = say(structuredClone(g), 'Ransack', at_('bob'), split).g;
    expect([deck(ransack, 'bob').slice(0, 2), deck(ransack, 'bob').slice(-3)]).toEqual([top.slice(3), top.slice(0, 3)]);
    // "Target player" may be yourself.
    const own = deck(g).slice(0, 5);
    expect(deck(say(structuredClone(g), 'Ransack', at_('alice'), split).g).slice(0, 2)).toEqual(own.slice(3));
  });

  it('Forgotten Lore, Shrouded Lore: until it is good enough', () => {
    for (const name of ['Forgotten Lore', 'Shrouded Lore']) {
      const g = game([name, BEAR, TITAN]);
      mana(g);
      const [a, b, c] = [yard(g, 'Bear'), yard(g, 'Titan'), yard(g, 'Bear')];
      const asked: string[][] = [];
      const chooses: Kinds = { choose_objects: ((p: { player: string; candidates: string[] }) => (asked.push([p.player, ...p.candidates]), { kind: 'choose_objects', objects: p.candidates.slice(0, 1) })) as never };
      let paid = 0;
      const s = say(structuredClone(g), name, at_('bob'), { ...chooses, pay: (() => ({ kind: 'pay', pay: ++paid < 2 })) as never }).g;
      expect(zones(s, a, b, c)).toEqual(['graveyard', 'hand', 'graveyard']);
      expect(asked).toEqual([['bob', a, b, c], ['bob', b, c]]);
      // The last one left can't be paid away.
      paid = -9;
      const all = say(structuredClone(g), name, at_('bob'), { ...chooses, pay: (() => ({ kind: 'pay', pay: ++paid < 2 })) as never }).g;
      expect([zones(all, a, b, c), paid]).toEqual([['graveyard', 'graveyard', 'hand'], -7]);
    }
  });

  it('Psychic Theft: cast it this turn, or it goes back', () => {
    const g = game(['Psychic Theft', free('Zip', 'Instant', 'You gain 1 life.'), BEAR]);
    mana(g);
    const [zip, bear] = [give(g, 'bob', 'Zip', 'hand'), give(g, 'bob', 'Bear', 'hand')];
    const s = say(g, 'Psychic Theft', at_('bob'), these(zip)).g;
    expect([zones(s, zip, bear), casts(s, zip).length, casts(s, zip, 'bob').length]).toEqual([['exile', 'hand'], 1, 0]);
    const cast = settle(act(s, { type: 'cast', player: 'alice', object: zip } as never));
    expect([life(cast, 'alice'), zone(later(cast), zip)]).toEqual([[21], 'graveyard']);
    expect(zone(later(s), zip)).toBe('hand');
  });

  it('Search for Survivors, Fossil Find: a graveyard in another order', () => {
    const g = game(['Search for Survivors', 'Fossil Find', BEAR, free('Zip', 'Instant', 'You gain 1 life.')]);
    mana(g);
    const bear = yard(g, 'Bear');
    expect(zone(say(structuredClone(g), 'Search for Survivors').g, bear)).toBe('battlefield');
    const h = game(['Search for Survivors', 'Fossil Find', BEAR, free('Zip', 'Instant', 'You gain 1 life.')]);
    mana(h);
    const zip = yard(h, 'Zip');
    expect(zone(say(structuredClone(h), 'Search for Survivors').g, zip)).toBe('exile');
    const more = [yard(h, 'Bear'), yard(h, 'Bear')];
    const s = say(h, 'Fossil Find', {}, picks((p) => p.candidates.slice().reverse())).g;
    const left = [zip, ...more].filter((x) => zone(s, x) === 'graveyard');
    expect([left.length, s.zones.graveyard.alice!.filter((x) => left.includes(x))]).toEqual([2, left.slice().reverse()]);
  });

  it('Song of Blood: for each creature card that went', () => {
    const g = game(['Song of Blood', BEAR, free('Zip', 'Instant', 'You gain 1 life.')]);
    mana(g);
    onTop(g, 'alice', 'Bear', 'Bear', 'Zip', 'Bear');
    const bear = field(g, 'Bear');
    const s = attacking(say(g, 'Song of Blood').g, [bear]);
    expect([size(s, bear), size(ending(s), bear)]).toEqual([[5, 2], [5, 2]]);
    expect(size(later(s), bear)).toEqual([2, 2]);
  });

  it('Rivals’ Duel: only two of no common type', () => {
    const g = game(["Rivals' Duel", BEAR, TITAN, beast('Cub', 'Bear Scout')]);
    mana(g);
    const [bear, titan, cub] = [field(g, 'Bear'), field(g, 'Titan', 'bob'), field(g, 'Cub', 'bob')];
    refused(() => say(structuredClone(g), "Rivals' Duel", aim(bear, cub)));
    refused(() => say(structuredClone(g), "Rivals' Duel", aim(bear, bear)));
    const s = say(structuredClone(g), "Rivals' Duel", aim(bear, titan)).g;
    expect([zones(s, bear, titan), s.objects[titan]!.damage]).toEqual([['graveyard', 'battlefield'], 2]);
  });

  it('Searing Barb, Searing Rays', () => {
    const g = game(['Searing Barb', 'Searing Rays', TITAN, RED, GREEN]);
    mana(g);
    const titan = field(g, 'Titan', 'bob');
    const s = say(structuredClone(g), 'Searing Barb', aim(titan)).g;
    expect([s.objects[titan]!.damage, now(s, titan).rules.has('cant_block'), tokens(s, 'alice', 'Servo').length + tokens(s, 'alice', 'Goblin').length]).toEqual([2, true, 0]);
    expect(life(say(structuredClone(g), 'Searing Barb', at_('bob')).g, 'bob')).toEqual([18]);
    field(g, 'Goblin');
    for (let i = 0; i < 3; i++) field(g, 'Goblin', 'bob');
    field(g, 'Elf', 'bob');
    expect(life(say(g, 'Searing Rays', {}, color('R')).g, 'alice', 'bob')).toEqual([19, 17]);
  });

  it('Scars of the Veteran, Sacred Boon: counters for what was prevented', () => {
    for (const [name, counter, n] of [['Scars of the Veteran', '+0/+1', 7], ['Sacred Boon', '+0/+1', 3]] as const) {
      const g = game([name, TITAN, free('Sting', 'Instant', 'Sting deals 2 damage to target creature.')]);
      mana(g);
      const titan = field(g, 'Titan');
      const s = say(say(g, name, aim(titan)).g, 'Sting', aim(titan)).g;
      expect([s.objects[titan]!.damage, counters(s, titan, counter)]).toEqual([0, 0]);
      const t = say(s, 'Sting', aim(titan)).g;
      expect(t.objects[titan]!.damage).toBe(Math.max(0, 4 - n));
      expect(counters(later(t), titan, counter)).toBe(Math.min(4, n));
    }
  });

  it('Rapid Fire: rampage for what has none, before blocks', () => {
    const g = game(['Rapid Fire', TITAN, BEAR, beast('Mammoth', 'Elephant', '{0}', { oracle_text: 'Rampage 1', power: '7', toughness: '7' })]);
    mana(g);
    const [titan, old, ...foes] = [field(g, 'Titan'), field(g, 'Mammoth'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    const s = say(say(g, 'Rapid Fire', aim(titan!)).g, 'Rapid Fire', aim(old!)).g;
    expect([has(s, titan!, 'first_strike'), has(s, old!, 'first_strike')]).toEqual([true, true]);
    expect(size(blocking(s, [titan!], foes.map((f) => [f, titan!])), titan!)).toEqual([11, 11]);
    expect(size(blocking(s, [old!], foes.map((f) => [f, old!])), old!)).toEqual([9, 9]);
    const after = until(s, 'alice', 'main2');
    mana(after);
    refused(() => say(after, 'Rapid Fire', aim(titan!)));
  });

  it('Yare: a creature of the defending player blocks three', () => {
    const g = game(['Yare', BEAR, TITAN]);
    const [titan, ...foes] = [field(g, 'Titan'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    const t = settle(until(g, 'bob', 'main1'), {}, (x) => x.pending?.kind === 'declare_attackers');
    const at = act(t, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: foes.map((attacker) => ({ attacker, target: alice })) } } as never);
    mana(at);
    const ready = act(at, { type: 'pass', player: 'bob' } as never);
    refused(() => say(structuredClone(ready), 'Yare', aim(foes[0]!)));
    const s = settle(act(ready, { type: 'cast', player: 'alice', object: give(ready, 'alice', 'Yare', 'hand'), ...aim(titan!) } as never), {}, (x) => x.pending?.kind === 'declare_blockers');
    expect(size(s, titan!)).toEqual([10, 7]);
    const done = block(s, ...foes.map((f) => [titan!, f] as [string, string]));
    expect(Object.keys((done.combat as unknown as { blockers: object }).blockers)).toEqual([titan]);
  });

  it('Hint of Insanity, Legion’s End: the same name again', () => {
    const g = game(['Hint of Insanity', "Legion's End", BEAR, TITAN]);
    mana(g);
    const held = [give(g, 'bob', 'Bear', 'hand'), give(g, 'bob', 'Bear', 'hand'), give(g, 'bob', 'Titan', 'hand'), give(g, 'bob', 'Forest', 'hand'), give(g, 'bob', 'Forest', 'hand')];
    expect(zones(say(structuredClone(g), 'Hint of Insanity', at_('bob'), look).g, ...held)).toEqual(['graveyard', 'graveyard', 'hand', 'hand', 'hand']);
    const [bear, twin, own, dead] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Bear'), yard(g, 'Bear', 'bob')];
    expect(zones(say(g, "Legion's End", aim(bear), look).g, bear, twin, dead, held[0]!, held[1]!, held[2]!, own)).toEqual(['exile', 'exile', 'exile', 'exile', 'exile', 'hand', 'battlefield']);
  });

  it('Rhystic Scrying: anyone may make you discard', () => {
    const g = game(['Rhystic Scrying', BEAR]);
    onTop(g, 'alice', 'Bear', 'Bear', 'Bear');
    mana(g);
    mana(g, 'bob');
    const n = hand(g);
    expect(hand(say(structuredClone(g), 'Rhystic Scrying', {}, { ...pay(false), ...bin }).g)).toBe(n + 3);
    expect(hand(say(structuredClone(g), 'Rhystic Scrying', {}, { pay: ((p: { player: string }) => ({ kind: 'pay', pay: p.player === 'bob' })) as never, ...bin }).g)).toBe(n);
  });

  it('Game Preserve: only if all of them are creatures', () => {
    const go = (his: string) => {
      const g = game(['Game Preserve', BEAR, TITAN]);
      field(g, 'Game Preserve');
      const t = until(g, 'bob', 'end');
      const [a] = onTop(t, 'alice', 'Bear');
      const [b] = onTop(t, 'bob', his);
      const s = until(t, 'alice', 'draw');
      return [zone(s, a!) === 'battlefield' && owner(s, a!)[0], zone(s, b!) === 'battlefield' && owner(s, b!)[0]];
    };
    expect([go('Titan'), go('Forest')]).toEqual([['alice', 'bob'], [false, false]]);
  });

  it('Preferred Selection: one below, or one for the enchantment', () => {
    const g = game(['Preferred Selection', BEAR, TITAN]);
    const id = field(g, 'Preferred Selection');
    const t = until(g, 'bob', 'end');
    const [a, b] = onTop(t, 'alice', 'Bear', 'Titan');
    const at = (x: GameState) => { mana(x); return x; };
    const run = (paid: boolean) => {
      let s = settle(structuredClone(t), calm, (x) => x.active === 'alice' && x.step === 'upkeep' && !!x.stack.length);
      s = at(s);
      return settle(s, { ...pay(paid), ...these(b!) });
    };
    // The one chosen stays.
    const kept = run(false);
    expect([zone(kept, id), deck(kept)[0], deck(kept).at(-1)]).toEqual(['battlefield', b, a]);
    const spent = run(true);
    expect([zones(spent, id, b!), deck(spent)[0]]).toEqual([['graveyard', 'hand'], a]);
  });

  it('Corrosion: it eats what is cheap enough', () => {
    const g = game(['Corrosion', card('Toy', 'Artifact', '{1}'), card('Engine', 'Artifact', '{3}')]);
    field(g, 'Corrosion');
    lands(g, 'alice', 2);
    const [toy, engine, own] = [field(g, 'Toy', 'bob'), field(g, 'Engine', 'bob'), field(g, 'Toy')];
    const s = upkeep(g, { ...to(bob), ...pay(true) });
    expect([zones(s, toy, engine, own), counters(s, engine, 'rust')]).toEqual([['graveyard', 'battlefield', 'battlefield'], 1]);
  });

  it('Grim Reminder: who cast that name this turn', () => {
    const g = game(['Grim Reminder', free('Zip', 'Instant', 'You gain 1 life.'), BEAR], { players: 3 });
    mana(g);
    const zip = onTop(g, 'alice', 'Zip')[0]!;
    const his = give(g, 'bob', 'Zip', 'hand');
    const cast = settle(act(act(g, { type: 'pass', player: 'alice' } as never), { type: 'cast', player: 'bob', object: his } as never));
    expect(life(say(structuredClone(cast), 'Grim Reminder', {}, find(zip)).g, 'alice', 'bob', 'carol')).toEqual([20, 15, 20]);
  });

  it('Brine Hag: what hurt it shrinks for good', () => {
    const g = game(['Brine Hag', TITAN, BEAR]);
    const [hag, titan, bear] = [field(g, 'Brine Hag'), field(g, 'Titan', 'bob'), field(g, 'Bear', 'bob')];
    plus(g, titan, 1);
    const s = settle(until(blocking(g, [hag], [[titan, hag]]), 'alice', 'main2'));
    expect([zone(s, hag), size(mine(s), titan), size(s, bear)]).toEqual(['graveyard', [1, 3], [2, 2]]);
  });

  it('Arcum’s Weathervane: snow, or none', () => {
    const g = game(["Arcum's Weathervane", 'Snow-Covered Forest']);
    mana(g);
    const [vane, snowy, plain] = [field(g, "Arcum's Weathervane"), field(g, 'Snow-Covered Forest'), field(g, 'Forest')];
    const snow = (s: GameState, x: string) => [...now(s, x).supertypes].sort();
    const s = activate(structuredClone(g), vane, /no longer snow/, aim(snowy));
    expect([snow(s, snowy), [...now(s, snowy).subtypes]]).toEqual([['Basic'], ['Forest']]);
    const t = activate(structuredClone(g), vane, /becomes snow/, aim(plain));
    expect([snow(t, plain), [...now(t, plain).types]]).toEqual([['Basic', 'Snow'], ['Land']]);
    refused(() => activate(structuredClone(g), vane, /becomes snow/, aim(snowy)));
  });

  it('Gargantuan Gorilla: a Forest each turn', () => {
    const go = (land: string | null, eats = true) => {
      const g = game(['Gargantuan Gorilla', 'Snow-Covered Forest']);
      const ape = field(g, 'Gargantuan Gorilla');
      if (land) field(g, land);
      const s = upkeep(g, { may: { kind: 'may', yes: eats }, ...GIVE });
      return [zone(s, ape), zone(s, ape) === 'battlefield' && has(s, ape, 'trample'), life(s, 'alice')[0]];
    };
    expect([go('Forest'), go('Snow-Covered Forest'), go('Forest', false), go(null)]).toEqual([['battlefield', false, 20], ['battlefield', true, 20], ['graveyard', false, 13], ['graveyard', false, 13]]);
  });

  it('Tidal Flats: for each one not paid for', () => {
    const g = game(['Tidal Flats', BEAR]);
    const [flats, a, b, x, y] = [field(g, 'Tidal Flats'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Bear'), field(g, 'Bear')];
    const at = settle(block(under(g, a, b), [x, a], [y, b]), {}, (s) => !s.pending);
    mana(at);
    mana(at, 'bob', 0);
    at.players.bob!.pool.C = 1;
    let asked = 0;
    const ready = act(at, { type: 'pass', player: 'bob' } as never);
    const s = activate(ready, flats, /first strike/, {}, { pay: (() => ({ kind: 'pay', pay: !asked++ })) as never });
    expect([[x, y].map((i) => has(s, i, 'first_strike')).sort(), asked]).toEqual([[false, true], 2]);
  });

  it('Sylvia Tilly, Joy of Discovery: a card from the graveyard for a counter', () => {
    const g = game(['Sylvia Tilly, Joy of Discovery', BEAR]);
    const [tilly, bear, dead] = [field(g, 'Sylvia Tilly, Joy of Discovery'), field(g, 'Bear'), yard(g, 'Bear')];
    lands(g, 'alice', 2);
    const go = (paid: boolean) => settle(structuredClone(g), { ...calm, ...pay(paid), ...these(dead), ...onto(bear) }, (x) => x.step === 'main2');
    expect([true, false].map((p) => [zone(go(p), dead), counters(go(p), bear)])).toEqual([['exile', 1], ['graveyard', 0]]);
    expect(zone(go(true), tilly)).toBe('battlefield');
  });

  it('Three Wishes, Thunderblade Charge', () => {
    const g = game(['Three Wishes', BEAR, TITAN]);
    mana(g);
    const top = onTop(g, 'alice', 'Forest', 'Bear', 'Titan');
    const s = say(g, 'Three Wishes').g;
    expect([zones(s, ...top), casts(s, top[0]!).length, casts(s, top[1]!).length]).toEqual([['exile', 'exile', 'exile'], 1, 1]);
    const played = settle(act(s, { type: 'cast', player: 'alice', object: top[1]! } as never));
    const t = until(later(played), 'alice', 'draw');
    expect(zones(t, ...top)).toEqual(['graveyard', 'battlefield', 'graveyard']);
    const h = game(['Thunderblade Charge', BEAR]);
    const [bear, charge] = [field(h, 'Bear'), yard(h, 'Thunderblade Charge')];
    lands(h, 'alice', 5, 'Mountain');
    const hit = until(attacking(h, [bear]), 'alice', 'main2', { ...yes, ...pay(true), cast_free: { kind: 'cast_free', cast: true, targets: [[bob]] } as never });
    expect([life(hit, 'bob'), zone(hit, charge)]).toEqual([[15], 'graveyard']);
  });

  it('Mourner’s Shield: one of the same color', () => {
    const g = game(["Mourner's Shield", RED, GREEN]);
    mana(g);
    const dead = yard(g, 'Goblin');
    const { g: s, id } = say(g, "Mourner's Shield", {}, { ...yes, ...onto(dead) });
    expect(zone(s, dead)).toBe('exile');
    const [red, green] = [field(s, 'Goblin', 'bob'), field(s, 'Elf', 'bob')];
    field(s, 'Goblin', 'bob');
    const offered: string[][] = [];
    s.objects[id]!.tapped = false;
    const t = activate(s, id, /Prevent/, {}, picks((p) => (offered.push(p.candidates), [red])));
    expect([offered[0]!.includes(red), offered[0]!.includes(green)]).toEqual([true, false]);
    expect(zone(t, id)).toBe('battlefield');
  });

  it('Shapeshifter: another number each upkeep', () => {
    const g = game(['Shapeshifter']);
    mana(g);
    const { g: s, id } = say(g, 'Shapeshifter', {}, { as_enters: { kind: 'as_enters', choice: '3' } } as never);
    expect(size(s, id)).toEqual([3, 4]);
    expect(size(upkeep(s, no), id)).toEqual([3, 4]);
    expect(size(upkeep(s, { ...yes, ...option(() => '6') }), id)).toEqual([6, 1]);
  });

  it('Meddle, Quicksilver Dragon, Silver Wyvern, Rebound, Sideswipe: aimed elsewhere', () => {
    const g = game(['Meddle', 'Quicksilver Dragon', 'Silver Wyvern', 'Rebound', 'Sideswipe', TITAN, BEAR, free('Sting', 'Instant', 'Sting deals 2 damage to any target.'), card('Spirit Sting', 'Instant — Arcane', '{0}', 'Spirit Sting deals 2 damage to any target.')], { players: 3 });
    const [dragon, wyvern, titan, foe] = [field(g, 'Quicksilver Dragon'), field(g, 'Silver Wyvern'), field(g, 'Titan'), field(g, 'Titan', 'bob')];
    const ready = (at: object, name = 'Sting') => {
      const t = act(structuredClone(g), { type: 'pass', player: 'alice' } as never);
      const spell = give(t, 'bob', name, 'hand');
      let s = act(t, { type: 'cast', player: 'bob', object: spell, targets: [[at]] } as never);
      while (s.priority !== 'alice') s = act(s, { type: 'pass', player: s.priority! } as never);
      mana(s);
      return { s, spell };
    };
    const seen: object[][] = [];
    const aims = (at: object): Kinds => ({ copy_targets: ((p: { prompts: { candidates: object[] }[] }) => (seen.push(p.prompts[0]!.candidates), { kind: 'copy_targets', targets: [[at]] })) as never });
    const over = (s: GameState) => settle(s, {}, (x) => !x.stack.length && !x.pending);
    const a = ready(obj(titan));
    const met = over(say(a.s, 'Meddle', aim(a.spell), aims(obj(foe))).g);
    expect([met.objects[titan]!.damage, met.objects[foe]!.damage]).toEqual([0, 2]);
    expect(seen[0]!.some((c) => (c as { kind: string }).kind === 'player')).toBe(false);
    const b = ready(obj(dragon));
    const by = over(activate(b.s, dragon, /target spell/, aim(b.spell), aims(obj(foe))));
    expect([by.objects[dragon]!.damage, by.objects[foe]!.damage]).toEqual([0, 2]);
    const c = ready(obj(wyvern));
    const w = over(activate(c.s, wyvern, /Change the target/, aim(c.spell), aims(obj(foe))));
    expect([w.objects[wyvern]!.damage, w.objects[foe]!.damage]).toEqual([0, 2]);
    refused(() => activate(a.s, wyvern, /Change the target/, aim(a.spell)));
    // One aimed at a player: nothing for Meddle to do, and Rebound sends it to another player.
    const d = ready(alice);
    expect(life(over(say(structuredClone(d.s), 'Meddle', aim(d.spell)).g), 'alice')).toEqual([18]);
    expect(life(over(say(structuredClone(d.s), 'Rebound', aim(d.spell), aims(carol)).g), 'alice', 'bob', 'carol')).toEqual([20, 20, 18]);
    refused(() => say(a.s, 'Rebound', aim(a.spell)));
    const e = ready(alice, 'Spirit Sting');
    expect(life(over(say(e.s, 'Sideswipe', aim(e.spell), { ...yes, ...aims(bob) }).g), 'alice', 'bob')).toEqual([20, 18]);
    refused(() => say(d.s, 'Sideswipe', aim(d.spell)));
  });
});

describe('what attacking and blocking cost (CR 508.1h, 509.1d)', () => {
  it('Flooded Woodlands, Reclamation: a land for each', () => {
    const g = game(['Flooded Woodlands', 'Reclamation', GREEN, card('Bat', 'Creature — Bat', '{0}', '', { power: '1', toughness: '1', colors: ['B'] })]);
    field(g, 'Flooded Woodlands', 'bob');
    field(g, 'Reclamation', 'bob');
    const [a, b, bat] = [field(g, 'Elf'), field(g, 'Elf'), field(g, 'Bat')];
    refused(() => goes(structuredClone(g), [a]));
    lands(g, 'alice', 2);
    const n = g.zones.battlefield.length;
    refused(() => goes(structuredClone(g), [a, b, bat]));
    const s = goes(structuredClone(g), [a, b]);
    expect([n - s.zones.battlefield.length, grave(s), zones(s, a, b)]).toEqual([2, 2, ['battlefield', 'battlefield']]);
    expect(grave(goes(structuredClone(g), [bat]))).toBe(1);
  });

  it('Leviathan, Exalted Dragon, Floodtide Serpent: for itself', () => {
    const g = game(['Exalted Dragon', 'Floodtide Serpent', 'Leviathan', free('Oath', 'Enchantment'), BEAR]);
    const [dragon, serpent, bear] = [field(g, 'Exalted Dragon'), field(g, 'Floodtide Serpent'), field(g, 'Bear')];
    expect(grave(goes(structuredClone(g), [bear]))).toBe(0);
    refused(() => goes(structuredClone(g), [dragon]));
    refused(() => goes(structuredClone(g), [serpent]));
    const [forest, oath] = [field(g, 'Forest'), field(g, 'Oath')];
    const s = goes(g, [dragon, serpent]);
    expect(zones(s, forest, oath)).toEqual(['graveyard', 'hand']);
    const h = game(['Leviathan']);
    const big = field(h, 'Leviathan');
    h.objects[big]!.tapped = false;
    const isles = [field(h, 'Island'), field(h, 'Forest')];
    refused(() => goes(structuredClone(h), [big]));
    isles.push(field(h, 'Island'));
    const l = goes(structuredClone(h), [big]);
    expect(zones(l, ...isles)).toEqual(['graveyard', 'battlefield', 'graveyard']);
  });

  it('Hollow Warrior: a creature that stays home', () => {
    const g = game(['Hollow Warrior', BEAR]);
    const [warrior, bear] = [field(g, 'Hollow Warrior'), field(g, 'Bear')];
    refused(() => goes(structuredClone(g), [warrior, bear]));
    const s = goes(structuredClone(g), [warrior]);
    expect([s.objects[bear]!.tapped, zone(s, bear)]).toEqual([true, 'battlefield']);
    const foe = field(g, 'Bear', 'bob');
    const at = under(g, foe);
    refused(() => block(structuredClone(at), [warrior, foe], [bear, foe]));
    const met = settle(block(at, [warrior, foe]), { ...first }, (x) => !x.pending && !x.stack.length);
    expect(met.objects[bear]!.tapped).toBe(true);
  });
});

describe('who attacks and blocks with whom', () => {
  it('Scarred Puma, Orcish Conscripts: not without the others', () => {
    const g = game(['Scarred Puma', 'Orcish Conscripts', GREEN, WHITE, BEAR]);
    const [puma, orc, elf, knight, bear] = [field(g, 'Scarred Puma'), field(g, 'Orcish Conscripts'), field(g, 'Elf'), field(g, 'Knight'), field(g, 'Bear')];
    refused(() => goes(structuredClone(g), [puma]));
    refused(() => goes(structuredClone(g), [puma, knight]));
    expect(zone(goes(structuredClone(g), [puma, elf]), puma)).toBe('battlefield');
    refused(() => goes(structuredClone(g), [orc, knight]));
    expect(zone(goes(structuredClone(g), [orc, knight, bear]), orc)).toBe('battlefield');
    const foe = field(g, 'Bear', 'bob');
    const at = under(g, foe);
    refused(() => block(structuredClone(at), [orc, foe], [bear, foe]));
    block(at, [orc, foe], [bear, foe], [knight, foe]);
  });

  it('Viashino Bey: all with it; Ekundu Cyclops: it with any', () => {
    const g = game(['Viashino Bey', BEAR]);
    const [bey, bear] = [field(g, 'Viashino Bey'), field(g, 'Bear')];
    refused(() => goes(structuredClone(g), [bey]));
    goes(structuredClone(g), [bear]);
    goes(structuredClone(g), [bey, bear]);
    goes(structuredClone(g), []);
    const h = game(['Ekundu Cyclops', BEAR]);
    const [cyclops, cub] = [field(h, 'Ekundu Cyclops'), field(h, 'Bear')];
    refused(() => goes(structuredClone(h), [cub]));
    goes(structuredClone(h), [cyclops]);
    goes(structuredClone(h), [cyclops, cub]);
  });

  it('Graxiplon, Pompous Gadabout, Ironclaw Curse: what can block', () => {
    const g = game(['Graxiplon', 'Pompous Gadabout', BEAR, TITAN, GREEN]);
    const [grax, gad, ...bears] = [field(g, 'Graxiplon'), field(g, 'Pompous Gadabout'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    field(g, 'Titan', 'bob');
    refused(() => blocking(structuredClone(g), [grax!], [[bears[0]!, grax!]]));
    const third = field(g, 'Bear', 'bob');
    blocking(structuredClone(g), [grax!], [[third, grax!]]);
    blocking(structuredClone(g), [gad!], [[third, gad!]]);
    const hidden = structuredClone(g);
    hidden.objects[third]!.faceDown = 'morph' as never;
    refused(() => blocking(hidden, [gad!], [[third, gad!]]));
    const h = game(['Ironclaw Curse', BEAR, TITAN, beast('Runt', 'Bear', '{0}', { power: '1', toughness: '1' })]);
    const [wall, bear, runt] = [field(h, 'Titan'), field(h, 'Bear', 'bob'), field(h, 'Titan', 'bob')];
    wear(h, 'Ironclaw Curse', wall, 'bob');
    expect(size(h, wall)).toEqual([7, 6]);
    const at = under(h, bear, runt);
    refused(() => block(structuredClone(at), [wall, runt]));
    block(at, [wall, bear]);
  });

  it('Revoke Privileges, Flummoxed Cyclops, War Historian', () => {
    const g = game(['Revoke Privileges', 'Flummoxed Cyclops', BEAR, TITAN, card('Cart', 'Artifact — Vehicle', '{0}', 'Crew 1', { power: '3', toughness: '3' })]);
    const [bear, cart] = [field(g, 'Bear'), field(g, 'Cart')];
    expect(uses(g, cart).length).toBe(1);
    wear(g, 'Revoke Privileges', bear);
    expect(uses(g, cart).length).toBe(0);
    refused(() => attacking(structuredClone(g), [bear]));
    const [cyclops, a, b] = [field(g, 'Flummoxed Cyclops'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    block(under(structuredClone(g), a), [cyclops, a]);
    refused(() => block(under(structuredClone(g), a, b), [cyclops, a]));
  });
});

describe('what a card watches or forbids', () => {
  it('Rock Jockey: it or a land', () => {
    const g = game(['Rock Jockey']);
    mana(g);
    const [jockey, forest] = [give(g, 'alice', 'Rock Jockey', 'hand'), give(g, 'alice', 'Forest', 'hand')];
    expect([casts(g, jockey).length, casts(g, forest).length]).toEqual([1, 1]);
    const land = act(structuredClone(g), { type: 'play_land', player: 'alice', object: forest } as never);
    expect(casts(land, jockey).length).toBe(0);
    const s = settle(act(g, { type: 'cast', player: 'alice', object: jockey } as never));
    expect(casts(s, forest).length).toBe(0);
    expect(casts(mine(s), forest).length).toBe(1);
  });

  it('Cornered Market, Hand to Hand, Stabilizer, Worms of the Earth', () => {
    const g = game(['Cornered Market', BEAR, TITAN, card('Pit', 'Land', '', '{T}: Add {C}.')]);
    field(g, 'Cornered Market');
    field(g, 'Bear', 'bob');
    field(g, 'Pit', 'bob');
    field(g, 'Forest', 'bob');
    const held = ['Bear', 'Titan', 'Forest', 'Pit'].map((n) => give(g, 'alice', n, 'hand'));
    expect(held.map((x) => casts(g, x).length)).toEqual([0, 1, 1, 0]);
    const h = game(['Hand to Hand', BEAR, free('Zip', 'Instant', 'You gain 1 life.'), card('Toy', 'Artifact', '{0}', '{0}: You gain 1 life.\n{T}: Add {C}.')]);
    field(h, 'Hand to Hand', 'bob');
    const [bear, toy, zip] = [field(h, 'Bear'), field(h, 'Toy'), give(h, 'alice', 'Zip', 'hand')];
    const can = (x: GameState) => [casts(x, zip).length, uses(x, toy).length, legalActions(x, 'alice').some((a) => a.type === 'activate_mana')];
    expect([can(h), can(attacking(h, [bear]))]).toEqual([[1, 1, true], [0, 0, true]]);
    const c = game(['Stabilizer', card('Reader', 'Sorcery', '{5}', 'Draw a card.\nCycling {0}')]);
    const read = give(c, 'alice', 'Reader', 'hand');
    expect(uses(c, read).length).toBe(1);
    field(c, 'Stabilizer', 'bob');
    expect(uses(c, read).length).toBe(0);
    const w = game(['Worms of the Earth', BEAR]);
    field(w, 'Worms of the Earth');
    expect(casts(w, give(w, 'alice', 'Forest', 'hand')).length).toBe(0);
  });

  it('Homarid, Tidal Influence: in and out with the tide', () => {
    const g = game(['Homarid', 'Tidal Influence', BLUE]);
    mana(g);
    let { g: s, id } = say(g, 'Homarid');
    const seen = [size(s, id)];
    for (let i = 0; i < 4; i++) { s = upkeep(s); seen.push(size(s, id)); }
    expect(seen).toEqual([[1, 1], [2, 2], [3, 3], [2, 2], [1, 1]]);
    const h = game(['Tidal Influence', BLUE, BEAR]);
    mana(h);
    const [fish, bear] = [field(h, 'Merfolk', 'bob'), field(h, 'Bear')];
    const t = say(h, 'Tidal Influence').g;
    expect([size(t, fish), size(t, bear), size(upkeep(upkeep(t)), fish)]).toEqual([[0, 2], [2, 2], [4, 2]]);
  });

  it('Maelstrom Djinn: two turns to live once turned up', () => {
    const g = game(['Maelstrom Djinn']);
    mana(g);
    const id = give(g, 'alice', 'Maelstrom Djinn', 'hand');
    const down = settle(act(g, { type: 'cast', player: 'alice', object: id, alt: 'morph' } as never));
    mana(down);
    const s = settle(act(down, { type: 'turn_face_up', player: 'alice', object: id } as never));
    expect([counters(s, id, 'time'), has(s, id, 'vanishing')]).toEqual([2, true]);
    const one = upkeep(s);
    expect([counters(one, id, 'time'), zone(one, id), zone(upkeep(one), id)]).toEqual([1, 'battlefield', 'graveyard']);
  });

  it('Opal Titan: protection from what that spell was', () => {
    const g = game(['Opal Titan', card('Bolt', 'Instant', '{R}', 'Bolt deals 1 damage to target creature.'), card('Nip', 'Instant', '{W}', 'Nip deals 1 damage to target creature.'), beast('Hybrid', 'Beast', '{R}{G}')]);
    mana(g);
    mana(g, 'bob');
    const id = field(g, 'Opal Titan');
    const t = until(g, 'bob', 'main1');
    mana(t, 'bob');
    const s = say(t, 'Hybrid', {}, {}, 'hand', 'bob').g;
    expect([size(s, id), [...now(s, id).types], [...now(s, id).subtypes]]).toEqual([[4, 4], ['Creature'], ['Giant']]);
    mana(s, 'bob');
    refused(() => say(structuredClone(s), 'Bolt', aim(id), {}, 'hand', 'bob'));
    expect(say(s, 'Nip', aim(id), {}, 'hand', 'bob').g.objects[id]!.damage).toBe(1);
  });

  it('Urza’s Miter: not for what you sacrificed', () => {
    const g = game(["Urza's Miter", card('Toy', 'Artifact', '{0}', 'Sacrifice Toy: You gain 1 life.')]);
    mana(g);
    field(g, "Urza's Miter");
    const [a, b] = [field(g, 'Toy'), field(g, 'Toy')];
    const n = hand(g);
    expect(hand(activate(structuredClone(g), a, /gain 1/, {}, pay(true)))).toBe(n);
    expect(hand(say(g, 'Smash', aim(b), pay(true)).g)).toBe(n + 1);
  });

  it('Chrome Replicator, Rage Extractor, Beta Ray Bill', () => {
    const g = game(['Chrome Replicator', BEAR, TITAN]);
    mana(g);
    lands(g, 'alice', 3);
    field(g, 'Bear');
    field(g, 'Titan');
    const alone = structuredClone(g);
    field(g, 'Bear');
    const made = (x: GameState) => tokens(say(x, 'Chrome Replicator').g, 'alice', 'Construct').length;
    expect([made(alone), made(g)]).toEqual([0, 1]);
    const h = game(['Rage Extractor', card('Pyre', 'Sorcery', '{2}{R/P}', 'You gain 1 life.'), card('Plain', 'Sorcery', '{3}', 'You gain 1 life.')]);
    mana(h);
    field(h, 'Rage Extractor');
    expect(life(say(say(h, 'Pyre', {}, to(bob)).g, 'Plain').g, 'bob')).toEqual([17]);
    const k = game(['Beta Ray Bill', GROW, beast('Thunderer', 'God')]);
    const [bill, god] = [field(k, 'Beta Ray Bill'), field(k, 'Thunderer')];
    const s = say(k, 'Grow', aim(bill), onto(god)).g;
    expect([counters(s, bill), counters(s, god)]).toEqual([2, 1]);
    const again = say(s, 'Grow', aim(bill)).g;
    expect([counters(again, bill), counters(again, god)]).toEqual([3, 1]);
  });

  it('Kongming’s Contraptions: only as you are attacked', () => {
    const g = game(["Kongming's Contraptions", TITAN]);
    const [men, foe] = [field(g, "Kongming's Contraptions"), field(g, 'Titan', 'bob')];
    expect(uses(g, men).length).toBe(0);
    const t = settle(until(g, 'bob', 'main1'), {}, (x) => x.pending?.kind === 'declare_attackers');
    const at = act(act(t, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [{ attacker: foe, target: alice }] } } as never), { type: 'pass', player: 'bob' } as never);
    expect(uses(at, men).length).toBe(1);
    expect(settle(act(at, { type: 'activate', player: 'alice', object: men, ability: 0, ...aim(foe) } as never), {}, (x) => !x.stack.length).objects[foe]!.damage).toBe(2);
    expect(uses(settle(at, {}, (x) => x.pending?.kind === 'declare_blockers'), men).length).toBe(0);
  });

  it('Mangara’s Equity: it hurts you, it is hurt', () => {
    const g = game(["Mangara's Equity", TITAN, tinted('Goblin', 'R'), tinted('Zombie', 'B'), WHITE]);
    mana(g);
    const colors: string[][] = [];
    const { g: s } = say(g, "Mangara's Equity", {}, { as_enters: ((p: { options?: string[] }) => (colors.push(p.options ?? []), { kind: 'as_enters', choice: 'R' })) as never });
    const [red, black, knight] = [field(s, 'Goblin', 'bob'), field(s, 'Zombie', 'bob'), field(s, 'Knight')];
    const t = settle(block(under(structuredClone(s), red, black)), {}, (x) => x.step === 'main2');
    expect([zones(t, red, black), life(t, 'alice')]).toEqual([['graveyard', 'battlefield'], [16]]);
    plus(s, red, 3);
    const met = settle(block(under(s, red), [knight, red]), {}, (x) => x.step === 'main2');
    // 2 from the knight, 5 from the enchantment.
    expect(zones(met, knight, red)).toEqual(['graveyard', 'graveyard']);
  });

  it('Reborn Hero: with seven cards in the graveyard', () => {
    const g = game(['Reborn Hero', BEAR]);
    mana(g);
    const id = field(g, 'Reborn Hero');
    expect(zone(dies(structuredClone(g), id, pay(true)), id)).toBe('graveyard');
    for (let i = 0; i < 7; i++) yard(g, 'Bear');
    expect([zone(dies(structuredClone(g), id, pay(true)), id), zone(dies(structuredClone(g), id, pay(false)), id)]).toEqual(['battlefield', 'graveyard']);
  });

  it('Crown of Convergence: like the card on top', () => {
    const g = game(['Crown of Convergence', GREEN, RED]);
    const crown = field(g, 'Crown of Convergence');
    const [elf, goblin, his] = [field(g, 'Elf'), field(g, 'Goblin'), field(g, 'Elf', 'bob')];
    onTop(g, 'alice', 'Elf', 'Forest');
    expect([size(g, elf), size(g, goblin), size(g, his)]).toEqual([[3, 3], [2, 2], [2, 2]]);
    mana(g);
    const top = deck(g)[0];
    const s = activate(g, crown, /bottom/);
    expect([size(s, elf), deck(s).at(-1)]).toEqual([[2, 2], top]);
  });

  it('Nameless Race: no more life than there is white about', () => {
    const g = game(['Nameless Race', WHITE, BEAR]);
    mana(g);
    field(g, 'Knight', 'bob');
    field(g, 'Bear', 'bob');
    yard(g, 'Knight', 'bob');
    const most: number[] = [];
    const race = (x: number) => {
      const { g: s, id } = say(structuredClone(g), 'Nameless Race', {}, { pay: ((p: { x?: { max?: number } }) => (most.push(p.x?.max ?? -1), { kind: 'pay', pay: x > 0, x })) as never });
      return [zone(s, id) === 'battlefield' && size(s, id), life(s, 'alice')[0]];
    };
    expect([race(2), race(0)[0], most[0]]).toEqual([[[2, 2], 18], false, 2]);
    refused(() => race(3));
  });

  it('Sheltered Valley, Stangg: one of each', () => {
    const g = game(['Sheltered Valley', 'Stangg']);
    const [old, valley] = [field(g, 'Sheltered Valley'), give(g, 'alice', 'Sheltered Valley', 'hand')];
    expect(zones(settle(act(g, { type: 'play_land', player: 'alice', object: valley } as never)), old, valley)).toEqual(['graveyard', 'battlefield']);
    const h = game(['Stangg']);
    mana(h);
    const { g: s, id } = say(h, 'Stangg');
    const [twin] = tokens(s, 'alice', 'Stangg Twin');
    expect(size(s, twin!)).toEqual([3, 4]);
    expect(zone(dies(structuredClone(s), twin!), id)).toBe('graveyard');
    expect(tokens(dies(s, id), 'alice', 'Stangg Twin').length).toBe(0);
  });

  it('Essence Leak: its mana cost each upkeep, if red or green', () => {
    const go = (name: string, paid: boolean) => {
      const g = game(['Essence Leak', BEAR, beast('Ogre', 'Ogre', '{1}{R}')]);
      const id = field(g, name);
      wear(g, 'Essence Leak', id, 'bob');
      const asked: string[] = [];
      const s = settle(later(g), calm, (x) => x.active === 'alice' && x.step === 'upkeep');
      mana(s);
      return [zone(settle(s, { pay: ((p: { cost: string }) => (asked.push(p.cost), { kind: 'pay', pay: paid })) as never }, (x) => x.step === 'draw' || (!x.stack.length && !x.pending)), id), asked];
    };
    expect([go('Bear', false), go('Ogre', true), go('Ogre', false)]).toEqual([['battlefield', []], ['battlefield', ['{1}{R}']], ['graveyard', ['{1}{R}']]]);
  });

  it('Hiveheart Shaman: a land of a new type', () => {
    const g = game(['Hiveheart Shaman']);
    const shaman = field(g, 'Hiveheart Shaman');
    lands(g, 'alice', 1);
    const [isle, wood] = onTop(g, 'alice', 'Island', 'Forest');
    let offered: string[] = [];
    const s = attacking(g, [shaman], { ...yes, search: ((p: { candidates: string[] }) => ((offered = p.candidates), { kind: 'search', objects: [isle] })) as never });
    expect([zone(s, isle!), offered.includes(wood!)]).toEqual(['battlefield', false]);
  });

  it('Chromatic Armor: a new color costs what is on it', () => {
    const g = game(['Chromatic Armor', TITAN, card('Bolt', 'Instant', '{R}', 'Bolt deals 1 damage to target creature.'), card('Nip', 'Instant', '{W}', 'Nip deals 1 damage to target creature.')]);
    mana(g);
    const titan = field(g, 'Titan');
    const { g: s, id } = say(g, 'Chromatic Armor', aim(titan), enters({ choice: 'R' }));
    const hurt = (x: GameState) => say(say(structuredClone(x), 'Bolt', aim(titan)).g, 'Nip', aim(titan)).g.objects[titan]!.damage;
    expect([counters(s, id, 'sleight'), hurt(s)]).toEqual([1, 1]);
    const spent = (x: GameState) => Object.values(x.players.alice!.pool).reduce((a, b) => a + (b as number), 0);
    mana(s);
    const t = activate(s, id, /sleight/, {}, color('W'));
    expect([counters(t, id, 'sleight'), spent(s) - spent(t), hurt(t)]).toEqual([2, 1, 1]);
    const u = activate(t, id, /sleight/, {}, color('G'));
    expect([spent(t) - spent(u), hurt(u)]).toEqual([2, 2]);
  });

  it('Mirror Golem, All Good Things...: the types of what is exiled', () => {
    const g = game(['Mirror Golem', BEAR, free('Zip', 'Instant', 'You gain 1 life.'), free('Poke', 'Instant', 'Poke deals 1 damage to target creature.')]);
    mana(g);
    const dead = yard(g, 'Zip');
    const { g: s, id } = say(g, 'Mirror Golem', {}, { ...yes, ...onto(dead) });
    refused(() => say(s, 'Poke', aim(id)));
    const saga = (...names: string[]) => {
      const h = game(['All Good Things...', BEAR, free('Zip', 'Instant', 'You gain 1 life.'), beast('Golem', 'Golem', '{0}', { type_line: 'Artifact Creature — Golem' }), free('Rock', 'Artifact')]);
      mana(h);
      const { g: t, id: x } = say(h, 'All Good Things...', {}, first);
      for (const n of names) t.objects[give(t, 'alice', n, 'exile')]!.exiledBy = { id: x, zcc: t.objects[x]!.zcc } as never;
      for (const y of t.zones.exile) if (!names.includes(t.cards[t.objects[y]!.card]!.name)) t.objects[y]!.exiledBy = undefined as never;
      t.objects[x]!.counters.lore = 3;
      return life(mine(t, first), 'alice')[0]! - 20;
    };
    expect([saga('Bear', 'Golem'), saga('Bear', 'Zip'), saga('Bear', 'Golem', 'Rock')]).toEqual([10, 0, 0]);
  });

  it('Power Leak, Errant Minion: mana for less of it', () => {
    for (const [name, host] of [['Power Leak', 'Oath'], ['Errant Minion', 'Bear']] as const) {
      const g = game([name, BEAR, free('Oath', 'Enchantment')]);
      const id = field(g, host);
      wear(g, name, id, 'bob');
      const s = settle(later(g), calm, (x) => x.active === 'alice' && x.step === 'upkeep');
      mana(s);
      const at = (x: number) => life(settle(structuredClone(s), { pay: { kind: 'pay', pay: x > 0, x } as never }, (y) => !y.stack.length && !y.pending), 'alice')[0];
      expect([at(0), at(1), at(2)]).toEqual([18, 19, 20]);
    }
  });

  it('Seraph, Krovikan Vampire: they serve whoever killed them', () => {
    for (const name of ['Seraph', 'Krovikan Vampire']) {
      const g = game([name, beast('Bird', 'Bird', '{0}', { oracle_text: 'Flying', keywords: ['Flying'] }), card('Take', 'Sorcery', '{0}', 'Gain control of target creature.')]);
      const [killer, bear, other] = [field(g, name), field(g, 'Bird', 'bob'), field(g, 'Bird', 'bob')];
      const met = until(blocking(g, [killer], [[bear, killer]]), 'alice', 'main2');
      expect(zones(met, bear, other)).toEqual(['graveyard', 'battlefield']);
      const s = later(dies(met, other));
      expect([zones(s, bear, other), owner(s, bear)]).toEqual([['battlefield', 'graveyard'], ['alice']]);
      expect(zones(dies(structuredClone(s), killer), bear)).toEqual(['graveyard']);
      expect(zones(say(s, 'Take', aim(killer), {}, 'hand', 'bob').g, bear, killer)).toEqual(['graveyard', 'battlefield']);
    }
  });

  it('Gurzigost, Monstrous Hound, Dwarven Catapult', () => {
    const g = game(['Gurzigost', BEAR]);
    const id = field(g, 'Gurzigost');
    const dead = [yard(g, 'Bear'), yard(g, 'Bear')];
    const s = upkeep(g, { ...pay(true), ...picks((p) => p.candidates) });
    expect([zone(s, id), deck(s).slice(-2).sort()]).toEqual(['battlefield', dead.slice().sort()]);
    expect(zone(upkeep(s, pay(true)), id)).toBe('graveyard');
    mana(s);
    give(s, 'alice', 'Bear', 'hand');
    const use = activate(s, id, /weren't blocked/, {}, bin);
    expect(now(use, id).rules.has('assign_as_unblocked')).toBe(true);
    const h = game(['Monstrous Hound']);
    const hound = field(h, 'Monstrous Hound');
    lands(h, 'alice', 2);
    lands(h, 'bob', 2);
    refused(() => attacking(structuredClone(h), [hound]));
    lands(h, 'alice', 1);
    attacking(h, [hound]);
    const c = game(['Dwarven Catapult', TITAN, BEAR]);
    mana(c);
    const foes = [field(c, 'Titan', 'bob'), field(c, 'Titan', 'bob'), field(c, 'Titan', 'bob')];
    const own = field(c, 'Titan');
    const shot = say(c, 'Dwarven Catapult', { x: 8, ...at_('bob') }).g;
    expect([...foes, own].map((x) => shot.objects[x]!.damage)).toEqual([2, 2, 2, 0]);
  });
});
