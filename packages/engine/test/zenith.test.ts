import { describe, expect, it } from 'vitest';
import { legalActions, viewFor, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give } from './helpers.js';
import { lands, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at as at_, card, counters, dies, game, has, obj, objects as objects_, option, owner, refused, say, zones } from './saying.js';
import { attacking, beast, blocking, bob, casts, ending, every, first, free, later, mine, no, now, onto, picks, plus, these, uses, yard } from './turns.js';
import { calm, field, hand, life, mana, pay, player, size, to, until } from './scenes.js';

const alice = player('alice');
const carol = player('carol');
const grave = (g: GameState, who = 'alice') => g.zones.graveyard[who]!.length;
const BEAR = beast('Bear', 'Bear');
const TITAN = beast('Titan', 'Giant', '{0}', { power: '7', toughness: '7' });
/** The first of what is found, as many as there may be. */
const find = (n: number, ...ids: string[]): Kinds => ({ search: ((p: { candidates: string[] }) => ({ kind: 'search', objects: [...ids, ...p.candidates.filter((x) => !ids.includes(x))].slice(0, n) })) as never });
const bin: Kinds = { discard: ((p: { player: string; count: number }, g: GameState) => ({ kind: 'discard', objects: g.zones.hand[p.player]!.slice(0, p.count) })) as never };
/** Whatever must attack does. */
const HAVE_TO: Kinds = { declare_attackers: ((p: { player: string }, g: GameState) => ({ kind: 'declare_attackers', attacks: g.zones.battlefield.filter((x) => g.objects[x]!.controller === p.player && !g.objects[x]!.tapped && (now(g, x).combat as { goaded?: boolean }[]).some((c) => c.goaded)).map((attacker) => ({ attacker, target: player(p.player === 'bob' ? 'alice' : 'bob') })) })) as never };
/** One at Bob, one at Carol. */
const both = (g: GameState, a: string, b: string, replies: Kinds = {}) => {
  const s = settle(g, replies, (x) => x.pending?.kind === 'declare_attackers');
  const go = act(s, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: a, target: bob }, { attacker: b, target: carol }] } } as never);
  return settle(go, replies, (x) => !x.pending && !x.stack.length);
};
const GIVE: Kinds = { sacrifice: ((p: { candidates: string[]; count: number }) => ({ kind: 'sacrifice', objects: p.candidates.slice(0, p.count) })) as never };
const SLAY_NOW = free('Slay Now', 'Instant', 'Destroy target creature.');
const deck = (g: GameState, who = 'alice') => g.zones.library[who]!;
/** What comes of it, whatever is rolled. */
const outcomes = <T,>(g: GameState, go: (x: GameState) => T, n = 60): string[] => {
  const out = new Set<string>();
  for (let seed = 1; seed < n; seed++) {
    const x = structuredClone(g);
    (x as unknown as { rng: number }).rng = seed * 7919;
    out.add(JSON.stringify(go(x)));
  }
  return [...out].sort();
};
/** Bob is to act in his main phase, with mana. */
const theirs = (g: GameState) => { const s = until(g, 'bob', 'main1'); mana(s, 'bob'); mana(s); return s; };

