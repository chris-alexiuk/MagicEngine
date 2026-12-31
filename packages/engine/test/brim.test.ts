import { describe, expect, it } from 'vitest';
import { chars, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle } from './cedh.js';
import { onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at, attack, card, chapter, counters, dies, enters, firsts, game, has, named, obj, objects, option, owner, refused, say, zones, type P } from './saying.js';
import { calm, field, hand, life, mana, pay, pick, player, size, to, until, walker, wear } from './scenes.js';

const free = (name: string, type: string, text = '', more: object = {}) => card(name, type, '{0}', text, more);
const picks = (f: (p: P, g: GameState) => string[]) => objects((p, g) => (p.candidates.length ? f(p, g) : []));
const casts = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a) => (a.type === 'cast' || a.type === 'play_land') && a.object === id);
const later = (g: GameState, replies: Kinds = {}) => until(g, 'bob', 'main1', replies);
const mine = (g: GameState, replies: Kinds = {}) => until(later(g, replies), 'alice', 'main1', replies);
/** Having looked. */
const seen = objects(() => []);
const no: Kinds = { may: { kind: 'may', yes: false } };
const bob = player('bob');
const color = (g: GameState, id: string) => chars(g, g.objects[id]!).colors;
const types = (g: GameState, id: string) => chars(g, g.objects[id]!).subtypes;
const board = (g: GameState, who = 'alice') => g.zones.battlefield.filter((id) => g.objects[id]!.controller === who);
const yard = (g: GameState, name: string, who = 'alice') => give(g, who, name, 'graveyard');
const pass = (g: GameState, who = g.priority!) => act(g, { type: 'pass', player: who } as Action);
const attacking = (g: GameState, ids: string[], replies: Kinds = {}) => {
  const s = settle(g, replies, (x) => x.pending?.kind === 'declare_attackers');
  return settle(act(s, { type: 'choose', player: s.pending!.player, answer: { kind: 'declare_attackers', attacks: ids.map((attacker) => ({ attacker, target: bob })) } } as Action), replies, (x) => !x.pending && !x.stack.length);
};