/** On down the list: grammar/zenith.ts, entries 610 to 830. */
describe('entries 610 to 830', () => {
  it('Tyrannical Pitlord: the chosen creature is its thrall', () => {
    const g = game(['Tyrannical Pitlord', BEAR]);
    mana(g);
    const [bear, other] = [field(g, 'Bear'), field(g, 'Bear')];
    const { g: s, id } = say(g, 'Tyrannical Pitlord', {}, these(bear));
    expect([size(s, bear), has(s, bear, 'flying'), size(s, other)]).toEqual([[5, 5], true, [2, 2]]);
    const gone = dies(s, id);
    expect(zones(gone, id, bear, other)).toEqual(['graveyard', 'graveyard', 'battlefield']);
  });

  it('Dauntless Bodyguard: for the one it was told to guard', () => {
    const g = game(['Dauntless Bodyguard', BEAR]);
    mana(g);
    const [bear, other] = [field(g, 'Bear'), field(g, 'Bear')];
    const { g: s, id } = say(g, 'Dauntless Bodyguard', {}, these(bear));
    const after = activate(s, id, /indestructible/);
    expect([has(after, bear, 'indestructible'), has(after, other, 'indestructible'), zone(after, id)]).toEqual([true, false, 'graveyard']);
  });

  it('Laquatus’s Champion, Soul Scourge: the same player gets it back', () => {
    for (const [name, n] of [["Laquatus's Champion", 6], ['Soul Scourge', 3]] as const) {
      const g = game([name], { players: 3 });
      mana(g);
      const { g: s, id } = say(g, name, {}, to(carol));
      const after = dies(s, id);
      expect([life(s, 'alice', 'bob', 'carol'), life(after, 'alice', 'bob', 'carol')]).toEqual([[20, 20, 20 - n], [20, 20, 20]]);
    }
  });

  it('Beast, Erudite Aerialist; La Forge, Thoughtful as Ever: what you put counters on this turn', () => {
    const g = game(['Beast, Erudite Aerialist', 'La Forge, Thoughtful as Ever', BEAR, free('Grow', 'Instant', 'Put a +1/+1 counter on target creature.'), free('Mark', 'Instant', 'Put a charge counter on target creature.')]);
    const [beast_, forge, bear] = [field(g, 'Beast, Erudite Aerialist'), field(g, 'La Forge, Thoughtful as Ever'), field(g, 'Bear')];
    plus(g, bear, 1);
    expect(has(g, beast_, 'flying')).toBe(false);
    const s = say(say(say(g, 'Grow', aim(beast_)).g, 'Mark', aim(forge)).g, 'Mark', aim(beast_)).g;
    expect([has(s, beast_, 'flying'), tokens(activate(s, forge, /Faerie/), 'alice', 'Faerie').length, has(later(s), beast_, 'flying')]).toEqual([true, 2, false]);
  });

  it('Riptide Replicator, Volrath’s Laboratory, Sarpadian Empires, Vol. VII: tokens as chosen', () => {
    const g = game(['Riptide Replicator', "Volrath's Laboratory", 'Sarpadian Empires, Vol. VII']);
    mana(g);
    const asks: Kinds = { as_enters: ((p: { choice: string }) => ({ kind: 'as_enters', choice: p.choice === 'color' ? 'R' : 'Goat' })) as never };
    const go = (name: string, more: object, replies: Kinds) => {
      const { g: s, id } = say(g, name, more, replies);
      s.objects[id]!.tapped = false;
      mana(s);
      const t = activate(s, id, /token/);
      const token = t.zones.battlefield.at(-1)!;
      return [now(t, token).name, [...now(t, token).colors], [...now(t, token).subtypes], size(t, token)];
    };
    expect(go('Riptide Replicator', { x: 4 }, asks)).toEqual(['Goat Token', ['R'], ['Goat'], [4, 4]]);
    expect(go("Volrath's Laboratory", {}, asks)).toEqual(['Goat Token', ['R'], ['Goat'], [2, 2]]);
    expect(go('Sarpadian Empires, Vol. VII', {}, option((p) => p.options.find((o) => /Thrull/.test(o))!))).toEqual(['Thrull Token', ['B'], ['Thrull'], [1, 1]]);
  });

  it('Goblin Goon, Mogg Toady: only with more creatures', () => {
    const g = game(['Goblin Goon', 'Mogg Toady', BEAR], { players: 3 });
    const goon = field(g, 'Goblin Goon');
    field(g, 'Bear');
    field(g, 'Bear', 'bob');
    for (let i = 0; i < 2; i++) field(g, 'Bear', 'carol');
    expect(zone(attacking(g, [goon]), goon)).toBe('battlefield');
    refused(() => attacking(g, [goon], {}, carol));
    const foe = field(g, 'Bear', 'bob');
    const t = until(g, 'bob', 'main1');
    const at_ = settle(act(settle(t, {}, (x) => x.pending?.kind === 'declare_attackers'), { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [{ attacker: foe, target: alice }] } } as never), {}, (x) => x.pending?.kind === 'declare_blockers');
    const block = (x: GameState) => act(x, { type: 'choose', player: 'alice', answer: { kind: 'declare_blockers', blocks: [{ blocker: goon, attacker: foe }] } } as never);
    refused(() => block(at_));
    const toad = field(g, 'Mogg Toady');
    expect(zone(attacking(g, [toad]), toad)).toBe('battlefield');
    field(g, 'Bear', 'carol');
    field(g, 'Bear', 'carol');
    refused(() => attacking(g, [toad], {}, carol));
  });

  it('Kaervek’s Torch: dearer to answer', () => {
    const g = game(["Kaervek's Torch", card('Nope', 'Instant', '{1}', 'Counter target spell.'), free('Zip', 'Instant', 'You gain 1 life.')]);
    mana(g);
    const torch = give(g, 'alice', "Kaervek's Torch", 'hand');
    let s = act(g, { type: 'cast', player: 'alice', object: torch, x: 1, targets: [[bob]] } as never);
    const nope = give(s, 'alice', 'Nope', 'hand');
    const short = structuredClone(s);
    mana(short, 'alice', 0);
    short.players.alice!.pool.C = 2;
    refused(() => act(short, { type: 'cast', player: 'alice', object: nope, targets: [[obj(torch)]] } as never));
    short.players.alice!.pool.C = 3;
    s = settle(act(short, { type: 'cast', player: 'alice', object: nope, targets: [[obj(torch)]] } as never));
    expect(life(s, 'bob')).toEqual([20]);
  });

  it('Abu Ja’far: takes them with him', () => {
    const g = game(["Abu Ja'far", BEAR, TITAN]);
    const [abu, titan, bear] = [field(g, "Abu Ja'far"), field(g, 'Titan', 'bob'), field(g, 'Bear', 'bob')];
    const s = settle(until(blocking(g, [abu], [[titan, abu]]), 'alice', 'main2'));
    expect(zones(s, abu, titan, bear)).toEqual(['graveyard', 'graveyard', 'battlefield']);
  });

  it('Molten Sentry: heads or tails', () => {
    const g = game(['Molten Sentry']);
    mana(g);
    const go = (x: GameState) => { const { g: s, id } = say(x, 'Molten Sentry'); return [size(s, id), has(s, id, 'haste'), has(s, id, 'defender')]; };
    expect(outcomes(g, go)).toEqual(['[[2,5],false,true]', '[[5,2],true,false]']);
  });

  it('Flame Channeler // Embodiment of Flame: a spell that burns', () => {
    const g = game(['Flame Channeler // Embodiment of Flame', free('Zap', 'Instant', 'Zap deals 1 damage to any target.'), free('Ping', 'Artifact', '{T}: Ping deals 1 damage to any target.')]);
    const channeler = field(g, 'Flame Channeler // Embodiment of Flame');
    const ping = field(g, 'Ping');
    expect(activate(g, ping, /damage/, at_('bob')).objects[channeler]!.face).toBe(0);
    const s = say(g, 'Zap', at_('bob')).g;
    expect(s.objects[channeler]!.face).toBe(1);
    expect(counters(say(s, 'Zap', at_('bob')).g, channeler, 'flame')).toBe(1);
  });

  it('Grimoire Thief: it sees them, and counters what has their names', () => {
    const g = game(['Grimoire Thief', free('Rite', 'Sorcery', 'You gain 5 life.'), free('Tap', 'Instant', 'Tap target creature.')]);
    mana(g);
    const thief = field(g, 'Grimoire Thief');
    const ids = onTop(g, 'bob', 'Rite', 'Forest', 'Forest');
    const s = say(g, 'Tap', aim(thief), to(bob)).g;
    expect(zones(s, ...ids)).toEqual(['exile', 'exile', 'exile']);
    const seen = (who: string) => viewFor(s, who).objects[ids[0]!]?.card === s.objects[ids[0]!]!.card;
    expect([seen('alice'), seen('bob')]).toEqual([true, false]);
    const t = until(s, 'bob', 'main1');
    mana(t);
    const rite = give(t, 'bob', 'Rite', 'hand');
    const cast_ = act(t, { type: 'cast', player: 'bob', object: rite } as never);
    cast_.priority = 'alice';
    const done = activate(cast_, thief, /Counter all/);
    expect([zone(done, rite), life(done, 'bob')[0]]).toEqual(['graveyard', 20]);
  });

  it('Bane Alley Broker: put away and brought back', () => {
    const g = game(['Bane Alley Broker', BEAR]);
    mana(g);
    const broker = field(g, 'Bane Alley Broker');
    const bear = give(g, 'alice', 'Bear', 'hand');
    const s = activate(g, broker, /Draw a card/, {}, these(bear));
    expect([zone(s, bear), viewFor(s, 'alice').objects[bear]!.card === s.objects[bear]!.card, viewFor(s, 'bob').objects[bear]?.card === s.objects[bear]!.card]).toEqual(['exile', true, false]);
    s.objects[broker]!.tapped = false;
    mana(s);
    expect(zone(activate(s, broker, /Return a card/, {}, first), bear)).toBe('hand');
  });

  it('Well-Laid Plans: like colors do each other no harm', () => {
    const red = (n: string) => beast(n, 'Orc', '{R}');
    const g = game(['Well-Laid Plans', red('Orc'), red('Troll'), beast('Elf', 'Elf', '{G}')]);
    field(g, 'Well-Laid Plans');
    const [orc, troll, elf] = [field(g, 'Orc'), field(g, 'Troll', 'bob'), field(g, 'Elf', 'bob')];
    const go = (b: string) => { const s = until(blocking(g, [orc], [[b, orc]]), 'alice', 'main2'); return zones(s, orc, b); };
    expect([go(troll), go(elf)]).toEqual([['battlefield', 'battlefield'], ['graveyard', 'graveyard']]);
  });

  it('Dream Leash, Enthralling Hold: a tapped one, as it is cast', () => {
    for (const name of ['Dream Leash', 'Enthralling Hold']) {
      const g = game([name, BEAR, free('Wake', 'Instant', 'Untap target creature.')]);
      mana(g);
      const [up, down] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
      g.objects[down]!.tapped = true;
      refused(() => say(g, name, aim(up)));
      expect(owner(say(g, name, aim(down)).g, down)).toEqual(['alice']);
      const aura = give(g, 'alice', name, 'hand');
      const s = say(act(g, { type: 'cast', player: 'alice', object: aura, targets: [[obj(down)]] } as never), 'Wake', aim(down)).g;
      expect([s.objects[down]!.tapped, owner(s, down)]).toEqual([false, ['alice']]);
    }
  });

  it('Thought Prison: spells like the one locked away', () => {
    const g = game(['Thought Prison', card('Red', 'Sorcery', '{1}{R}', 'You gain 0 life.'), card('Pink', 'Sorcery', '{R}', 'You gain 0 life.'), card('Teal', 'Sorcery', '{1}{U}', 'You gain 0 life.'), card('Navy', 'Sorcery', '{2}{U}', 'You gain 0 life.')]);
    mana(g);
    const red = give(g, 'bob', 'Red', 'hand');
    const s = say(g, 'Thought Prison', {}, { ...to(bob), ...yes, ...these(red) }).g;
    expect(zone(s, red)).toBe('exile');
    const hurt = (name: string) => 20 - life(say(s, name).g, 'alice')[0]!;
    expect([hurt('Red'), hurt('Pink'), hurt('Teal'), hurt('Navy')]).toEqual([2, 2, 2, 0]);
  });

  it('Haphazard Bombardment: one of the marked, at random, while two are left', () => {
    const g = game(['Haphazard Bombardment', BEAR]);
    mana(g);
    const bears = Array.from({ length: 5 }, () => field(g, 'Bear', 'bob'));
    const s = say(g, 'Haphazard Bombardment', {}, first).g;
    const marked = bears.filter((b) => counters(s, b, 'aim'));
    expect(marked.length).toBe(4);
    let x = s;
    for (let i = 0; i < 5; i++) x = mine(settle(ending(x)));
    expect([marked.filter((b) => zone(x, b) === 'battlefield').length, zone(x, bears.find((b) => !marked.includes(b))!)]).toEqual([1, 'battlefield']);
  });

  it('T’Pring, Never Parted: a card when one of them dies', () => {
    const g = game(["T'Pring, Never Parted", BEAR, TITAN]);
    mana(g);
    const [bear, titan] = [field(g, 'Bear'), field(g, 'Titan', 'bob')];
    const id = give(g, 'alice', "T'Pring, Never Parted", 'hand');
    const n = hand(g) - 1;
    const go = (may: Kinds) => { const s = settle(act(g, { type: 'cast', player: 'alice', object: id } as never), { ...onto(bear, titan), ...may }); return [zone(s, bear), hand(s) - n, hand(dies(s, titan)) - n]; };
    expect([go(yes), go(no)]).toEqual([['graveyard', 1, 2], ['battlefield', 0, 0]]);
  });

  it('Turf War: contested land changes hands', () => {
    const g = game(['Turf War', BEAR]);
    const [land, plain, bear] = [field(g, 'Forest', 'bob'), field(g, 'Forest', 'bob'), field(g, 'Bear')];
    field(g, 'Turf War');
    plus(g, land, 1, 'contested');
    g.objects[land]!.tapped = true;
    const s = until(attacking(g, [bear]), 'alice', 'main2', first);
    expect([owner(s, land, plain), s.objects[land]!.tapped]).toEqual([['alice', 'bob'], false]);
  });

  it('Spellshift: theirs becomes something else', () => {
    const g = game(['Spellshift', free('Rite', 'Sorcery', 'You gain 5 life.'), free('Hymn', 'Sorcery', 'You gain 3 life.'), BEAR]);
    const t = theirs(g);
    const [bear, hymn] = onTop(t, 'bob', 'Bear', 'Hymn');
    const rite = give(t, 'bob', 'Rite', 'hand');
    const on_ = act(t, { type: 'cast', player: 'bob', object: rite } as never);
    on_.priority = 'alice';
    const s = say(on_, 'Spellshift', aim(rite), yes).g;
    expect([life(s, 'bob')[0], zones(s, rite, hymn!, bear!)]).toEqual([23, ['graveyard', 'graveyard', 'library']]);
  });

  it('Undergrowth: red creatures still hurt, if it was paid for', () => {
    const g = game(['Undergrowth', beast('Orc', 'Orc', '{R}'), beast('Elf', 'Elf', '{G}')]);
    mana(g);
    const [orc, elf] = [field(g, 'Orc'), field(g, 'Elf')];
    const go = (more: object) => life(until(attacking(say(g, 'Undergrowth', more).g, [orc, elf]), 'alice', 'main2'), 'bob')[0];
    expect([go({}), go({ extras: ['additional'] })]).toEqual([20, 18]);
  });

  it('Ensign Pavel Chekov: a land from each', () => {
    const g = game(['Ensign Pavel Chekov', BEAR], { players: 3 });
    mana(g);
    lands(g, 'alice', 1);
    lands(g, 'alice', 1, 'Mountain');
    const [b1] = onTop(g, 'bob', 'Forest', 'Bear', 'Bear');
    const [c1, c2, c3] = onTop(g, 'carol', 'Bear', 'Mountain', 'Mountain');
    const s = say(g, 'Ensign Pavel Chekov', {}, first).g;
    expect(zones(s, b1!, c1!, c2!, c3!)).toEqual(['exile', 'exile', 'exile', 'library']);
    expect([casts(s, b1!).length > 0, casts(s, c1!).length > 0, casts(s, c2!).length > 0]).toEqual([true, false, true]);
    expect(casts(mine(s), c2!).length > 0).toBe(true);
  });

  it('Aladdin’s Lamp: the pick of X for the next draw', () => {
    const g = game(["Aladdin's Lamp", BEAR, TITAN, free('Peek', 'Sorcery', 'Draw a card.')]);
    mana(g);
    const lamp = field(g, "Aladdin's Lamp");
    const [bear, titan, forest] = onTop(g, 'alice', 'Bear', 'Titan', 'Forest');
    refused(() => activate(g, lamp, /next time/, { x: 0 }));
    const s = say(activate(g, lamp, /next time/, { x: 3 }), 'Peek', {}, these(titan!)).g;
    expect(zones(s, bear!, titan!, forest!)).toEqual(['library', 'hand', 'library']);
    expect(new Set(deck(s).slice(-2))).toEqual(new Set([bear, forest]));
  });

  it('Twinning Glass: one named like what was cast', () => {
    const g = game(['Twinning Glass', card('Rite', 'Sorcery', '{5}', 'You gain 5 life.'), card('Hymn', 'Sorcery', '{5}', 'You gain 3 life.')]);
    mana(g);
    const glass = field(g, 'Twinning Glass');
    give(g, 'alice', 'Hymn', 'hand');
    const rite = give(g, 'alice', 'Rite', 'hand');
    expect(life(activate(g, glass, /without paying/, {}, { ...yes, ...first }), 'alice')).toEqual([20]);
    const s = say(g, 'Rite').g;
    expect([life(s, 'alice')[0], life(activate(s, glass, /without paying/, {}, { ...yes, ...these(rite) }), 'alice')[0]]).toEqual([25, 30]);
  });

  it('Dancing Sword: it goes on by itself', () => {
    const g = game(['Dancing Sword', BEAR]);
    const [sword, bear] = [field(g, 'Dancing Sword'), field(g, 'Bear')];
    g.objects[sword]!.attachedTo = { id: bear, zcc: g.objects[bear]!.zcc };
    expect(size(g, bear)).toEqual([4, 3]);
    const s = dies(g, bear, yes);
    expect([size(s, sword), [...now(s, sword).types].sort(), [...now(s, sword).subtypes], has(s, sword, 'flying'), has(s, sword, 'ward')]).toEqual([[2, 1], ['Artifact', 'Creature'], ['Construct'], true, true]);
    expect([...now(dies(g, bear, no), sword).subtypes]).toEqual(['Equipment']);
  });

  it('Petra Sphinx, Vexing Arcanix, Conundrum Sphinx: name the top card', () => {
    const g = game(['Petra Sphinx', 'Vexing Arcanix', 'Conundrum Sphinx', BEAR]);
    mana(g);
    const [petra, arcanix, conundrum] = [field(g, 'Petra Sphinx'), field(g, 'Vexing Arcanix'), field(g, 'Conundrum Sphinx')];
    const [top] = onTop(g, 'bob', 'Bear');
    const [own] = onTop(g, 'alice', 'Forest');
    const say_ = (w: string) => option(() => w);
    const go = (id: string, says: RegExp, w: string) => { const s = activate(g, id, says, at_('bob'), say_(w)); return [zone(s, top!), life(s, 'bob')[0]]; };
    expect([go(petra, /chooses a card name/, 'Bear'), go(petra, /chooses a card name/, 'Forest')]).toEqual([['hand', 20], ['graveyard', 20]]);
    expect([go(arcanix, /chooses a card name/, 'Bear'), go(arcanix, /chooses a card name/, 'Forest')]).toEqual([['hand', 20], ['graveyard', 18]]);
    const s = attacking(g, [conundrum], say_('Bear'));
    expect([zone(s, top!), zone(s, own!), deck(s).at(-1)]).toEqual(['hand', 'library', own]);
  });

  it('Shapeshifter’s Marrow: what it finds is what it is', () => {
    const g = game(["Shapeshifter's Marrow", TITAN]);
    const marrow = field(g, "Shapeshifter's Marrow");
    const [titan] = onTop(g, 'bob', 'Titan');
    const s = later(g);
    expect([zone(s, titan!), now(s, marrow).name, size(s, marrow)]).toEqual(['graveyard', 'Titan', [7, 7]]);
    const [forest] = onTop(g, 'bob', 'Forest');
    const t = later(g);
    expect([now(t, marrow).name, zone(t, forest!)]).toEqual(["Shapeshifter's Marrow", 'hand']);
  });

  it('Goblin Researcher, Neyali, Suns’ Vanguard: in turns they attacked', () => {
    const g = game(['Goblin Researcher', "Neyali, Suns' Vanguard", BEAR, free('Troop', 'Sorcery', 'Create a 1/1 white Soldier creature token with haste.')]);
    mana(g);
    const [top] = onTop(g, 'alice', 'Bear');
    const { g: s, id } = say(g, 'Goblin Researcher');
    s.objects[id]!.sick = false;
    expect([zone(s, top!), casts(s, top!).length]).toEqual(['exile', 0]);
    const after = until(attacking(s, [id]), 'alice', 'main2');
    expect(casts(after, top!).length > 0).toBe(true);
    const next = mine(after);
    mana(next);
    expect(casts(next, top!).length).toBe(0);
    const h = game(["Neyali, Suns' Vanguard", BEAR, free('Troop', 'Sorcery', 'Create a 1/1 white Soldier creature token with haste.')]);
    const neyali = field(h, "Neyali, Suns' Vanguard");
    const [card_] = onTop(h, 'alice', 'Bear');
    const t = say(h, 'Troop').g;
    const [soldier] = tokens(t, 'alice', 'Soldier');
    expect([zone(until(attacking(t, [neyali]), 'alice', 'main2'), card_!), zone(until(attacking(t, [soldier!]), 'alice', 'main2'), card_!)]).toEqual(['library', 'exile']);
    const u = until(attacking(t, [soldier!]), 'alice', 'main2');
    expect(casts(u, card_!).length > 0).toBe(true);
  });

  it('Brothers Yamazaki: two of them get on, three don’t', () => {
    const g = game(['Brothers Yamazaki']);
    mana(g);
    const a = field(g, 'Brothers Yamazaki');
    const { g: s, id } = say(g, 'Brothers Yamazaki', {}, first);
    expect([zones(s, a, id), size(s, a), has(s, id, 'haste')]).toEqual([['battlefield', 'battlefield'], [4, 3], true]);
    mana(s);
    const t = say(s, 'Brothers Yamazaki', {}, { ...first, legend_rule: ((p: { objects: string[] }) => ({ kind: 'legend_rule', keep: p.objects[0] })) as never }).g;
    expect(t.zones.battlefield.filter((x) => now(t, x).name === 'Brothers Yamazaki').length).toBe(1);
  });

  it('Booby Trap: the wrong card to draw', () => {
    const g = game(['Booby Trap', BEAR]);
    mana(g);
    const asks: Kinds = { as_enters: ((p: { choice: string }) => ({ kind: 'as_enters', choice: p.choice === 'player' ? 'bob' : 'Bear' })) as never };
    const { g: s, id } = say(g, 'Booby Trap', {}, asks);
    onTop(s, 'bob', 'Forest', 'Bear');
    const one = later(s);
    expect([zone(one, id), life(one, 'bob')[0]]).toEqual(['battlefield', 20]);
    const two = later(mine(one));
    expect([zone(two, id), life(two, 'bob')[0]]).toEqual(['graveyard', 10]);
  });

  it('Shuriken: thrown, and theirs unless a Ninja threw it', () => {
    for (const [type, whose] of [['Bear', 'bob'], ['Human Ninja', 'alice']] as const) {
      const g = game(['Shuriken', beast('Hand', type), TITAN]);
      const [star, hand_, titan] = [field(g, 'Shuriken'), field(g, 'Hand'), field(g, 'Titan', 'bob')];
      g.objects[star]!.attachedTo = { id: hand_, zcc: g.objects[hand_]!.zcc };
      const s = settle(act(g, { ...uses(g, hand_)[0]!, autoTap: true, targets: [[obj(titan)]] } as never));
      expect([s.objects[titan]!.damage, owner(s, star), s.objects[star]!.attachedTo ?? null, s.objects[hand_]!.tapped]).toEqual([2, [whose], null, true]);
    }
  });

  it('Widespread Panic: shuffling your own library costs a card', () => {
    const g = game(['Widespread Panic', free('Stir', 'Sorcery', 'Shuffle your library.'), free('Jumble', 'Sorcery', 'Target player shuffles their library.')]);
    field(g, 'Widespread Panic');
    const go = (name: string, more: object) => { const x = structuredClone(g); const n = [hand(x), hand(x, 'bob')]; const s = say(x, name, more, first).g; return [hand(s) - n[0]!, hand(s, 'bob') - n[1]!]; };
    expect([go('Stir', {}), go('Jumble', at_('bob'))]).toEqual([[-1, 0], [0, 0]]);
  });

  it('Shimmer: lands of that type come and go', () => {
    const g = game(['Shimmer', free('Dune', 'Land — Desert', '{T}: Add {C}.')]);
    mana(g);
    const [dune, forest] = [field(g, 'Dune', 'bob'), field(g, 'Forest', 'bob')];
    const s = say(g, 'Shimmer', {}, { as_enters: { kind: 'as_enters', choice: 'Desert' } as never }).g;
    expect([has(s, dune, 'phasing'), has(s, forest, 'phasing')]).toEqual([true, false]);
    expect(later(s).zones.battlefield.includes(dune)).toBe(false);
  });

  it('Minion of the Wastes: as big as the life paid', () => {
    const g = game(['Minion of the Wastes']);
    mana(g);
    const { g: s, id } = say(g, 'Minion of the Wastes', {}, { pay: { kind: 'pay', pay: true, x: 7 } as never });
    expect([size(s, id), life(s, 'alice')[0]]).toEqual([[7, 7], 13]);
  });

  it('Rootwater Matriarch, Old Man of the Sea: for as long as it is so', () => {
    const g = game(['Rootwater Matriarch', 'Old Man of the Sea', BEAR, free('Web', 'Enchantment — Aura', 'Enchant creature'), free('Grow', 'Instant', 'Target creature gets +2/+2 until end of turn.'), free('Snap', 'Instant', 'Destroy target enchantment.')]);
    const [matriarch, old, bear, other] = [field(g, 'Rootwater Matriarch'), field(g, 'Old Man of the Sea'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    const { g: w, id: web } = say(g, 'Web', aim(bear));
    const s = activate(w, matriarch, /enchanted/, aim(bear));
    expect([owner(s, bear), owner(say(s, 'Snap', aim(web)).g, bear), owner(activate(w, matriarch, /enchanted/, aim(other)), other)]).toEqual([['alice'], ['bob'], ['bob']]);
    const t = activate(g, old, /Gain control/, aim(bear));
    expect([owner(t, bear), owner(say(t, 'Grow', aim(bear)).g, bear)]).toEqual([['alice'], ['bob']]);
    refused(() => activate(say(g, 'Grow', aim(bear)).g, old, /Gain control/, aim(bear)));
  });

  it('Canal Courier: with another at somebody else', () => {
    const g = game(['Canal Courier', BEAR], { players: 3 });
    const [courier, bear] = [field(g, 'Canal Courier'), field(g, 'Bear')];
    const free_ = (s: GameState) => now(s, courier).rules.has('cant_be_blocked');
    expect([free_(both(g, courier, bear)), free_(attacking(g, [courier, bear]))]).toEqual([true, false]);
  });

  it('Null Summoner: seven cards on, the card is yours to cast', () => {
    const g = game(['Null Summoner', card('Rite', 'Sorcery', '{U}{U}', 'You gain 5 life.')]);
    mana(g);
    const rite = give(g, 'bob', 'Rite', 'hand');
    const s = say(g, 'Null Summoner', {}, { ...to(bob), ...these(rite) }).g;
    expect([zone(s, rite), casts(s, rite).length]).toEqual(['exile', 0]);
    for (let i = 0; i < 7; i++) yard(s, 'Forest');
    mana(s, 'alice', 0);
    s.players.alice!.pool.G = 2;
    expect(life(settle(act(s, { type: 'cast', player: 'alice', object: rite } as never)), 'alice')).toEqual([25]);
  });

  it('Okk: only behind somebody stronger', () => {
    const g = game(['Okk', BEAR, TITAN]);
    const [okk, bear, titan] = [field(g, 'Okk'), field(g, 'Bear'), field(g, 'Titan')];
    refused(() => attacking(g, [okk]));
    refused(() => attacking(g, [okk, bear]));
    expect(attacking(g, [okk, titan])).toBeTruthy();
    const h = game(['Okk', BEAR, TITAN]);
    const [mine_, big, foe] = [field(h, 'Okk', 'bob'), field(h, 'Titan', 'bob'), field(h, 'Bear')];
    refused(() => blocking(h, [foe], [[mine_, foe]]));
    expect(blocking(h, [foe], [[mine_, foe], [big, foe]])).toBeTruthy();
  });

  it('Case of the Burning Masks: three sources; Inferno Trap: two creatures', () => {
    const zap = (n: number) => free(`Zap ${n}`, 'Instant', `Zap ${n} deals 1 damage to any target.`);
    const g = game(['Case of the Burning Masks', 'Inferno Trap', zap(1), zap(2), zap(3), BEAR, free('Fists', 'Sorcery', 'Target creature you control deals damage equal to its power to target player.')]);
    const id = field(g, 'Case of the Burning Masks');
    const solved = (x: GameState) => !!settle(ending(x)).objects[id]!.solved;
    const two = say(say(g, 'Zap 1', at_('bob')).g, 'Zap 2', at_('bob')).g;
    expect([solved(two), solved(say(two, 'Zap 3', at_('bob')).g)]).toEqual([false, true]);
    const [a, b, foe] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    const trap = give(g, 'alice', 'Inferno Trap', 'hand');
    const t = theirs(g);
    const hit = (x: GameState, who: string) => say(x, 'Fists', { targets: [[obj(who)], [alice]] }, {}, 'hand', 'bob').g;
    const can = (x: GameState) => { const y = structuredClone(x); mana(y, 'alice', 0); y.players.alice!.pool.R = 1; y.priority = 'alice'; return casts(y, trap).length > 0; };
    expect([can(hit(hit(t, a), a)), can(hit(hit(t, a), b))]).toEqual([false, true]);
    expect(foe).toBeTruthy();
  });

  it('No Quarter: the weaker of the two is put to the sword', () => {
    const g = game(['No Quarter', BEAR, TITAN]);
    field(g, 'No Quarter');
    const [bear, titan, foe, giant] = [field(g, 'Bear'), field(g, 'Titan'), field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob')];
    const s = blocking(g, [bear, titan], [[giant, bear], [foe, titan]]);
    expect(zones(s, bear, titan, foe, giant)).toEqual(['graveyard', 'battlefield', 'graveyard', 'battlefield']);
    expect(zones(blocking(g, [bear], [[foe, bear]]), bear, foe)).toEqual(['battlefield', 'battlefield']);
  });

  it('Eye of Singularity: one of each name', () => {
    const g = game(['Eye of Singularity', BEAR, TITAN]);
    mana(g);
    const ids = [field(g, 'Bear'), field(g, 'Bear', 'bob'), field(g, 'Titan'), ...lands(g, 'alice', 2)];
    const s = say(g, 'Eye of Singularity').g;
    expect(zones(s, ...ids)).toEqual(['graveyard', 'graveyard', 'battlefield', 'battlefield', 'battlefield']);
    const { g: t, id } = say(s, 'Titan');
    expect(zones(t, ids[2]!, id)).toEqual(['graveyard', 'battlefield']);
  });

  it('Kyren Toy: one more than the counters', () => {
    const g = game(['Kyren Toy']);
    const toy = field(g, 'Kyren Toy');
    plus(g, toy, 4, 'charge');
    const a = legalActions(g, 'alice').find((x) => x.type === 'activate_mana' && x.object === toy)!;
    const s = act(g, { ...a, costs: { counters: 3 } } as never);
    expect([s.players.alice!.pool.C, counters(s, toy, 'charge')]).toEqual([4, 1]);
  });

  it('Skophos Maze-Warden: whoever the Labyrinth names', () => {
    const g = game(['Skophos Maze-Warden', card('Labyrinth of Skophos', 'Land', '', '{T}: Tap target creature.'), card('Maze', 'Land', '', '{T}: Tap target creature.'), BEAR]);
    const [warden, right, wrong, bear] = [field(g, 'Skophos Maze-Warden'), field(g, 'Labyrinth of Skophos'), field(g, 'Maze'), field(g, 'Bear', 'bob')];
    expect([zone(activate(g, right, /Tap target/, aim(bear), yes), bear), zone(activate(g, wrong, /Tap target/, aim(bear), yes), bear), g.objects[warden]!.damage]).toEqual(['graveyard', 'battlefield', 0]);
  });

  it('Pardic Dragon: a counter more, if they like', () => {
    const g = game(['Pardic Dragon', free('Rite', 'Sorcery')]);
    const dragon = give(g, 'alice', 'Pardic Dragon', 'exile');
    g.objects[dragon]!.counters = { time: 2 };
    (g.objects[dragon] as unknown as { suspended: boolean }).suspended = true;
    const t = theirs(g);
    const n = counters(t, dragon, 'time');
    expect([counters(say(t, 'Rite', {}, yes, 'hand', 'bob').g, dragon, 'time') - n, counters(say(t, 'Rite', {}, no, 'hand', 'bob').g, dragon, 'time') - n]).toEqual([1, 0]);
  });

  it('Withering Wisps: once for each snow Swamp', () => {
    const g = game(['Withering Wisps', card('Frost', 'Snow Land — Swamp', '', ''), TITAN]);
    mana(g);
    field(g, 'Titan');
    const wisps = field(g, 'Withering Wisps');
    refused(() => activate(g, wisps, /damage/));
    field(g, 'Frost');
    field(g, 'Frost');
    const s = activate(activate(g, wisps, /damage/), wisps, /damage/);
    expect(life(s, 'alice', 'bob')).toEqual([18, 18]);
    refused(() => activate(s, wisps, /damage/));
  });

  it('Jester’s Scepter: five to look at, and to counter with', () => {
    const g = game(["Jester's Scepter", free('Rite', 'Sorcery', 'You gain 5 life.')]);
    mana(g);
    const [rite] = onTop(g, 'bob', 'Rite', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest');
    const { g: s, id } = say(g, "Jester's Scepter", {}, to(bob));
    expect([s.zones.exile.length, viewFor(s, 'alice').objects[rite!]!.card === s.objects[rite!]!.card, viewFor(s, 'bob').objects[rite!]?.card === s.objects[rite!]!.card]).toEqual([5, true, false]);
    s.objects[id]!.tapped = false;
    const theirs_ = give(s, 'alice', 'Rite', 'hand');
    const on_ = act(s, { type: 'cast', player: 'alice', object: theirs_ } as never);
    const uses_ = uses(on_, id);
    expect(uses_.length > 0).toBe(true);
  });

  it('Crumbling Sanctuary: cards for blood', () => {
    const g = game(['Crumbling Sanctuary', free('Zap', 'Instant', 'Zap deals 3 damage to any target.'), BEAR]);
    field(g, 'Crumbling Sanctuary');
    const bear = field(g, 'Bear', 'bob');
    const n = deck(g, 'bob').length;
    const s = say(g, 'Zap', at_('bob')).g;
    expect([life(s, 'bob')[0], n - deck(s, 'bob').length, s.zones.exile.length]).toEqual([20, 3, 3]);
    expect(zone(say(g, 'Zap', aim(bear)).g, bear)).toBe('graveyard');
  });

  it('Spinning Darkness: the top three black cards', () => {
    const black = (n: number) => card(`Dark ${n}`, 'Sorcery', '{B}', 'You gain 0 life.');
    const g = game(['Spinning Darkness', black(1), black(2), black(3), black(4), BEAR]);
    const bear = field(g, 'Bear', 'bob');
    const [a, b, c, d] = [1, 2, 3, 4].map((n) => { const id = yard(g, `Dark ${n}`); if (n === 2) yard(g, 'Forest'); return id; });
    const s = say(g, 'Spinning Darkness', { alt: 'alternative', ...aim(bear), costs: { exile: [b, c, d] } }).g;
    expect([zones(s, a!, b!, c!, d!, bear), life(s, 'alice')[0]]).toEqual([['graveyard', 'exile', 'exile', 'exile', 'graveyard'], 23]);
    refused(() => say(g, 'Spinning Darkness', { alt: 'alternative', ...aim(bear), costs: { exile: [a, b, c] } }));
  });

  it('Haktos the Unscarred, Lavabrink Venturer: safe from some mana values', () => {
    const at = (n: number) => card(`Bolt ${n}`, 'Instant', `{${n}}`, `Bolt ${n} deals 1 damage to target creature.`);
    const g = game(['Haktos the Unscarred', 'Lavabrink Venturer', at(1), at(2), at(3), at(4)]);
    mana(g);
    const open = (s: GameState, id: string) => [1, 2, 3, 4].filter((n) => { mana(s); try { say(s, `Bolt ${n}`, aim(id)); return true; } catch { return false; } });
    expect(outcomes(g, (x) => { const { g: s, id } = say(x, 'Haktos the Unscarred'); return open(s, id); })).toEqual(['[2]', '[3]', '[4]']);
    const { g: s, id } = say(g, 'Lavabrink Venturer', {}, { as_enters: { kind: 'as_enters', choice: 'odd' } as never });
    expect(open(s, id)).toEqual([2, 4]);
  });

  it('Traveling Plague: whoever lost their creature passes it on', () => {
    const g = game(['Traveling Plague', BEAR, TITAN]);
    mana(g);
    const [bear, titan] = [field(g, 'Bear', 'bob'), field(g, 'Titan')];
    const { g: s, id } = say(g, 'Traveling Plague', aim(bear));
    const t = dies(s, bear, { as_enters: { kind: 'as_enters', attach: titan } as never });
    expect([zone(t, id), owner(t, id), t.objects[id]!.attachedTo?.id]).toEqual(['battlefield', ['bob'], titan]);
  });

  it('Sutured Ghoul: the sum of its parts', () => {
    const g = game(['Sutured Ghoul', BEAR, TITAN]);
    mana(g);
    const [bear, titan] = [yard(g, 'Bear'), yard(g, 'Titan')];
    const { g: s, id } = say(g, 'Sutured Ghoul', {}, every);
    expect([size(s, id), zones(s, bear, titan)]).toEqual([[9, 9], ['exile', 'exile']]);
  });

  it('Standard Bearer, Coalition Honor Guard, Coalition Flag: aim at the Flagbearer', () => {
    const g = game(['Standard Bearer', 'Coalition Honor Guard', 'Coalition Flag', BEAR, TITAN, free('Zap', 'Instant', 'Zap deals 1 damage to any target.'), free('Twin', 'Instant', 'Tap two target creatures.'), free('Gun', 'Artifact', '{T}: Gun deals 1 damage to any target.')]);
    const bear = field(g, 'Bear', 'bob');
    const gun = field(g, 'Gun');
    expect(life(say(g, 'Zap', at_('bob')).g, 'bob')).toEqual([19]);
    const mine_ = field(g, 'Bear');
    const bearer = field(g, 'Standard Bearer', 'bob');
    refused(() => say(g, 'Zap', at_('bob')));
    refused(() => activate(g, gun, /damage/, aim(bear)));
    expect(zone(say(g, 'Zap', aim(bearer)).g, bearer)).toBe('graveyard');
    refused(() => say(g, 'Twin', { targets: [[obj(bear), obj(mine_)]] }));
    expect(say(g, 'Twin', { targets: [[obj(bear), obj(bearer)]] }).g.objects[bear]!.tapped).toBe(true);
    // What is offered does.
    const zap = give(g, 'alice', 'Zap', 'hand');
    const offered = casts(g, zap)[0]!;
    expect((offered as { targets?: { object?: string }[][] }).targets?.[0]?.[0]?.object).toBe(bearer);
    // Its own controller chooses as they like.
    const t = theirs(g);
    expect(life(say(t, 'Zap', { targets: [[alice]] }, {}, 'hand', 'bob').g, 'alice')).toEqual([19]);
    // Coalition Flag makes one of another creature.
    const h = game(['Coalition Flag', BEAR, 'Coalition Honor Guard', free('Zap', 'Instant', 'Zap deals 1 damage to any target.')]);
    mana(h);
    const own = field(h, 'Bear');
    const s = theirs(say(h, 'Coalition Flag', aim(own)).g);
    refused(() => say(s, 'Zap', { targets: [[alice]] }, {}, 'hand', 'bob'));
    expect(say(s, 'Zap', aim(own), {}, 'hand', 'bob').g.objects[own]!.damage).toBe(1);
  });

  it('Rootwater Shaman, Tallowisp: Auras for creatures', () => {
    const g = game(['Rootwater Shaman', 'Tallowisp', BEAR, card('Web', 'Enchantment — Aura', '{0}', 'Enchant creature'), card('Moss', 'Enchantment — Aura', '{0}', 'Enchant land'), beast('Kami', 'Spirit')]);
    mana(g);
    const t = theirs(g);
    field(t, 'Bear');
    lands(t, 'alice', 1);
    const [web, moss] = [give(t, 'alice', 'Web', 'hand'), give(t, 'alice', 'Moss', 'hand')];
    const can = (x: GameState) => { x.priority = 'alice'; return [casts(x, web).length > 0, casts(x, moss).length > 0]; };
    expect(can(structuredClone(t))).toEqual([false, false]);
    field(t, 'Rootwater Shaman');
    expect(can(t)).toEqual([true, false]);
    field(g, 'Tallowisp');
    const [w, m] = onTop(g, 'alice', 'Web', 'Moss');
    let seen: string[] = [];
    const s = say(g, 'Kami', {}, { ...yes, search: ((p: { candidates: string[] }) => { seen = p.candidates; return { kind: 'search', objects: [w!] }; }) as never }).g;
    expect([zone(s, w!), seen.includes(m!)]).toEqual(['hand', false]);
  });

  it('Rambling Possum: whoever rode it comes home', () => {
    const g = game(['Rambling Possum', BEAR]);
    const [possum, bear, other] = [field(g, 'Rambling Possum'), field(g, 'Bear'), field(g, 'Bear')];
    const s = settle(act(g, { ...uses(g, possum)[0]!, costs: { crew: [bear] } } as never));
    const t = attacking(s, [possum], { ...yes, ...every });
    expect([size(t, possum), zones(t, bear, other)]).toEqual([[4, 5], ['hand', 'battlefield']]);
  });

  it('Drafna’s Restoration: artifacts back on top', () => {
    const g = game(["Drafna's Restoration", free('Cog', 'Artifact'), free('Gear', 'Artifact')]);
    mana(g);
    const [cog, gear, own] = [yard(g, 'Cog', 'bob'), yard(g, 'Gear', 'bob'), yard(g, 'Cog')];
    const s = say(g, "Drafna's Restoration", { targets: [[bob], [obj(cog), obj(gear)]] }, { ...first, choose_objects: ((p: { candidates: string[] }) => ({ kind: 'choose_objects', objects: p.candidates })) as never }).g;
    expect(new Set(deck(s, 'bob').slice(0, 2))).toEqual(new Set([cog, gear]));
    refused(() => say(g, "Drafna's Restoration", { targets: [[bob], [obj(own)]] }));
  });

  it('Flame Discharge, Lethal Exploit: what was modified as they were cast', () => {
    const g = game(['Flame Discharge', 'Lethal Exploit', BEAR, TITAN, SLAY_NOW]);
    mana(g);
    const [bear, titan] = [field(g, 'Bear'), field(g, 'Titan', 'bob')];
    const burn = (x: GameState) => say(x, 'Flame Discharge', { x: 3, ...aim(titan) }).g.objects[titan]!.damage;
    expect([burn(g), size(say(g, 'Lethal Exploit', aim(titan)).g, titan)]).toEqual([3, [5, 5]]);
    plus(g, bear, 1);
    expect([burn(g), size(say(g, 'Lethal Exploit', aim(titan)).g, titan)]).toEqual([5, [4, 4]]);
    // Gone since, and it was there all the same.
    const spell = give(g, 'alice', 'Lethal Exploit', 'hand');
    const s = say(act(g, { type: 'cast', player: 'alice', object: spell, targets: [[obj(titan)]] } as never), 'Slay Now', aim(bear)).g;
    expect([zone(s, bear), size(s, titan)]).toEqual(['graveyard', [4, 4]]);
  });

  it('Soul Separator: the soul and the body', () => {
    const g = game(['Soul Separator', TITAN]);
    mana(g);
    const [id, titan] = [field(g, 'Soul Separator'), yard(g, 'Titan')];
    const s = activate(g, id, /Exile target/, aim(titan));
    const [soul] = tokens(s, 'alice', 'Titan');
    const [body] = tokens(s, 'alice', 'Zombie');
    expect([size(s, soul!), has(s, soul!, 'flying'), [...now(s, soul!).subtypes].sort(), size(s, body!)]).toEqual([[1, 1], true, ['Giant', 'Spirit'], [7, 7]]);
  });

  it('Rampaging Geoderm: a counter at a battle', () => {
    const g = game(['Rampaging Geoderm', BEAR, card('Siege', 'Battle — Siege', '{0}', '', { defense: '5' } as object)]);
    field(g, 'Rampaging Geoderm');
    const bear = field(g, 'Bear');
    const s = attacking(g, [bear], onto(bear));
    expect([size(s, bear), counters(s, bear)]).toEqual([[3, 3], 0]);
    const siege = field(g, 'Siege');
    g.objects[siege]!.counters = { defense: 5 };
    (g.objects[siege] as unknown as { protector: string }).protector = 'bob';
    const t = attacking(g, [bear], onto(bear), { kind: 'battle', object: siege });
    expect([size(t, bear), counters(t, bear)]).toEqual([[3, 3], 1]);
  });

  it('Bone Dancer: their dead, instead of their blood', () => {
    const g = game(['Bone Dancer', BEAR, TITAN]);
    const dancer = field(g, 'Bone Dancer');
    const [titan, bear] = [yard(g, 'Titan', 'bob'), yard(g, 'Bear', 'bob')];
    yard(g, 'Forest', 'bob');
    const s = until(attacking(g, [dancer], yes), 'alice', 'main2', yes);
    expect([zones(s, titan, bear), owner(s, bear), life(s, 'bob')[0]]).toEqual([['graveyard', 'battlefield'], ['alice'], 20]);
    expect(life(until(attacking(g, [dancer], no), 'alice', 'main2', no), 'bob')).toEqual([18]);
  });

  it('Meeting of the Five: three colors, no more and no fewer', () => {
    const g = game(['Meeting of the Five', card('Three', 'Sorcery', '{W}{U}{B}', 'You gain 3 life.'), card('Two', 'Sorcery', '{W}{U}', 'You gain 2 life.')]);
    Object.assign(g.players.alice!.pool, { W: 1, U: 1, B: 1, R: 1, G: 1, C: 3 });
    const [three, two] = onTop(g, 'alice', 'Three', 'Two');
    const s = say(g, 'Meeting of the Five').g;
    expect([zones(s, three!, two!), casts(s, three!).length > 0, casts(s, two!).length]).toEqual([['exile', 'exile'], true, 0]);
    const own = give(s, 'alice', 'Two', 'hand');
    expect(casts(s, own).length).toBe(0);
    expect(life(settle(act(s, { type: 'cast', player: 'alice', object: three } as never)), 'alice')).toEqual([23]);
  });
});
void [calm, ending, pay, objects_, counters];