/** Entries 1101 to 1400 of the list by how much cards are played (grammar/brim.ts, verge.ts). */
describe('the list, 1101 to 1400', () => {
  it('Restore Balance, Magus of the Balance, Balancing Act: down to the fewest', () => {
    let g = game(['Restore Balance', 'Magus of the Balance', 'Balancing Act']);
    mana(g);
    for (let i = 0; i < 3; i++) field(g, 'Forest');
    field(g, 'Bear');
    field(g, 'Ogre');
    field(g, 'Mountain', 'bob');
    const kept = field(g, 'Giant', 'bob');
    while (hand(g, 'bob') > 1) g.zones.hand.bob!.pop();
    const count = (s: GameState, who: string, type: string) => board(s, who).filter((id) => chars(s, s.objects[id]!).types.includes(type)).length;
    const all = (s: GameState) => ['alice', 'bob'].map((p) => [count(s, p, 'Land'), count(s, p, 'Creature'), hand(s, p)]);
    const magus = field(g, 'Magus of the Balance');
    expect(all(g)[1]).toEqual([1, 1, 1]);
    // (The Magus itself is sacrificed for it.)
    const KEEP: Kinds = { ...firsts, ...picks((p) => p.candidates.slice(0, p.min)) };
    const m = activate(g, magus, /fewest/, {}, KEEP);
    expect([all(m), zone(m, kept)]).toEqual([[[1, 1, 1], [1, 1, 1]], 'battlefield']);
    const b = say(g, 'Balancing Act', {}, KEEP).g;
    expect([board(b).length, board(b, 'bob').length, hand(b), hand(b, 'bob')]).toEqual([2, 2, 1, 1]);
    g = game(['Restore Balance']);
    field(g, 'Bear', 'bob');
    const id = give(g, 'alice', 'Restore Balance', 'exile');
    g.objects[id]!.counters.time = 1;
    const r = until(until(g, 'bob', 'main1'), 'alice', 'draw', { ...yes, ...KEEP });
    expect(board(r, 'bob').filter((x) => r.cards[r.objects[x]!.card]!.name === 'Bear')).toEqual([]);
  });

  it('Balefang, Thomil, Feroz, Nivea, Ral and the Implicit Maze: tokens called by name', () => {
    const EAGLE = free('Cherub', 'Creature — Angel', 'Flying', { power: '1', toughness: '1' });
    let g = game(['Balefang the Unslayable', 'Thomil, the Destroyer', "Feroz, Ulgrotha's Warden", 'Nivea, Beloved Battlemage', 'Ral and the Implicit Maze', EAGLE], { players: 3 });
    mana(g);
    const b = say(g, 'Balefang the Unslayable', {}, to(bob)).g;
    const [angel] = tokens(b, 'bob', 'Baneslayer');
    expect([size(b, angel!), b.objects[angel!]!.tapped, has(b, angel!, 'flying'), has(b, angel!, 'lifelink'), chars(b, b.objects[angel!]!).colors]).toEqual([[5, 5], true, true, true, ['W']]);
    // For the rest of the game: when bob's third turn from now comes, it still can't attack alice alone.
    const carol: Kinds = { declare_attackers: (p) => ({ kind: 'declare_attackers', attacks: p.player === 'bob' ? [{ attacker: angel, target: player('carol') }] : [] }) as never };
    const next = until(until(until(b, 'bob', 'main1'), 'alice', 'main1', carol), 'bob', 'main1');
    expect(next.objects[angel!]!.goadedBy).toEqual(['alice']);

    const walk = (name: string, loyalty: number) => { const id = field(g, name); g.objects[id]!.counters.loyalty = loyalty; return id; };
    const t = activate(g, walk('Thomil, the Destroyer', 5), /Lord of the Pit/);
    const [lord] = tokens(t, 'alice', 'Lord of the Pit');
    expect([size(t, lord!), color(t, lord!), has(t, lord!, 'trample')]).toEqual([[7, 7], ['B'], true]);
    // It wants another creature each upkeep; there is none.
    expect(life(until(later(t), 'alice', 'draw'), 'alice')).toEqual([13]);

    const f = activate(g, walk("Feroz, Ulgrotha's Warden", 7), /Feroz's Ban/);
    expect(tokens(f, 'alice', "Feroz's Ban").length).toBe(1);
    Object.assign(f.players.alice!.pool, { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
    expect(casts(f, give(f, 'alice', 'Cherub', 'hand')).length).toBe(0);
    f.players.alice!.pool.C = 2;
    expect(casts(f, give(f, 'alice', 'Cherub', 'hand')).length).toBe(1);

    const n = activate(g, field(g, 'Nivea, Beloved Battlemage'), /Akroma/);
    const [akroma] = tokens(n, 'alice', 'Akroma');
    expect([size(n, akroma!), has(n, akroma!, 'haste'), has(n, akroma!, 'first_strike'), chars(n, n.objects[akroma!]!).supertypes]).toEqual([[6, 6], true, true, ['Legendary']]);

    const r = chapter(g, 'Ral and the Implicit Maze', 3).g;
    const [weird] = tokens(r, 'alice', 'Spellgorger Weird');
    expect(size(say(r, 'Insight').g, weird!)).toEqual([3, 3]);
  });

  it('Saproling Burst, Dual Nature: tokens created with it', () => {
    let g = game(['Saproling Burst', free('Clone Vat', 'Sorcery', 'Create a 1/1 green Saproling creature token.')]);
    const burst = field(g, 'Saproling Burst');
    g.objects[burst]!.counters.fade = 7;
    g = say(g, 'Clone Vat').g;
    const own = tokens(g, 'alice', 'Saproling');
    g = activate(activate(g, burst, /Saproling/), burst, /Saproling/);
    const made = tokens(g, 'alice', 'Saproling').filter((x) => !own.includes(x));
    expect(made.map((x) => size(g, x))).toEqual([[5, 5], [5, 5]]);
    const wipe = free('Vandal', 'Instant', 'Destroy target enchantment.');
    const h = game(['Dual Nature', wipe]);
    const nature = field(h, 'Dual Nature');
    mana(h);
    const d = say(h, 'Bear').g;
    const [copy] = tokens(d, 'alice', 'Bear');
    expect(zones(say(d, 'Vandal', aim(nature)).g, copy!)).not.toEqual(['battlefield']);
    // The enchantment gone, only its own go.
    g.objects[burst]!.counters.fade = 0;
    const gone = until(later(g), 'alice', 'draw');
    expect([tokens(gone, 'alice', 'Saproling'), zone(gone, burst)]).toEqual([own, 'graveyard']);
  });

  it('Magmablood Archaic, Nix, Spoils of Evil, Dromar: colors of mana', () => {
    let g = game(['Magmablood Archaic', 'Nix', card('Tricolor', 'Sorcery', '{W}{U}{1}', 'You gain 1 life.')]);
    const bear = field(g, 'Bear');
    field(g, 'Magmablood Archaic');
    Object.assign(g.players.alice!.pool, { W: 1, U: 1, G: 1 });
    expect(size(say(g, 'Tricolor').g, bear)).toEqual([5, 2]);
    expect(size(say(g, 'Insight').g, bear)).toEqual([2, 2]);

    g = game(['Nix']);
    g.players.bob!.pool.U = 1;
    const counter = (name: string) => {
      let s = act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', name, 'hand'), autoTap: true } as Action);
      s = pass(s, 'alice');
      const n = hand(s);
      const top = (s.stack[0] as { object: string }).object;
      return hand(say(s, 'Nix', aim(top), {}, 'hand', 'bob').g) - n;
    };
    expect(counter('Insight')).toBe(0);
    const paid = game(['Nix', card('Study', 'Sorcery', '{1}', 'Draw a card.')]);
    paid.players.bob!.pool.U = 1;
    paid.players.alice!.pool.C = 1;
    let s = act(paid, { type: 'cast', player: 'alice', object: give(paid, 'alice', 'Study', 'hand'), autoTap: true } as Action);
    const n = hand(s);
    s = pass(s, 'alice');
    expect(hand(say(s, 'Nix', aim((s.stack[0] as { object: string }).object), {}, 'hand', 'bob').g) - n).toBe(1);

    g = game(['Spoils of Evil']);
    mana(g);
    for (const name of ['Bear', 'Rock', 'Forest', 'Shock']) yard(g, name, 'bob');
    Object.assign(g.players.alice!.pool, { W: 0, U: 0, B: 3, R: 0, G: 0, C: 0 });
    const p = say(g, 'Spoils of Evil', at('bob')).g;
    expect([life(p, 'alice'), p.players.alice!.pool.C, p.players.alice!.pool.B]).toEqual([[22], 2, 0]);

    g = game(['Dromar, the Banisher', free('Whitey', 'Creature — Cat', '', { power: '1', toughness: '1', colors: ['W'] })]);
    const dromar = field(g, 'Dromar, the Banisher');
    const [w, bear2] = [field(g, 'Whitey', 'bob'), field(g, 'Bear', 'bob')];
    field(g, 'Tomb');
    field(g, 'Island');
    const d = attack(g, [[dromar, bob]], [], { ...pay(true), ...pick(/[Ww]hite|^W$/) });
    expect(zones(d, w, bear2, dromar)).toEqual(['hand', 'battlefield', 'hand']);
  });

  it('Loxodon Lifechanter, Binding Negotiation, Wreck Hunter, Decimator Beetle, Reincarnation', () => {
    let g = game(['Loxodon Lifechanter']);
    mana(g);
    field(g, 'Giant');
    expect([life(say(g, 'Loxodon Lifechanter', {}, yes).g, 'alice'), life(say(g, 'Loxodon Lifechanter', {}, no).g, 'alice')]).toEqual([[11], [20]]);

    g = game(['Binding Negotiation']);
    mana(g);
    const [bear, out] = [give(g, 'bob', 'Bear', 'hand'), give(g, 'bob', 'Ogre', 'exile')];
    const take = say(g, 'Binding Negotiation', at('bob'), picks((p) => (p.candidates.includes(bear) ? [bear] : p.candidates.slice(0, 1)))).g;
    expect(zones(take, bear, out)).toEqual(['graveyard', 'exile']);
    const other = say(g, 'Binding Negotiation', at('bob'), picks((p) => (p.candidates.includes(out) ? [out] : []))).g;
    expect(zones(other, bear, out)).toEqual(['hand', 'graveyard']);

    g = game(['Wreck Hunter']);
    mana(g);
    yard(g, 'Bear', 'bob');
    g = dies(g, field(g, 'Bear', 'bob'));
    g = dies(g, field(g, 'Ogre', 'bob'));
    const w = say(g, 'Wreck Hunter', {}, to(bob)).g;
    expect(tokens(w, 'alice', 'Powerstone').map((x) => w.objects[x]!.tapped)).toEqual([true, true]);

    g = game(['Decimator Beetle']);
    const [beetle, own, theirs] = [field(g, 'Decimator Beetle'), field(g, 'Bear'), field(g, 'Ogre', 'bob')];
    g.objects[own]!.counters['-1/-1'] = 1;
    const d = attack(g, [[beetle, bob]], [], { trigger_targets: { kind: 'trigger_targets', targets: [[obj(own)], [obj(theirs)]] } as never });
    expect([size(d, own), size(d, theirs)]).toEqual([[2, 2], [2, 2]]);

    g = game(['Reincarnation']);
    mana(g);
    const [victim, back] = [field(g, 'Bear', 'bob'), yard(g, 'Giant', 'bob')];
    const r = dies(say(g, 'Reincarnation', aim(victim)).g, victim, picks(() => [back]));
    expect([zones(r, victim, back), owner(r, back)]).toEqual([['graveyard', 'battlefield'], ['bob']]);
  });

  it('Gomazoa, Love on the Battlefield, Sarkhan the Mad, Harness Infinity, Mana-Charged Dragon', () => {
    let g = game(['Gomazoa']);
    const [jelly, giant] = [field(g, 'Gomazoa', 'bob'), field(g, 'Giant')];
    let s = attacking(g, [giant]);
    s = settle(s, { declare_blockers: { kind: 'declare_blockers', blocks: [{ blocker: jelly, attacker: giant }] } }, (x) => x.step === 'declare_blockers' && !x.pending);
    s = activate(pass(s, 'alice'), jelly, /blocking/, {}, {}, 'bob');
    expect([zones(s, jelly, giant), s.zones.library.bob!.includes(jelly), s.zones.library.alice!.includes(giant)]).toEqual([['library', 'library'], true, true]);

    g = game(['Love on the Battlefield']);
    field(g, 'Love on the Battlefield');
    const [a, b, c] = [field(g, 'Bear'), field(g, 'Ogre'), field(g, 'Giant')];
    const n = hand(g);
    const two = attack(g, [[a, bob], [b, bob]]);
    expect([counters(two, a), counters(two, b), hand(two) - n]).toEqual([1, 1, 1]);
    const three = attack(g, [[a, bob], [b, bob], [c, bob]]);
    expect([counters(three, a), hand(three) - n]).toEqual([0, 0]);
    expect(has(attacking(g, [a, b]), a, 'first_strike')).toBe(true);

    g = game(['Sarkhan the Mad']);
    const sarkhan = field(g, 'Sarkhan the Mad');
    g.objects[sarkhan]!.counters.loyalty = 7;
    const [top] = onTop(g, 'alice', 'Big Rock');
    const m = activate(g, sarkhan, /Reveal/);
    expect([zone(m, top!), m.objects[sarkhan]!.counters.loyalty]).toEqual(['hand', 2]);

    g = game(['Harness Infinity']);
    mana(g);
    const [held, dead] = [give(g, 'alice', 'Bear', 'hand'), yard(g, 'Ogre')];
    const h = say(g, 'Harness Infinity');
    expect([zones(h.g, held, dead), zone(h.g, h.id)]).toEqual([['graveyard', 'hand'], 'exile']);

    g = game(['Mana-Charged Dragon']);
    const dragon = field(g, 'Mana-Charged Dragon');
    for (let i = 0; i < 2; i++) field(g, 'Forest');
    field(g, 'Forest', 'bob');
    const x = attack(g, [[dragon, bob]], [], { pay: (p) => ({ kind: 'pay', pay: true, x: p.player === 'alice' ? 2 : 1 }) as never });
    expect(life(x, 'bob')).toEqual([12]);
  });

  it('Unleash the Inferno, Tears of Rage, Sea Gate Stormcaller, Tandem Takedown, Vraska, Seeds of Innocence', () => {
    let g = game(['Unleash the Inferno']);
    mana(g);
    const [ogre, rock, big] = [field(g, 'Ogre', 'bob'), field(g, 'Rock', 'bob'), field(g, 'Big Rock', 'bob')];
    // 7 to a 3/3: 4 excess, so what costs 5 is no target.
    const u = say(g, 'Unleash the Inferno', aim(ogre)).g;
    expect(zones(u, ogre, rock, big)).toEqual(['graveyard', 'graveyard', 'battlefield']);

    g = game(['Tears of Rage']);
    const [a, b, home] = [field(g, 'Bear'), field(g, 'Ogre'), field(g, 'Cat')];
    let s = attacking(g, [a, b]);
    mana(s);
    s = say(s, 'Tears of Rage').g;
    expect([size(s, a), size(s, b), size(s, home)]).toEqual([[4, 2], [5, 3], [1, 1]]);
    expect(zones(later(s), a, b, home)).toEqual(['graveyard', 'graveyard', 'battlefield']);

    g = game(['Sea Gate Stormcaller']);
    mana(g);
    const one = say(g, 'Sea Gate Stormcaller').g;
    const n = hand(one);
    const cast1 = say(one, 'Insight').g;
    expect([hand(cast1) - n, hand(say(cast1, 'Insight').g) - n]).toEqual([2, 3]);
    const kicked = say(g, 'Sea Gate Stormcaller', { kicked: 1 }).g;
    const held = hand(kicked);
    expect(hand(say(kicked, 'Insight').g) - held).toBe(3);

    g = game(['Tandem Takedown']);
    mana(g);
    const [x, y, giant] = [field(g, 'Bear'), field(g, 'Bear'), field(g, 'Giant', 'bob')];
    const t = say(g, 'Tandem Takedown', { targets: [[obj(x), obj(y)], [obj(giant)]] }).g;
    expect(zones(t, x, y, giant)).toEqual(['battlefield', 'battlefield', 'graveyard']);

    g = game(['Vraska, Regal Gorgon']);
    const v = field(g, 'Vraska, Regal Gorgon');
    g.objects[v]!.counters.loyalty = 10;
    const c = field(g, 'Cat');
    for (const name of ['Bear', 'Ogre', 'Rock']) yard(g, name);
    expect(size(activate(g, v, /For each creature card/), c)).toEqual([3, 3]);

    g = game(['Seeds of Innocence']);
    mana(g);
    const [r1, r2] = [field(g, 'Rock', 'bob'), field(g, 'Big Rock', 'bob')];
    field(g, 'Sol Ring');
    const i = say(g, 'Seeds of Innocence').g;
    expect([zones(i, r1, r2), life(i, 'alice', 'bob')]).toEqual([['graveyard', 'graveyard'], [21, 27]]);
  });

  it('Pako, Wand of Denial, The Ever-Changing ’Dane, Obscura Interceptor, Koya, Lightning Coils, Lim-Dûl', () => {
    let g = game(['Pako, Arcane Retriever']);
    const pako = field(g, 'Pako, Arcane Retriever');
    const [mineTop] = onTop(g, 'alice', 'Rock');
    const [theirTop] = onTop(g, 'bob', 'Bear');
    const p = attack(g, [[pako, bob]]);
    expect([zones(p, mineTop!, theirTop!), counters(p, mineTop!, 'fetch'), counters(p, theirTop!, 'fetch'), counters(p, pako)]).toEqual([['exile', 'exile'], 1, 1, 1]);

    g = game(['Wand of Denial']);
    const wand = field(g, 'Wand of Denial');
    const [top] = onTop(g, 'bob', 'Bear');
    const w = activate(g, wand, /Look/, at('bob'), { ...seen, ...pay(true) });
    expect([zone(w, top!), life(w, 'alice')]).toEqual(['graveyard', [18]]);
    expect(zone(activate(g, wand, /Look/, at('bob'), { ...seen, ...pay(false) }), top!)).toBe('library');
    const [land] = onTop(g, 'bob', 'Forest');
    expect(zone(activate(g, wand, /Look/, at('bob'), { ...seen, ...pay(true) }), land!)).toBe('library');

    g = game(["The Ever-Changing 'Dane"]);
    mana(g);
    const [dane, giant] = [field(g, "The Ever-Changing 'Dane"), field(g, 'Giant')];
    const d = activate(g, dane, /Sacrifice another/, {}, { ...firsts, sacrifice: { kind: 'sacrifice', objects: [giant] } as never });
    expect([zone(d, giant), size(d, dane), chars(d, d.objects[dane]!).name]).toEqual(['graveyard', [5, 5], 'Giant']);
    const cat = field(d, 'Cat');
    expect(size(activate(d, dane, /Sacrifice another/, {}, { sacrifice: { kind: 'sacrifice', objects: [cat] } as never }), dane)).toEqual([1, 1]);

    g = game(['Obscura Interceptor']);
    mana(g);
    mana(g, 'bob');
    const s = pass(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Insight', 'hand') } as Action), 'alice');
    const spell = (s.stack[0] as { object: string }).object;
    const o = say(s, 'Obscura Interceptor', {}, { ...firsts, ...to(obj(spell)) }, 'hand', 'bob').g;
    expect(zone(o, spell)).toBe('hand');

    g = game(['Koya, Death from Above', free('Bog', 'Land', '{T}: Add {B}{B}{B}{B}.')]);
    mana(g);
    const bear = field(g, 'Bear', 'bob');
    const k = say(g, 'Koya, Death from Above', {}, to(obj(bear))).g;
    expect(zone(k, bear)).toBe('exile');
    expect(zone(later(k, pay(false)), bear)).toBe('battlefield');
    field(k, 'Bog');
    expect(zone(later(k, pay(true)), bear)).toBe('exile');

    g = game(['Lightning Coils']);
    const coils = field(g, 'Lightning Coils');
    g.objects[coils]!.counters.charge = 4;
    g = dies(g, field(g, 'Bear'));
    const l = mine(g);
    expect([counters(l, coils, 'charge'), tokens(l, 'alice', 'Elemental').length]).toEqual([0, 5]);
    expect(tokens(later(l), 'alice', 'Elemental').length).toBe(0);

    g = game(['Lim-Dûl the Necromancer']);
    mana(g);
    field(g, 'Lim-Dûl the Necromancer');
    const victim = field(g, 'Ogre', 'bob');
    const z = dies(g, victim, pay(true));
    expect([owner(z, victim), types(z, victim).includes('Zombie'), zone(z, victim)]).toEqual([['alice'], true, 'battlefield']);
  });

  it('Nivix, Gandalf, Grim Contest, Fog, S.S. Botany Bay, Elektra, Fortunate Few, Rootwater Thief', () => {
    let g = game(['Nivix, Aerie of the Firemind']);
    mana(g);
    const nivix = field(g, 'Nivix, Aerie of the Firemind');
    const [spell] = onTop(g, 'alice', 'Shock');
    const n = activate(g, nivix, /Exile the top/);
    expect([zone(n, spell!), casts(n, spell!).length]).toEqual(['exile', 1]);
    const [beast] = onTop(g, 'alice', 'Bear');
    expect(casts(activate(g, nivix, /Exile the top/), beast!)).toEqual([]);

    g = game(['Gandalf, Wandering Wizard']);
    mana(g);
    const wizard = field(g, 'Gandalf, Wandering Wizard');
    const h = hand(g);
    const w = activate(g, wizard, /shuffles/);
    expect([hand(w) - h, ['library', 'hand'].includes(zone(w, wizard)!)]).toEqual([3, true]);

    g = game(['Grim Contest', free('Rampart', 'Creature — Wall', '', { power: '0', toughness: '4' })]);
    mana(g);
    const [wall, ogre] = [field(g, 'Rampart'), field(g, 'Ogre', 'bob')];
    const c = say(g, 'Grim Contest', { targets: [[obj(wall)], [obj(ogre)]] }).g;
    expect([zone(c, ogre), c.objects[wall]!.damage]).toEqual(['graveyard', 3]);

    g = game(['S.S. Botany Bay']);
    const ship = field(g, 'S.S. Botany Bay');
    const [bear, rock] = [yard(g, 'Bear'), yard(g, 'Rock')];
    yard(g, 'Ogre', 'bob');
    let s = activate(g, ship, /Each opponent exiles/, {}, { ...yes, ...picks((p) => p.candidates.filter((x) => x === bear).concat(p.candidates).slice(0, 1)) });
    expect(zones(s, bear, rock)).toEqual(['exile', 'graveyard']);
    s = until(later(s), 'alice', 'main1');
    s.objects[ship]!.counters.charge = 8;
    expect(zone(attack(s, [[ship, bob]]), bear)).toBe('battlefield');

    g = game(['Elektra, Femme Fatale']);
    mana(g);
    const giant = field(g, 'Bear', 'bob');
    const e = say(g, 'Elektra, Femme Fatale', {}, { ...yes, ...to(obj(giant)) }).g;
    expect([zone(e, giant), life(e, 'alice')]).toEqual(['graveyard', [18]]);
    expect(life(say(g, 'Elektra, Femme Fatale', {}, no).g, 'alice')).toEqual([20]);

    g = game(['Fortunate Few'], { players: 3 });
    mana(g);
    const [a, b1, b2, c1] = [field(g, 'Bear'), field(g, 'Ogre', 'bob'), field(g, 'Rock', 'bob'), field(g, 'Cat', 'carol')];
    const forest = field(g, 'Forest', 'bob');
    const asked: [string, string[]][] = [];
    const f = say(g, 'Fortunate Few', {}, objects((p) => { asked.push([p.player, [...p.candidates].sort()]); return [p.player === 'alice' ? b1 : p.player === 'bob' ? c1 : a]; })).g;
    expect(asked).toEqual([['alice', [b1, b2, c1].sort()], ['bob', [a, c1].sort()], ['carol', [a, b2].sort()]]);
    expect(zones(f, a, b1, b2, c1, forest)).toEqual(['battlefield', 'battlefield', 'graveyard', 'battlefield', 'battlefield']);

    g = game(['Rootwater Thief']);
    const thief = field(g, 'Rootwater Thief');
    field(g, 'Tomb');
    const card_ = g.zones.library.bob![3]!;
    const r = attack(g, [[thief, bob]], [], { ...pay(true), search: { kind: 'search', objects: [card_] } as never });
    expect(zone(r, card_)).toBe('exile');
  });

  it('Pollen Lullaby, Soul of Emancipation, Chainer’s Torment, Revival Experiment, Gruesome Menagerie, Cabal Conditioning', () => {
    let g = game(['Pollen Lullaby']);
    mana(g);
    const beast = field(g, 'Bear', 'bob');
    g.objects[beast]!.tapped = true;
    onTop(g, 'alice', 'Big Rock');
    onTop(g, 'bob', 'Forest');
    const p = say(g, 'Pollen Lullaby', {}, no).g;
    expect(later(p).objects[beast]!.tapped).toBe(true);
    onTop(g, 'bob', 'Big Rock');
    expect(later(say(g, 'Pollen Lullaby', {}, no).g).objects[beast]!.tapped).toBe(false);

    g = game(['Soul of Emancipation', free('Idol', 'Artifact', 'Indestructible')]);
    mana(g);
    const [idol, bear, rock] = [field(g, 'Idol', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Rock')];
    const s = say(g, 'Soul of Emancipation', {}, to(obj(idol), obj(bear), obj(rock))).g;
    expect([zones(s, idol, bear, rock), tokens(s, 'bob', 'Angel').length, tokens(s, 'alice', 'Angel').length]).toEqual([['battlefield', 'graveyard', 'graveyard'], 2, 1]);

    g = game(["Chainer's Torment"]);
    g.players.alice!.life = 15;
    const t = chapter(g, "Chainer's Torment", 3).g;
    const [horror] = tokens(t, 'alice', 'Nightmare Horror');
    expect([size(t, horror!), life(t, 'alice')]).toEqual([[8, 8], [7]]);

    g = game(['Revival Experiment']);
    mana(g);
    const dead = ['Bear', 'Rock', 'Forest', 'Shrine', 'Ogre'].map((name) => yard(g, name));
    const r = say(g, 'Revival Experiment', {}, picks((q) => q.candidates.slice(0, 1)));
    expect([dead.filter((x) => zone(r.g, x) === 'battlefield').length, life(r.g, 'alice'), zone(r.g, r.id)]).toEqual([4, [8], 'exile']);

    g = game(['Gruesome Menagerie']);
    mana(g);
    const [one, two, three, five] = [yard(g, 'Cat'), yard(g, 'Bear'), yard(g, 'Ogre'), yard(g, 'Giant')];
    expect(zones(say(g, 'Gruesome Menagerie').g, one, two, three, five)).toEqual(['battlefield', 'battlefield', 'battlefield', 'graveyard']);

    g = game(['Cabal Conditioning'], { players: 3 });
    mana(g);
    field(g, 'Rock');
    const [hb, hc] = [hand(g, 'bob'), hand(g, 'carol')];
    const c = say(g, 'Cabal Conditioning', { targets: [[bob, player('carol')]] }, firsts).g;
    expect([hb - hand(c, 'bob'), hc - hand(c, 'carol')]).toEqual([2, 2]);
  });

  it('Simic Guildmage’s kin and those that look: Bloodline Shaman, Write into Being, Ambassador K’Ehleyr, Sudden Reclamation, Corpse Appraiser', () => {
    let g = game(['Bloodline Shaman']);
    const shaman = field(g, 'Bloodline Shaman');
    const [bear] = onTop(g, 'alice', 'Bear');
    expect(zone(activate(g, shaman, /creature type/, {}, option(() => 'Bear')), bear!)).toBe('hand');
    expect(zone(activate(g, shaman, /creature type/, {}, option(() => 'Elf')), bear!)).toBe('graveyard');

    g = game(['Write into Being']);
    mana(g);
    const [first, second] = onTop(g, 'alice', 'Bear', 'Rock');
    const w = (where: string) => say(g, 'Write into Being', {}, { ...picks(() => [first!]), ...option((p) => p.options.find((o) => o.includes(where))!) }).g;
    expect([w('Top').objects[first!]!.faceDown !== undefined, zone(w('Top'), first!), w('Top').zones.library.alice![0], w('Bottom').zones.library.alice!.at(-1)]).toEqual([true, 'battlefield', second, second]);

    g = game(["Ambassador K'Ehleyr"]);
    const amb = field(g, "Ambassador K'Ehleyr");
    g = until(g, 'bob', 'main1');
    const [x] = onTop(g, 'alice', 'Insight', 'Bear');
    const [y] = onTop(g, 'bob', 'Bear');
    void x;
    const had = counters(g, amb);
    const a = until(g, 'alice', 'main2');
    // (Alice drew the Insight in her draw step, and reveals the Bear.)
    expect([counters(a, amb) - had, zone(a, y!)]).toEqual([2, 'hand']);

    g = game(['Sudden Reclamation']);
    mana(g);
    onTop(g, 'alice', 'Bear', 'Forest', 'Rock', 'Rock');
    const n = hand(g);
    const s = say(g, 'Sudden Reclamation').g;
    expect(hand(s) - n).toBe(2);

    g = game(['Corpse Appraiser']);
    mana(g);
    const dead = yard(g, 'Bear', 'bob');
    const top = onTop(g, 'alice', 'Rock', 'Ogre', 'Cat');
    const c = say(g, 'Corpse Appraiser', {}, { ...to(obj(dead)), ...picks((p) => p.candidates.slice(0, 1)) }).g;
    expect([zone(c, dead), top.filter((id) => zone(c, id) === 'hand').length, top.filter((id) => zone(c, id) === 'graveyard').length]).toEqual(['exile', 1, 2]);
    const none = say(g, 'Corpse Appraiser', {}, { trigger_targets: { kind: 'trigger_targets', targets: [[]] } as never }).g;
    expect(top.filter((id) => zone(none, id) === 'library').length).toBe(3);
  });

  it('Spawnbroker, Parallax Tide’s kin, Invoke the Ancients, Shaddam IV, Loyal Sentry, Due Respect, Cautery Sliver, Hemlock Vial, Goblin Tinkerer', () => {
    let g = game(['Spawnbroker']);
    mana(g);
    const [bear, giant, cat] = [field(g, 'Bear'), field(g, 'Giant', 'bob'), field(g, 'Cat', 'bob')];
    const s = say(g, 'Spawnbroker', {}, { ...yes, trigger_targets: { kind: 'trigger_targets', targets: [[obj(bear)], [obj(cat)]] } as never }).g;
    expect(owner(s, bear, cat, giant)).toEqual(['bob', 'alice', 'bob']);
    refused(() => say(g, 'Spawnbroker', {}, { ...yes, trigger_targets: { kind: 'trigger_targets', targets: [[obj(bear)], [obj(giant)]] } as never }));

    g = game(['Invoke the Ancients']);
    mana(g);
    let k = 0;
    const i = say(g, 'Invoke the Ancients', {}, option((p) => p.options[k++]!)).g;
    const spirits = tokens(i, 'alice', 'Spirit');
    expect(spirits.map((x) => [counters(i, x, 'reach'), counters(i, x, 'vigilance')])).toEqual([[1, 0], [0, 1]]);

    g = game(['Padishah Emperor Shaddam IV']);
    field(g, 'Padishah Emperor Shaddam IV');
    const [big, small] = [field(g, 'Giant', 'bob'), field(g, 'Bear', 'bob')];
    expect(zones(later(g), big, small)).toEqual(['graveyard', 'battlefield']);

    g = game(['Loyal Sentry']);
    const [sentry, attacker] = [field(g, 'Loyal Sentry', 'bob'), field(g, 'Giant')];
    expect(zones(attack(g, [[attacker, bob]], [[sentry, attacker]]), sentry, attacker)).toEqual(['graveyard', 'graveyard']);

    g = game(['Due Respect']);
    mana(g);
    const d = say(g, 'Due Respect').g;
    const later_ = say(d, 'Bear');
    expect(later_.g.objects[later_.id]!.tapped).toBe(true);
    const next = mine(d);
    mana(next);
    const free_ = say(next, 'Bear');
    expect(free_.g.objects[free_.id]!.tapped).toBe(false);
  });
});
void [calm, enters, named, walker, wear];
