import { describe, expect, it } from 'vitest';
import { decidesFor, type GameState, viewFor } from '../src/index.js';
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

/** On down the list: grammar/summit.ts, entries 331 to 430. */
describe('entries 331 to 430', () => {
  it('Firemind’s Foresight: one of each mana value', () => {
    const at = (n: number) => card(`Bolt ${n}`, 'Instant', `{${n}}`, 'Draw a card.');
    const g = game(["Firemind's Foresight", at(1), at(2), at(3), at(4), free('Rite', 'Sorcery')]);
    mana(g);
    const ids = onTop(g, 'alice', 'Bolt 1', 'Bolt 2', 'Bolt 3', 'Bolt 4');
    const s = say(g, "Firemind's Foresight", {}, find(3, ids[0]!, ids[1]!, ids[2]!)).g;
    expect(zones(s, ...ids)).toEqual(['hand', 'hand', 'hand', 'library']);
  });

  it('Coin of Fate: an opponent says which comes back', () => {
    const g = game(['Coin of Fate', BEAR, TITAN]);
    mana(g);
    const coin = field(g, 'Coin of Fate');
    const [bear, titan] = [yard(g, 'Bear'), yard(g, 'Titan')];
    const s = activate(g, coin, /opponent chooses/, { costs: { exile: [bear, titan] } }, these(titan));
    expect([zones(s, coin, bear, titan), s.objects[bear]!.tapped, deck(s).at(-1), s.monarch]).toEqual([['graveyard', 'battlefield', 'library'], true, titan, 'alice']);
  });

  it('Cruel Entertainment: each plays the other’s turn', () => {
    const g = game(['Cruel Entertainment'], { players: 3 });
    mana(g);
    const s = say(g, 'Cruel Entertainment', { targets: [[bob], [carol]] }).g;
    const b = until(s, 'bob', 'main1');
    const c = until(b, 'carol', 'main1');
    expect([decidesFor(s, 'bob'), decidesFor(b, 'bob'), decidesFor(b, 'carol'), decidesFor(c, 'carol'), decidesFor(c, 'bob')]).toEqual(['bob', 'carol', 'carol', 'bob', 'bob']);
  });

  it('Galea, Kindler of Hope: Equipment off the top comes ready', () => {
    const g = game(['Galea, Kindler of Hope', BEAR, free('Sword', 'Artifact — Equipment', 'Equipped creature gets +1/+1.\nEquip {5}')]);
    mana(g);
    field(g, 'Galea, Kindler of Hope');
    const bear = field(g, 'Bear');
    const [sword] = onTop(g, 'alice', 'Sword');
    const s = settle(act(g, { type: 'cast', player: 'alice', object: sword } as never), onto(bear));
    expect([s.objects[sword!]!.attachedTo?.id, size(s, bear)]).toEqual([bear, [3, 3]]);
    const from_hand = say(g, 'Sword', {}, onto(bear)).g;
    expect(size(from_hand, bear)).toEqual([2, 2]);
    onTop(g, 'alice', 'Bear');
    expect(casts(g, deck(g)[0]!).length).toBe(0);
  });

  it('Garruk, Veiled Butcher: a card for each who kept nonland cards back', () => {
    const g = game(['Garruk, Veiled Butcher', BEAR], { players: 3 });
    const garruk = field(g, 'Garruk, Veiled Butcher');
    g.objects[garruk]!.counters = { loyalty: 5 };
    for (const p of ['bob', 'carol']) while (g.zones.hand[p]!.length) g.zones.library[p]!.push(g.zones.hand[p]!.pop()!);
    give(g, 'bob', 'Bear', 'hand');
    give(g, 'bob', 'Bear', 'hand');
    give(g, 'carol', 'Bear', 'hand');
    give(g, 'carol', 'Forest', 'hand');
    const n = hand(g);
    const s = activate(g, garruk, /discards two/, {}, first);
    expect([hand(s, 'bob'), hand(s, 'carol'), hand(s) - n]).toEqual([0, 0, 1]);
  });

  it('Azula, Ruthless Firebender: experience for whoever discarded', () => {
    const g = game(['Azula, Ruthless Firebender', free('Rummage', 'Sorcery', 'Each opponent discards a card.')], { players: 3 });
    const azula = field(g, 'Azula, Ruthless Firebender');
    const xp = (x: GameState) => x.players.alice!.counters?.experience ?? 0;
    expect([xp(attacking(g, [azula], { ...yes, ...first, ...bin })), xp(attacking(g, [azula], no))]).toEqual([1, 0]);
    expect(xp(attacking(say(g, 'Rummage', {}, bin).g, [azula], { ...yes, ...first, ...bin }))).toBe(3);
  });

  it('Mathise, Surge Channeler: what the die says', () => {
    const g = game(['Mathise, Surge Channeler', card('Zap', 'Instant', '{3}', 'Zap deals 1 damage to any target.')]);
    mana(g);
    field(g, 'Mathise, Surge Channeler');
    const go = (x: GameState) => { const n = [hand(x), hand(x, 'bob')]; const s = say(x, 'Zap', at_('bob'), { copy_targets: { kind: 'copy_targets' } as never }).g; return [hand(s) - n[0]!, hand(s, 'bob') - n[1]!, life(s, 'bob')[0]]; };
    expect(outcomes(g, go, 120)).toEqual(['[0,0,18]', '[1,0,19]', '[1,1,19]']);
  });

  it('Volatile Arsonist: a creature, a player and a planeswalker', () => {
    const g = game(['Volatile Arsonist // Dire-Strain Anarchist', BEAR, 'Garruk, Veiled Butcher']);
    const wolf = field(g, 'Volatile Arsonist // Dire-Strain Anarchist');
    const [bear, garruk] = [field(g, 'Bear', 'bob'), field(g, 'Garruk, Veiled Butcher', 'bob')];
    g.objects[garruk]!.counters = { loyalty: 5 };
    const s = attacking(g, [wolf], { trigger_targets: { kind: 'trigger_targets', targets: [[obj(bear)], [bob], [obj(garruk)]] } as never });
    expect([s.objects[bear]!.damage, life(s, 'bob')[0], s.objects[garruk]!.counters.loyalty]).toEqual([1, 19, 4]);
  });

  it('Ib Halfheart, Goblin Tactician: a blocked Goblin goes off', () => {
    const g = game(['Ib Halfheart, Goblin Tactician', beast('Grunt', 'Goblin'), TITAN]);
    field(g, 'Ib Halfheart, Goblin Tactician');
    const [grunt, a, b, c] = [field(g, 'Grunt'), field(g, 'Titan', 'bob'), field(g, 'Titan', 'bob'), field(g, 'Titan', 'bob')];
    const s = blocking(g, [grunt], [[a, grunt], [b, grunt]]);
    expect([zone(s, grunt), [a, b, c].map((x) => s.objects[x]!.damage ?? 0)]).toEqual(['graveyard', [4, 4, 0]]);
  });

  it('Gollum, Riddle Master: by the quality chosen, each thing once', () => {
    const g = game(['Gollum, Riddle Master', card('Two', 'Sorcery', '{2}', 'You gain 0 life.'), card('One', 'Sorcery', '{1}', 'You gain 0 life.')]);
    mana(g);
    const even: Kinds = { as_enters: { kind: 'as_enters', choice: 'even', word: 'even' } as never };
    const s = theirs(say(g, 'Gollum, Riddle Master', {}, even).g);
    const n = hand(s);
    const third: Kinds = { trigger_targets: { kind: 'trigger_targets', modes: [2], targets: [] } as never };
    expect(hand(say(s, 'Two', {}, third, 'hand', 'bob').g) - n).toBe(1);
    expect(hand(say(s, 'One', {}, third, 'hand', 'bob').g) - n).toBe(0);
  });

  it('City of Solitude: in your own turn only', () => {
    const g = game(['City of Solitude', card('Zap', 'Instant', '{0}', 'You gain 1 life.'), free('Bell', 'Artifact', '{0}: You gain 1 life.')]);
    const zap = give(g, 'bob', 'Zap', 'hand');
    const [bell, mine_] = [field(g, 'Bell', 'bob'), field(g, 'Bell')];
    const [forest] = lands(g, 'bob', 1);
    const can = (x: GameState, p: string) => { x.priority = p; return [casts(x, zap, p).length > 0, uses(x, bell, p).length > 0, uses(x, mine_, p).length > 0, uses(x, forest!, p).length > 0]; };
    expect([can(structuredClone(g), 'bob').slice(0, 2), can(structuredClone(g), 'alice')[2]]).toEqual([[true, true], true]);
    field(g, 'City of Solitude');
    expect(can(structuredClone(g), 'bob')).toEqual([false, false, false, false]);
    expect(can(structuredClone(g), 'alice')[2]).toBe(true);
    expect(can(theirs(g), 'bob').slice(0, 2)).toEqual([true, true]);
  });

  it('Knight-Errant of Eos: as costly as many that convoked it', () => {
    const at = (n: number) => beast(`Squire ${n}`, 'Human', `{${n}}`);
    const g = game(['Knight-Errant of Eos', BEAR, at(1), at(2), at(3)]);
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear')];
    lands(g, 'alice', 1, 'Mountain');
    mana(g);
    const ids = onTop(g, 'alice', 'Squire 1', 'Squire 2', 'Squire 3');
    const got = (convoke: string[]) => zones(say(g, 'Knight-Errant of Eos', { costs: { convoke } }, picks((p) => p.candidates.slice(0, 2))).g, ...ids);
    expect(got([])).toEqual(['library', 'library', 'library']);
    expect(got([a, b])).toEqual(['hand', 'hand', 'library']);
  });

  it('Strength of the Tajuru: a target more for each kick', () => {
    const g = game(['Strength of the Tajuru', BEAR]);
    mana(g);
    const three = [field(g, 'Bear'), field(g, 'Bear'), field(g, 'Bear', 'bob')];
    const s = say(g, 'Strength of the Tajuru', { x: 3, kicked: 2, targets: [three.map(obj)] }).g;
    expect(three.map((x) => counters(s, x))).toEqual([3, 3, 3]);
    refused(() => say(g, 'Strength of the Tajuru', { x: 3, targets: [three.map(obj)] }));
    expect(counters(say(g, 'Strength of the Tajuru', { x: 2, ...aim(three[0]!) }).g, three[0]!)).toBe(2);
  });

  it('Undercellar Sweep: while you have the initiative, or whom you attack', () => {
    const g = game(['Undercellar Sweep', BEAR], { players: 3 });
    field(g, 'Undercellar Sweep');
    const bear = field(g, 'Bear');
    const n = (who: string | null, defender = bob) => { const x = structuredClone(g); (x as unknown as { initiative: string | null }).initiative = who; return tokens(attacking(x, [bear], option((p) => p.options[0]!), defender), 'alice', 'Soldier').length; };
    expect([n('alice'), n('bob'), n('carol'), n(null)]).toEqual([2, 2, 0, 0]);
  });

  it('The Tale of Tamiyo: again and again while they are alike', () => {
    const g = game(['The Tale of Tamiyo', BEAR, free('Rite', 'Sorcery'), free('Hall', 'Enchantment')]);
    mana(g);
    onTop(g, 'alice', 'Bear', 'Bear', 'Forest', 'Rite', 'Rite', 'Hall', 'Rite');
    const n = hand(g);
    const s = say(g, 'The Tale of Tamiyo').g;
    // Two Bears: a card, and again: a Rite and a Rite: a card, and again: a Rite and what is under it.
    expect([grave(s), hand(s) - n]).toEqual([6, 2]);
  });

  it('Lifeline: back at the end, if something else is there', () => {
    const g = game(['Lifeline', BEAR, TITAN]);
    field(g, 'Lifeline');
    const bear = field(g, 'Bear', 'bob');
    expect(zone(settle(ending(dies(g, bear))), bear)).toBe('graveyard');
    field(g, 'Titan');
    const s = dies(g, bear);
    expect(zone(s, bear)).toBe('graveyard');
    expect([zone(settle(ending(s)), bear), owner(settle(ending(s)), bear)]).toEqual(['battlefield', ['bob']]);
  });

  it('Reset: in their turn, after the upkeep', () => {
    const g = game(['Reset']);
    const reset = give(g, 'alice', 'Reset', 'hand');
    const can = (x: GameState) => { mana(x); x.priority = 'alice'; return casts(x, reset).length > 0; };
    expect([can(structuredClone(g)), can(settle(structuredClone(g), calm, (x) => x.active === 'bob' && x.step === 'upkeep')), can(settle(structuredClone(g), calm, (x) => x.active === 'bob' && x.step === 'draw'))]).toEqual([false, false, true]);
  });

  it('Chandra, Pyromaster: three copies of one', () => {
    const g = game(['Chandra, Pyromaster', free('Zap', 'Instant', 'You gain 3 life.'), BEAR]);
    const chandra = field(g, 'Chandra, Pyromaster');
    g.objects[chandra]!.counters = { loyalty: 7 };
    const [zap, bear] = onTop(g, 'alice', 'Zap', 'Bear');
    const s = activate(g, chandra, /ten cards/, {}, { ...these(zap!), ...yes });
    expect([life(s, 'alice')[0], zones(s, zap!, bear!)]).toEqual([29, ['exile', 'exile']]);
  });

  it('Gandalf, Westward Voyager: a card like it on top of a library', () => {
    const g = game(['Gandalf, Westward Voyager', card('Rain', 'Sorcery', '{5}', 'You gain 3 life.'), BEAR, free('Rite', 'Sorcery')], { players: 3 });
    mana(g);
    field(g, 'Gandalf, Westward Voyager');
    onTop(g, 'bob', 'Bear');
    const go = (top: string) => { const x = structuredClone(g); onTop(x, 'carol', top); const n = [hand(x), hand(x, 'bob'), hand(x, 'carol')]; const s = say(x, 'Rain').g; return [life(s, 'alice')[0], hand(s) - n[0]!, hand(s, 'bob') - n[1]!, hand(s, 'carol') - n[2]!]; };
    expect([go('Rite'), go('Bear')]).toEqual([[26, 0, 1, 1], [23, 1, 0, 0]]);
  });

  it('Lodestone Bauble: lands on top, and a card next upkeep', () => {
    const g = game(['Lodestone Bauble']);
    mana(g);
    const bauble = field(g, 'Lodestone Bauble');
    const [a, b] = [yard(g, 'Forest', 'bob'), yard(g, 'Forest', 'bob')];
    const other = yard(g, 'Forest');
    refused(() => activate(g, bauble, /graveyard/, { targets: [[obj(a), obj(other)]] }));
    const s = activate(g, bauble, /graveyard/, { targets: [[obj(a), obj(b)]] }, { choose_objects: ((p: { candidates: string[] }) => ({ kind: 'choose_objects', objects: p.candidates })) as never });
    expect(new Set(deck(s, 'bob').slice(0, 2))).toEqual(new Set([a, b]));
    const n = hand(s, 'bob');
    expect(hand(until(s, 'bob', 'draw'), 'bob') - n).toBe(2);
  });

  it('Lavabrink Floodgates: the third counter lets it out', () => {
    const g = game(['Lavabrink Floodgates', BEAR, TITAN]);
    const gates = field(g, 'Lavabrink Floodgates');
    const [bear, titan] = [field(g, 'Bear'), field(g, 'Titan', 'bob')];
    const go = (n: number, w: RegExp) => { const x = structuredClone(g); x.objects[gates]!.counters = { doom: n }; return until(x, 'bob', 'draw', option((p) => p.options.find((o) => w.test(o))!)); };
    expect([counters(go(1, /Put/), gates, 'doom'), counters(go(1, /Remove/), gates, 'doom'), counters(go(1, /neither/), gates, 'doom')]).toEqual([2, 0, 1]);
    const s = go(2, /Put/);
    expect([zones(s, gates, bear), s.objects[titan]!.damage]).toEqual([['graveyard', 'graveyard'], 6]);
  });

  it('Ms. Marvel, Kamala Khan: as strong as the hand is full', () => {
    const g = game(['Ms. Marvel, Kamala Khan', free('Trick', 'Instant', 'Target creature gains flying until end of turn.')]);
    const ms = field(g, 'Ms. Marvel, Kamala Khan');
    const s = say(g, 'Trick', aim(ms)).g;
    expect(size(s, ms)).toEqual([hand(s), 4]);
    const before = size(s, ms)[0]!;
    const more = say(s, 'Free Draw').g;
    expect(size(more, ms)[0]).toBe(before + 1);
    expect(size(later(s), ms)).toEqual([1, 4]);
  });

  it('Spirit-Sister’s Call: one permanent for another of its kind', () => {
    const g = game(["Spirit-Sister's Call", BEAR, free('Relic', 'Artifact')]);
    field(g, "Spirit-Sister's Call");
    const relic = field(g, 'Relic');
    const bear = field(g, 'Bear');
    const dead = yard(g, 'Bear');
    const s = settle(ending(g, { ...onto(dead), ...yes, ...first }));
    expect(zones(s, relic, bear, dead)).toEqual(['battlefield', 'graveyard', 'battlefield']);
    expect(zone(dies(s, dead), dead)).toBe('exile');
  });

  it('Storrev, Devkarin Lich: not what died in this combat', () => {
    const g = game(['Storrev, Devkarin Lich', BEAR, TITAN]);
    const [lich, bear, titan] = [field(g, 'Storrev, Devkarin Lich'), field(g, 'Bear'), field(g, 'Titan', 'bob')];
    const old = yard(g, 'Bear');
    const s = until(blocking(g, [lich, bear], [[titan, bear]]), 'alice', 'main2', onto(old));
    expect(zones(s, bear, old)).toEqual(['graveyard', 'hand']);
    const h = game(['Storrev, Devkarin Lich', BEAR, TITAN]);
    const [l2, b2, t2] = [field(h, 'Storrev, Devkarin Lich'), field(h, 'Bear'), field(h, 'Titan', 'bob')];
    expect(zone(until(blocking(h, [l2, b2], [[t2, b2]]), 'alice', 'main2'), b2)).toBe('graveyard');
    // One that died before the fight is there to be had.
    const early = dies(h, b2);
    expect(zone(until(attacking(early, [l2]), 'alice', 'main2'), b2)).toBe('hand');
  });

  it('Spiteful Repossession: the difference in lands, and that much Treasure', () => {
    const g = game(['Spiteful Repossession'], { players: 3 });
    mana(g);
    lands(g, 'alice', 1);
    lands(g, 'bob', 3);
    lands(g, 'carol', 1);
    const s = say(g, 'Spiteful Repossession').g;
    expect([life(s, 'bob', 'carol'), tokens(s, 'alice', 'Treasure').length]).toEqual([[18, 20], 2]);
  });

  it('Hellcarver Demon: everything for six cards', () => {
    const g = game(['Hellcarver Demon', BEAR, free('Zap', 'Instant', 'You gain 3 life.')]);
    const [demon, bear] = [field(g, 'Hellcarver Demon'), field(g, 'Bear')];
    const [zap, b2] = onTop(g, 'alice', 'Zap', 'Bear', 'Forest', 'Forest', 'Forest', 'Forest');
    const s = until(attacking(g, [demon]), 'alice', 'main2', { ...yes, ...every });
    expect([hand(s), zones(s, demon, bear, zap!, b2!), life(s, 'alice')[0]]).toEqual([0, ['battlefield', 'graveyard', 'graveyard', 'battlefield'], 23]);
  });

  it('Vengeful Pharaoh: out of the graveyard at whoever hits you', () => {
    const g = game(['Vengeful Pharaoh', BEAR]);
    const pharaoh = yard(g, 'Vengeful Pharaoh', 'bob');
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear')];
    const s = until(attacking(g, [a, b]), 'alice', 'main2', { trigger_targets: { kind: 'trigger_targets', targets: [[obj(a)]] } as never });
    expect([zones(s, pharaoh, a, b), deck(s, 'bob')[0]]).toEqual([['library', 'graveyard', 'battlefield'], pharaoh]);
  });

  it('Psychic Surgery: whenever they shuffle', () => {
    const g = game(['Psychic Surgery', free('Riffle', 'Sorcery', 'Target player shuffles their library.')]);
    field(g, 'Psychic Surgery');
    const asked: string[] = [];
    const s = say(g, 'Riffle', at_('bob'), { ...yes, choose_objects: ((p: { player: string; candidates: string[]; min: number }) => (asked.push(p.player), { kind: 'choose_objects', objects: p.candidates.slice(0, Math.max(1, p.min)) })) as never }).g;
    expect([s.zones.exile.filter((x) => s.objects[x]!.owner === 'bob').length, [...new Set(asked)]]).toEqual([1, ['alice']]);
    expect(say(g, 'Riffle', at_('alice'), yes).g.zones.exile.length).toBe(0);
  });

  it('Rowan Kenrith: every one of theirs, all of their next turn', () => {
    const g = game(['Rowan Kenrith', BEAR]);
    const rowan = field(g, 'Rowan Kenrith');
    const bear = field(g, 'Bear', 'bob');
    const s = activate(g, rowan, /next turn/, at_('bob'));
    const t = settle(s, {}, (x) => x.active === 'bob' && x.pending?.kind === 'declare_attackers');
    refused(() => act(t, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [] } } as never));
    void bear;
    const u = settle(g, {}, (x) => x.active === 'bob' && x.pending?.kind === 'declare_attackers');
    act(u, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [] } } as never);
  });

  it('Suspend Aggression: each owner has a turn to play theirs', () => {
    const g = game(['Suspend Aggression', beast('Ox', 'Ox', '{0}')]);
    mana(g);
    const ox = field(g, 'Ox', 'bob');
    const [top] = onTop(g, 'alice', 'Ox');
    const s = say(g, 'Suspend Aggression', aim(ox)).g;
    expect([zones(s, ox, top!), casts(s, top!).length > 0]).toEqual([['exile', 'exile'], true]);
    const b = theirs(s);
    expect([casts(b, ox, 'bob').length > 0, casts(b, top!, 'bob').length]).toEqual([true, 0]);
    expect(casts(theirs(mine(b)), ox, 'bob').length).toBe(0);
  });

  it('Xira, the Golden Sting: an egg, and what hatches', () => {
    const g = game(['Xira, the Golden Sting', BEAR]);
    const xira = field(g, 'Xira, the Golden Sting');
    const bear = field(g, 'Bear', 'bob');
    const s = until(attacking(g, [xira], onto(bear)), 'alice', 'main2');
    expect(counters(s, bear, 'egg')).toBe(1);
    const n = hand(s);
    const d = dies(later(s), bear);
    expect(tokens(d, 'alice', 'Insect').length).toBe(1);
    const x = structuredClone(s);
    x.objects[bear]!.counters = {};
    expect([hand(dies(x, bear)) - n, hand(dies(s, bear)) - n]).toEqual([0, 1]);
  });

  it('Triumph of Saint Katherine: into the next seven cards', () => {
    const g = game(['Triumph of Saint Katherine']);
    const saint = field(g, 'Triumph of Saint Katherine');
    const top = deck(g).slice(0, 6);
    const n = deck(g).length;
    const s = dies(g, saint);
    expect([new Set(deck(s).slice(0, 7)), deck(s).length - n]).toEqual([new Set([saint, ...top]), 1]);
  });

  it('Merieke Ri Berit: yours, until she stirs', () => {
    const g = game(['Merieke Ri Berit', BEAR, free('Jolt', 'Instant', 'Untap target creature.')]);
    const [mb, bear] = [field(g, 'Merieke Ri Berit'), field(g, 'Bear', 'bob')];
    const s = activate(g, mb, /Gain control/, aim(bear));
    expect([owner(s, bear), zone(mine(s), bear), mine(s).objects[mb]!.tapped]).toEqual([['alice'], 'battlefield', true]);
    expect(zone(say(s, 'Jolt', aim(mb)).g, bear)).toBe('graveyard');
    expect(zone(dies(s, mb), bear)).toBe('graveyard');
  });

  it('Full Bore: more for one that was warped in', () => {
    const g = game(['Full Bore', beast('Comet', 'Elemental', '{5}', { oracle_text: 'Warp {0}' })]);
    mana(g);
    const id = give(g, 'alice', 'Comet', 'hand');
    const go = (more: object) => { const s = settle(act(g, { type: 'cast', player: 'alice', object: id, autoTap: true, ...more } as never)); const t = say(s, 'Full Bore', aim(id)).g; return [size(t, id), has(t, id, 'trample'), has(t, id, 'haste')]; };
    expect([go({}), go({ alt: 'warp' })]).toEqual([[[5, 4], false, false], [[5, 4], true, true]]);
  });

  it('Kaya, Spirits’ Justice: one of yours, and one of each other’s', () => {
    const g = game(["Kaya, Spirits' Justice", BEAR], { players: 3 });
    const kaya = field(g, "Kaya, Spirits' Justice");
    g.objects[kaya]!.counters = { loyalty: 3 };
    const [a, b, c] = [field(g, 'Bear'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'carol')];
    const s = activate(g, kaya, /Exile target creature you control/, { targets: [[obj(a)], [obj(b), obj(c)]] });
    expect(zones(s, a, b, c)).toEqual(['exile', 'exile', 'exile']);
  });

  it('The War Games: Warriors that have to fight, until it is over', () => {
    const g = game(['The War Games', BEAR]);
    mana(g);
    const s = say(g, 'The War Games').g;
    const [w] = tokens(s, 'bob', 'Warrior');
    const goaded = (x: GameState) => (now(x, w!).combat as { goaded?: boolean }[]).some((c) => c.goaded);
    expect([tokens(s, 'alice', 'Warrior').length, tokens(s, 'bob', 'Warrior').length, s.objects[w!]!.tapped, goaded(s)]).toEqual([3, 3, true, true]);
    const saga = s.zones.battlefield.find((x) => s.objects[x]!.card === 'The War Games')!;
    const gone = structuredClone(s);
    gone.objects[saga]!.counters = { lore: 3 };
    const bear = field(gone, 'Bear');
    const end = until(later(gone, HAVE_TO), 'alice', 'main1', { ...yes, ...these(bear), ...HAVE_TO });
    expect([zone(end, bear), zone(end, saga), tokens(end, 'bob', 'Warrior').length]).toEqual(['exile', 'graveyard', 0]);
  });

  it('Creeping Dread: three for whoever’s card was like yours', () => {
    const g = game(['Creeping Dread', BEAR, free('Rite', 'Sorcery')], { players: 3 });
    field(g, 'Creeping Dread');
    for (const p of ['alice', 'bob', 'carol']) while (g.zones.hand[p]!.length) g.zones.library[p]!.push(g.zones.hand[p]!.pop()!);
    give(g, 'alice', 'Bear', 'hand');
    give(g, 'bob', 'Bear', 'hand');
    give(g, 'carol', 'Rite', 'hand');
    const s = until(later(g), 'alice', 'draw', bin);
    expect(life(s, 'alice', 'bob', 'carol')).toEqual([20, 17, 20]);
  });

  it('Invasion of Ravnica // Guildpact Paragon: two colors, no more and no less', () => {
    const two = (n: string) => card(n, 'Creature — Elf', '{G}{W}', '', { power: '2', toughness: '2', colors: ['G', 'W'] } as never);
    const g = game(['Invasion of Ravnica // Guildpact Paragon', two('Pair'), BEAR]);
    mana(g);
    const [pair, bear] = [field(g, 'Pair', 'bob'), field(g, 'Bear', 'bob')];
    const s = say(g, 'Invasion of Ravnica // Guildpact Paragon', {}, { ...onto(bear), as_enters: { kind: 'as_enters', choice: 'bob' } as never }).g;
    expect(zones(s, pair, bear)).toEqual(['battlefield', 'exile']);
  });

  it('Quicksilver Fountain: land after land is an Island', () => {
    const g = game(['Quicksilver Fountain']);
    field(g, 'Quicksilver Fountain');
    const [forest] = lands(g, 'bob', 1);
    const s = until(g, 'bob', 'draw', onto(forest!));
    expect([counters(s, forest!, 'flood'), now(s, forest!).subtypes]).toEqual([1, ['Island']]);
    expect(counters(until(s, 'bob', 'main2'), forest!, 'flood')).toBe(1);
    const e = settle(until(s, 'bob', 'end'));
    expect([counters(e, forest!, 'flood'), now(e, forest!).subtypes]).toEqual([0, ['Forest']]);
    const h = structuredClone(g);
    lands(h, 'alice', 1);
    expect(counters(settle(until(h, 'bob', 'end', onto(forest!))), forest!, 'flood')).toBe(1);
  });

  it('Magosi, the Waterveil: a turn now for a turn later', () => {
    const g = game(['Magosi, the Waterveil']);
    mana(g);
    const land = field(g, 'Magosi, the Waterveil');
    const s = activate(g, land, /Skip/);
    expect(counters(s, land, 'eon')).toBe(1);
    const next = settle(until(s, 'bob', 'end'), calm, (x) => x.step === 'upkeep');
    expect(next.active).toBe('bob');
    const again = structuredClone(s);
    again.objects[land]!.tapped = false;
    const x = activate(again, land, /extra turn/);
    expect([zone(x, land), settle(x, calm, (y) => y.step === 'upkeep').active]).toEqual(['hand', 'bob']);
  });

  it('Laboratory Drudge: for a spell or an ability out of a graveyard', () => {
    const g = game(['Laboratory Drudge', free('Echo', 'Sorcery', 'You gain 1 life.\nFlashback {0}'), free('Relic', 'Artifact', '{0}, Exile this card from your graveyard: You gain 1 life.')]);
    field(g, 'Laboratory Drudge');
    const [echo, relic] = [yard(g, 'Echo'), yard(g, 'Relic')];
    const drew = (s: GameState) => { const n = hand(s); return hand(settle(ending(s))) - n; };
    expect(drew(g)).toBe(0);
    expect(drew(say(g, 'Echo').g)).toBe(0);
    expect(drew(settle(act(g, { type: 'cast', player: 'alice', object: echo, ...(casts(g, echo)[0] as object) } as never)))).toBe(1);
    expect(drew(activate(g, relic, /Exile this card/))).toBe(1);
  });

  it('Ashes of the Fallen: the dead are all of a kind', () => {
    const g = game(['Ashes of the Fallen', BEAR]);
    mana(g);
    const bear = yard(g, 'Bear');
    const s = say(g, 'Ashes of the Fallen', {}, { as_enters: { kind: 'as_enters', choice: 'Elf' } as never }).g;
    expect([now(s, bear).subtypes, now(s, yard(s, 'Bear', 'bob')).subtypes]).toEqual([['Bear', 'Elf'], ['Bear']]);
  });
});

describe('entries 430 to 530', () => {
  it('Cut Short: a tapped creature, or a planeswalker that was used', () => {
    const g = game(['Cut Short', BEAR, 'Garruk, Veiled Butcher']);
    mana(g);
    const [a, b, garruk] = [field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Garruk, Veiled Butcher')];
    g.objects[garruk]!.counters = { loyalty: 5 };
    g.objects[a]!.tapped = true;
    // (Garruk's own words: what would die is exiled.)
    expect(zone(say(g, 'Cut Short', aim(a)).g, a)).toBe('exile');
    refused(() => say(g, 'Cut Short', aim(b)));
    refused(() => say(g, 'Cut Short', aim(garruk)));
    const s = activate(g, garruk, /-4/, aim(b));
    expect(zone(say(s, 'Cut Short', aim(garruk)).g, garruk)).toBe('graveyard');
  });

  it('Uphill Battle: what they cast comes in tapped, what is put there doesn’t', () => {
    const g = game(['Uphill Battle', BEAR, free('Summon', 'Sorcery', 'Create a 1/1 white Soldier creature token.')]);
    field(g, 'Uphill Battle');
    const s = say(say(theirs(g), 'Bear', {}, {}, 'hand', 'bob').g, 'Summon', {}, {}, 'hand', 'bob').g;
    const [bear, soldier] = s.zones.battlefield.slice(-2);
    expect([s.objects[bear!]!.tapped, s.objects[soldier!]!.tapped]).toEqual([true, false]);
    const mine_ = say(g, 'Bear').g;
    expect(mine_.objects[mine_.zones.battlefield.at(-1)!]!.tapped).toBe(false);
  });

  it('Land Grant: free with no lands in hand', () => {
    const g = game(['Land Grant', BEAR]);
    while (hand(g)) deck(g).push(g.zones.hand.alice!.pop()!);
    const grant = give(g, 'alice', 'Land Grant', 'hand');
    give(g, 'alice', 'Bear', 'hand');
    expect(casts(g, grant).length).toBe(1);
    const s = settle(act(g, { type: 'cast', player: 'alice', object: grant, ...(casts(g, grant)[0] as object) } as never), { search: ((p: { candidates: string[] }) => ({ kind: 'search', objects: p.candidates.slice(0, 1) })) as never });
    expect(hand(s)).toBe(2);
    expect(casts(s, give(s, 'alice', 'Land Grant', 'hand')).length).toBe(0);
  });

  it('Soul Exchange: better for a Thrull', () => {
    const g = game(['Soul Exchange', BEAR, beast('Thing', 'Thrull')]);
    mana(g);
    const [bear, thrull, dead] = [field(g, 'Bear'), field(g, 'Thing'), yard(g, 'Bear')];
    const go = (id: string) => { const s = say(g, 'Soul Exchange', { ...aim(dead), costs: { exile: [id] } }).g; return [zones(s, id, dead), counters(s, dead, '+2/+2')]; };
    expect([go(bear), go(thrull)]).toEqual([[['exile', 'battlefield'], 0], [['exile', 'battlefield'], 1]]);
  });

  it('Power of Persuasion: back, away or yours', () => {
    const g = game(['Power of Persuasion', BEAR]);
    mana(g);
    const bear = field(g, 'Bear', 'bob');
    const go = (x: GameState) => { const s = say(x, 'Power of Persuasion', aim(bear), option((p) => p.options[0]!)).g; return [zone(s, bear), owner(s, bear)[0]]; };
    expect(outcomes(g, go, 100)).toEqual(['["battlefield","alice"]', '["hand","bob"]', '["library","bob"]']);
  });

  it('Shai-Hulud: a land for each who lost something', () => {
    const g = game(['Shai-Hulud', free('Relic', 'Artifact'), free('Dune', 'Land — Desert')], { players: 3 });
    mana(g);
    const relics = [field(g, 'Relic', 'bob'), field(g, 'Relic', 'bob'), field(g, 'Relic', 'carol')];
    const [dune] = onTop(g, 'alice', 'Dune');
    const s = say(g, 'Shai-Hulud', {}, find(2, dune!)).g;
    expect([zones(s, ...relics, dune!), s.objects[dune!]!.tapped, s.zones.battlefield.length - g.zones.battlefield.length]).toEqual([['graveyard', 'graveyard', 'graveyard', 'battlefield'], true, 0]);
  });

  it('Triarch Stalker: menace for whoever goes the way it points', () => {
    const g = game(['Triarch Stalker', BEAR], { players: 3 });
    field(g, 'Triarch Stalker');
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear')];
    const s = both(g, a, b, option((p) => p.options.find((o) => /bob/i.test(o))!));
    expect([has(s, a, 'menace'), has(s, b, 'menace')]).toEqual([true, false]);
  });

  it('First Family: the colors you have and have cast', () => {
    const g = game(['First Family', card('Elf', 'Creature — Elf', '{G}', '', { power: '1', toughness: '1', colors: ['G'] } as never), card('Zap', 'Instant', '{R}', 'You gain 0 life.')]);
    mana(g);
    field(g, 'Elf');
    const n = hand(g);
    // Green on the board; its own green and blue.
    const s = say(g, 'First Family').g;
    expect([hand(s) - n, life(s, 'alice')[0]]).toEqual([2, 22]);
    expect(life(say(say(g, 'Zap').g, 'First Family').g, 'alice')[0]).toBe(23);
  });

  it('Blood Tyrant: fed by everyone', () => {
    const g = game(['Blood Tyrant'], { players: 3 });
    const tyrant = field(g, 'Blood Tyrant');
    const s = until(later(g), 'alice', 'draw');
    expect([counters(s, tyrant), life(s, 'alice', 'bob', 'carol')]).toEqual([3, [19, 19, 19]]);
  });

  it('Domri, Chaos Bringer: riot for what the mana goes into', () => {
    const g = game(['Domri, Chaos Bringer', card('Ogre', 'Creature — Ogre', '{R}', '', { power: '2', toughness: '2', colors: ['R'] } as never)]);
    const domri = field(g, 'Domri, Chaos Bringer');
    g.objects[domri]!.counters = { loyalty: 5 };
    const s = activate(g, domri, /Add/, {}, option((p) => p.options.find((o) => /R/.test(o)) ?? p.options[0]!));
    expect(s.objects[domri]!.counters.loyalty).toBe(6);
    const go = (x: GameState, yes_: boolean) => { const t = say(x, 'Ogre', {}, { as_enters: { kind: 'as_enters', yes: yes_, choice: yes_ ? 'counter' : 'haste', pay: yes_ } as never }).g; const o = t.zones.battlefield.at(-1)!; return [counters(t, o), has(t, o, 'haste')]; };
    expect([go(s, true), go(s, false)]).toEqual([[1, false], [0, true]]);
    const plain = structuredClone(g);
    mana(plain);
    expect(go(plain, true)).toEqual([0, false]);
  });

  it('Predatory Focus: past the blockers', () => {
    const g = game(['Predatory Focus', BEAR, TITAN]);
    mana(g);
    const [bear, titan] = [field(g, 'Bear'), field(g, 'Titan', 'bob')];
    const s = say(g, 'Predatory Focus').g;
    const t = until(blocking(s, [bear], [[titan, bear]]), 'alice', 'main2', { assign_combat_damage: { kind: 'assign_combat_damage', assignments: { [bear]: [{ to: bob, amount: 2 }] } } as never });
    expect(life(t, 'bob')[0]).toBe(18);
  });

  it('Beastie Beatdown: its power at theirs', () => {
    const g = game(['Beastie Beatdown', TITAN, BEAR]);
    mana(g);
    const [bear, titan] = [field(g, 'Bear'), field(g, 'Titan', 'bob')];
    const s = say(g, 'Beastie Beatdown', aim(bear, titan)).g;
    expect([s.objects[titan]!.damage, s.objects[bear]!.damage ?? 0]).toEqual([2, 0]);
  });

  it('Sanctifier en-Vec: nothing black or red stays in a graveyard', () => {
    const of = (n: string, c: string, t = 'Creature — Elf') => card(n, t, '{0}', '', { power: '1', toughness: '1', colors: [c] } as never);
    const g = game(['Sanctifier en-Vec', of('Imp', 'B'), of('Elf', 'G'), of('Rage', 'R', 'Instant')]);
    mana(g);
    const [imp, elf] = [yard(g, 'Imp', 'bob'), yard(g, 'Elf', 'bob')];
    const s = say(g, 'Sanctifier en-Vec').g;
    expect(zones(s, imp, elf)).toEqual(['exile', 'graveyard']);
    const [i2, e2] = [field(s, 'Imp', 'bob'), field(s, 'Elf', 'bob')];
    expect([zone(dies(s, i2), i2), zone(dies(s, e2), e2)]).toEqual(['exile', 'graveyard']);
    const r = say(s, 'Rage');
    expect(r.g.zones.exile.length).toBe(s.zones.exile.length + 1);
  });

  it('Silver Surfer, Cosmic Voyager: away until the end, the lands tapped', () => {
    const g = game(['Silver Surfer, Cosmic Voyager', BEAR]);
    mana(g);
    const [bear, [forest]] = [field(g, 'Bear'), lands(g, 'alice', 1)];
    const s = say(g, 'Silver Surfer, Cosmic Voyager', {}, { trigger_targets: { kind: 'trigger_targets', targets: [[obj(bear), obj(forest!)]] } as never }).g;
    expect(zones(s, bear, forest!)).toEqual(['exile', 'exile']);
    const e = settle(ending(s));
    expect([zones(e, bear, forest!), e.objects[bear]!.tapped, e.objects[forest!]!.tapped]).toEqual([['battlefield', 'battlefield'], false, true]);
  });

  it('Mossbridge Troll: ten power of others', () => {
    const g = game(['Mossbridge Troll', TITAN, BEAR]);
    const [troll, a, b, c] = [field(g, 'Mossbridge Troll'), field(g, 'Titan'), field(g, 'Titan'), field(g, 'Bear')];
    refused(() => activate(g, troll, /Tap any number/, { costs: { crew: [a, c] } }));
    refused(() => activate(g, troll, /Tap any number/, { costs: { crew: [a, troll] } }));
    const s = activate(g, troll, /Tap any number/, { costs: { crew: [a, b] } });
    expect([size(s, troll), s.objects[a]!.tapped, s.objects[c]!.tapped]).toEqual([[25, 25], true, false]);
  });

  it('Kalitas, Bloodchief of Ghet: a Vampire the size of what died', () => {
    const g = game(['Kalitas, Bloodchief of Ghet', TITAN, beast('Rock', 'Wall', '{0}', { oracle_text: 'Indestructible' })]);
    mana(g);
    const [kalitas, titan, rock] = [field(g, 'Kalitas, Bloodchief of Ghet'), field(g, 'Titan', 'bob'), field(g, 'Rock', 'bob')];
    const s = activate(g, kalitas, /Destroy/, aim(titan));
    expect(tokens(s, 'alice', 'Vampire').map((t) => size(s, t))).toEqual([[7, 7]]);
    expect(tokens(activate(g, kalitas, /Destroy/, aim(rock)), 'alice', 'Vampire').length).toBe(0);
  });

  it('Dance of Many: the enchantment and its copy go together', () => {
    const g = game(['Dance of Many', TITAN]);
    mana(g);
    const titan = field(g, 'Titan', 'bob');
    const s = say(g, 'Dance of Many', {}, onto(titan)).g;
    const dance = s.zones.battlefield.find((x) => s.objects[x]!.card === 'Dance of Many')!;
    const [copy] = tokens(s, 'alice', 'Titan');
    expect(size(s, copy!)).toEqual([7, 7]);
    expect(zone(dies(s, copy!), dance)).toBe('graveyard');
    const gone = until(later(s), 'alice', 'draw', pay(false));
    expect([zone(gone, dance), tokens(gone, 'alice', 'Titan').length]).toEqual(['graveyard', 0]);
  });

  it('Triumph of Gerrard: the strongest of yours', () => {
    const g = game(['Triumph of Gerrard', TITAN, BEAR]);
    mana(g);
    const [titan, bear, other] = [field(g, 'Titan'), field(g, 'Bear'), field(g, 'Titan', 'bob')];
    plus(g, other, 3);
    const s = say(g, 'Triumph of Gerrard').g;
    expect([counters(s, titan), counters(s, bear)]).toEqual([1, 0]);
    refused(() => say(g, 'Triumph of Gerrard', {}, onto(bear)) && (() => { const x = structuredClone(g); plus(x, bear, 5); const t = say(x, 'Triumph of Gerrard').g; expect(counters(t, titan)).toBe(1); })());
    const saga = s.zones.battlefield.find((x) => s.objects[x]!.card === 'Triumph of Gerrard')!;
    s.objects[saga]!.counters = { lore: 2 };
    const t = until(later(s), 'alice', 'main1');
    expect(['flying', 'first_strike', 'lifelink'].map((k) => has(t, titan, k))).toEqual([true, true, true]);
  });

  it('Tetzin, Gnome Champion: for it and other double-faced artifacts', () => {
    const g = game(['Tetzin, Gnome Champion // The Golden-Gear Colossus', free('Relic', 'Artifact')]);
    mana(g);
    const [a] = onTop(g, 'alice', 'Relic', 'Forest', 'Forest');
    const take: Kinds = { ...yes, ...first };
    const s = say(g, 'Tetzin, Gnome Champion // The Golden-Gear Colossus', {}, take).g;
    expect([zone(s, a!), grave(s)]).toEqual(['hand', 2]);
    expect(grave(say(s, 'Relic').g)).toBe(2);
  });

  it('Blink: into the library, and a Clue for it; Angels that hide', () => {
    const g = game(['Blink', BEAR]);
    mana(g);
    const bear = field(g, 'Bear', 'bob');
    const s = say(g, 'Blink', {}, onto(bear)).g;
    expect([zone(s, bear), tokens(s, 'bob', 'Clue').length]).toEqual(['library', 1]);
    const t = until(later(s), 'alice', 'main1');
    const [angel] = tokens(t, 'alice', 'Alien Angel');
    expect(size(t, angel!)).toEqual([2, 2]);
    const b = theirs(t);
    const c = say(b, 'Bear', {}, {}, 'hand', 'bob').g;
    expect([now(c, angel!).types.includes('Creature'), now(until(c, 'alice', 'main1', onto(c.zones.battlefield.at(-1)!)), angel!).types.includes('Creature')]).toEqual([false, true]);
  });

  it('Avacyn, Guardian Angel: nothing of that color hurts', () => {
    const zap = (n: string, c: string) => card(n, 'Instant', '{0}', `${n} deals 2 damage to any target.`, { colors: [c] } as never);
    const g = game(['Avacyn, Guardian Angel', zap('Burn', 'R'), zap('Chill', 'U'), TITAN]);
    mana(g);
    const [avacyn, titan] = [field(g, 'Avacyn, Guardian Angel'), field(g, 'Titan')];
    const red: Kinds = { ...option((p) => p.options.find((o) => /red|^R$/i.test(o)) ?? p.options[0]!) };
    const s = activate(g, avacyn, /another target creature/, aim(titan), red);
    expect(['Burn', 'Chill'].map((n) => say(s, n, aim(titan)).g.objects[titan]!.damage ?? 0)).toEqual([0, 2]);
    const p = activate(g, avacyn, /player or planeswalker/, at_('alice'), red);
    expect(['Burn', 'Chill'].map((n) => life(say(p, n, at_('alice')).g, 'alice')[0])).toEqual([20, 18]);
  });

  it('Volcano Hellion: as much as you dare', () => {
    const g = game(['Volcano Hellion', TITAN]);
    mana(g);
    const titan = field(g, 'Titan', 'bob');
    const s = say(g, 'Volcano Hellion', {}, { ...onto(titan), ...option(() => '5') }).g;
    expect([s.objects[titan]!.damage, life(s, 'alice')[0]]).toEqual([5, 15]);
  });

  it('Blood Sun: lands do nothing but make mana', () => {
    const g = game(['Blood Sun', free('Spire', 'Land', 'This land enters tapped.\nWhen this land enters, you gain 1 life.\n{T}: Add {R}.\n{0}: You gain 5 life.')]);
    const spire = field(g, 'Spire');
    const [forest] = lands(g, 'alice', 1);
    const acts = (x: GameState) => uses(x, spire).length;
    const made = (x: GameState, land: string) => { const p = act(x, { type: 'activate_mana', player: 'alice', object: land, ability: 0 } as never).players.alice!.pool; return p.R + p.G; };
    const before = acts(g);
    field(g, 'Blood Sun');
    expect([before, acts(g), made(g, forest!), made(g, spire)]).toEqual([1, 0, 1, 1]);
    const id = give(g, 'alice', 'Spire', 'hand');
    const s = settle(act(g, { type: 'play_land', player: 'alice', object: id } as never));
    expect([s.objects[id]!.tapped, life(s, 'alice')[0]]).toEqual([false, 20]);
  });
});

/** Further on: grammar/crown.ts. */
describe('entries 530 to 640', () => {
  it('Midnight Oil: a card more, and a smaller hand', () => {
    const g = game(['Midnight Oil']);
    mana(g);
    const s = say(g, 'Midnight Oil').g;
    const oil = s.zones.battlefield.at(-1)!;
    const hours = counters(s, oil, 'hour');
    const n = hand(until(s, 'bob', 'end'));
    const t = mine(s);
    expect([hours - counters(t, oil, 'hour'), hand(t) - n]).toEqual([2, 2]);
    t.objects[oil]!.counters = { hour: 3 };
    expect(hand(until(t, 'bob', 'upkeep'))).toBe(3);
  });

  it('Rakdos the Defiler: half of it, but for Demons', () => {
    const g = game(['Rakdos the Defiler', BEAR]);
    const rakdos = field(g, 'Rakdos the Defiler');
    const bears = [1, 2, 3].map(() => field(g, 'Bear'));
    const others = [1, 2, 3, 4, 5].map(() => field(g, 'Bear', 'bob'));
    const s = until(attacking(g, [rakdos], GIVE), 'alice', 'main2', GIVE);
    const alive = (ids: string[]) => ids.filter((x) => zone(s, x) === 'battlefield').length;
    expect([alive([rakdos]), alive(bears), alive(others)]).toEqual([1, 1, 2]);
  });

  it('Dimir Strandcatcher: as many as are attacked; and for three cards binned', () => {
    const g = game(['Dimir Strandcatcher', BEAR, free('Dredge', 'Sorcery', 'Mill three cards.'), free('Sip', 'Sorcery', 'Mill a card.')], { players: 3 });
    field(g, 'Dimir Strandcatcher');
    const [a, b] = [field(g, 'Bear'), field(g, 'Bear')];
    let seen = 0;
    both(g, a, b, { surveil: ((p: { objects?: string[]; cards?: string[]; candidates?: string[] }) => { const l = p.objects ?? p.cards ?? p.candidates ?? []; seen = l.length; return { kind: 'surveil', top: l, graveyard: [] }; }) as never });
    expect(seen).toBe(2);
    const drew = (s: GameState) => { const n = hand(s); return hand(settle(ending(s))) - n; };
    expect([drew(g), drew(say(g, 'Sip').g), drew(say(g, 'Dredge').g)]).toEqual([0, 0, 1]);
    // What dies doesn't count, though the card that killed it does.
    expect(drew(dies(dies(g, a), b))).toBe(0);
  });

  it('Song of Inspiration: more of a chance for bigger cards', () => {
    const g = game(['Song of Inspiration', card('Big', 'Artifact', '{9}', '')]);
    mana(g);
    const [a, b] = [yard(g, 'Big'), yard(g, 'Big')];
    const go = (ids: string[]) => outcomes(g, (x) => { const s = say(x, 'Song of Inspiration', { targets: [ids.map(obj)] }).g; return [...zones(s, ...ids), life(s, 'alice')[0]]; }, 80);
    expect(go([a, b])).toEqual(['["hand","hand",38]']);
    expect(go([a])).toEqual(['["hand",20]', '["hand",29]']);
  });

  it('Redemptor Dreadnought: who is inside', () => {
    const g = game(['Redemptor Dreadnought', TITAN]);
    mana(g);
    const titan = yard(g, 'Titan');
    const id = give(g, 'alice', 'Redemptor Dreadnought', 'hand');
    const go = (more: object) => { const s = settle(act(g, { type: 'cast', player: 'alice', object: id, autoTap: true, ...more } as never)); s.objects[id]!.sick = false; return [zone(s, titan), size(attacking(s, [id]), id)]; };
    expect(go({})).toEqual(['graveyard', [4, 4]]);
    expect(go({ extras: ['exiled'], costs: { exile: [titan] } })).toEqual(['exile', [11, 11]]);
  });

  it('Kheru Mind-Eater: out of their hand, into yours to play', () => {
    const g = game(['Kheru Mind-Eater', beast('Ox', 'Ox', '{0}')]);
    const eater = field(g, 'Kheru Mind-Eater');
    while (hand(g, 'bob')) deck(g, 'bob').push(g.zones.hand.bob!.pop()!);
    const ox = give(g, 'bob', 'Ox', 'hand');
    const s = until(attacking(g, [eater]), 'alice', 'main2', first);
    expect([zone(s, ox), JSON.stringify(s.objects[ox]).includes('ace'), casts(s, ox).length > 0]).toEqual(['exile', true, true]);
  });

  it('Colfenor’s Plans: seven cards to go through', () => {
    const g = game(["Colfenor's Plans", beast('Ox', 'Ox', '{0}')]);
    mana(g);
    const [ox] = onTop(g, 'alice', 'Ox');
    const s = say(g, "Colfenor's Plans").g;
    const seen = (who: string) => viewFor(s, who).objects[ox!]?.card === s.objects[ox!]!.card;
    expect([seen('alice'), seen('bob')]).toEqual([true, false]);
    // One spell a turn: that was this one's.
    expect([zone(s, ox!), casts(s, ox!).length, casts(mine(s), ox!).length > 0]).toEqual(['exile', 0, true]);
  });

  it('Sasaya, Orochi Ascendant: seven lands in hand, and what they do then', () => {
    const g = game(['Sasaya, Orochi Ascendant // Sasaya\'s Essence']);
    const sasaya = field(g, "Sasaya, Orochi Ascendant // Sasaya's Essence");
    while (hand(g)) deck(g).push(g.zones.hand.alice!.pop()!);
    for (let i = 0; i < 6; i++) give(g, 'alice', 'Forest', 'hand');
    expect(activate(g, sasaya, /Reveal your hand/).objects[sasaya]!.face).toBe(0);
    give(g, 'alice', 'Forest', 'hand');
    const s = activate(g, sasaya, /Reveal your hand/);
    expect(s.objects[sasaya]!.face).toBe(1);
    const [a] = lands(s, 'alice', 3);
    lands(s, 'alice', 1, 'Mountain');
    const t = settle(act(s, { type: 'activate_mana', player: 'alice', object: a!, ability: 0 } as never));
    expect(t.players.alice!.pool.G).toBe(3);
  });

  it('Path of Mettle: two of the right sort', () => {
    const keen = beast('Keen', 'Knight', '{0}', { oracle_text: 'Vigilance' });
    const g = game(['Path of Mettle // Metzali, Tower of Triumph', BEAR, keen]);
    const path = field(g, 'Path of Mettle // Metzali, Tower of Triumph');
    const [a, b, c, d] = [field(g, 'Keen'), field(g, 'Keen'), field(g, 'Bear'), field(g, 'Bear', 'bob')];
    expect(attacking(g, [a, c]).objects[path]!.face).toBe(0);
    const s = until(attacking(g, [a, b]), 'alice', 'main2');
    expect(s.objects[path]!.face).toBe(1);
    mana(s);
    const t = activate(s, path, /at random/);
    expect([zones(t, a, b).filter((z) => z === 'graveyard').length, zones(t, c, d)]).toEqual([1, ['battlefield', 'battlefield']]);
  });

  it('Conduit of Storms // Conduit of Emrakul: mana in the main phase after', () => {
    const g = game(['Conduit of Storms // Conduit of Emrakul']);
    const wolf = field(g, 'Conduit of Storms // Conduit of Emrakul');
    const s = until(attacking(g, [wolf]), 'alice', 'main2');
    expect(s.players.alice!.pool.R).toBe(1);
    g.objects[wolf]!.face = 1;
    expect(until(attacking(g, [wolf]), 'alice', 'main2').players.alice!.pool.C).toBe(2);
  });

  it('Cathedral Membrane: it goes up with what it held back', () => {
    const g = game(['Cathedral Membrane', TITAN]);
    const [wall, titan, other] = [field(g, 'Cathedral Membrane', 'bob'), field(g, 'Titan'), field(g, 'Titan')];
    const s = until(blocking(g, [titan, other], [[wall, titan]]), 'alice', 'main2');
    expect([zone(s, wall), s.objects[titan]!.damage ?? 0, s.objects[other]!.damage ?? 0]).toEqual(['graveyard', 6, 0]);
    expect(zone(dies(g, wall), wall)).toBe('graveyard');
  });

  it('Korvold, Gleeful Glutton: cheaper by what you gave up', () => {
    const g = game(['Korvold, Gleeful Glutton', beast('Golem', 'Golem', '{0}', { type_line: 'Artifact Creature — Golem', oracle_text: 'Sacrifice this creature: You gain 1 life.' }), free('Hall', 'Enchantment'), BEAR]);
    const id = give(g, 'alice', 'Korvold, Gleeful Glutton', 'hand');
    Object.assign(g.players.alice!.pool, { B: 1, R: 1, G: 1, C: 3 });
    expect(casts(g, id).length).toBe(0);
    const golem = field(g, 'Golem');
    const s = activate(g, golem, /Sacrifice/);
    expect(casts(s, id).length).toBe(1);
    const h = game(['Korvold, Gleeful Glutton', free('Hall', 'Enchantment'), BEAR, free('Rite', 'Sorcery')]);
    const korvold = field(h, 'Korvold, Gleeful Glutton');
    for (const n of ['Hall', 'Bear', 'Rite', 'Forest']) yard(h, n);
    const n = hand(h);
    const t = until(attacking(h, [korvold]), 'alice', 'main2');
    expect([counters(t, korvold), hand(t) - n]).toEqual([3, 3]);
  });

  it('Voracious Dragon: two for each Goblin', () => {
    const g = game(['Voracious Dragon', beast('Grunt', 'Goblin'), BEAR]);
    mana(g);
    const [a, b, c] = [field(g, 'Grunt'), field(g, 'Grunt'), field(g, 'Bear')];
    const s = say(g, 'Voracious Dragon', {}, { as_enters: { kind: 'as_enters', sacrifice: [a, b, c] } as never, trigger_targets: { kind: 'trigger_targets', targets: [[bob]] } as never }).g;
    expect(life(s, 'bob')[0]).toBe(16);
  });

  it('Silent Gravestone: every grave, and itself', () => {
    const g = game(['Silent Gravestone', BEAR]);
    mana(g);
    const stone = field(g, 'Silent Gravestone');
    const [a, b] = [yard(g, 'Bear'), yard(g, 'Bear', 'bob')];
    const n = hand(g);
    const s = activate(g, stone, /Exile this artifact/);
    expect([zones(s, stone, a, b), hand(s) - n]).toEqual([['exile', 'exile', 'exile'], 1]);
  });

  it('Rikala, Homarid King: high tide', () => {
    const g = game(['Rikala, Homarid King']);
    const rikala = field(g, 'Rikala, Homarid King');
    const [isle] = lands(g, 'alice', 1, 'Island');
    const at = (n: number) => { const x = structuredClone(g); x.objects[rikala]!.counters = { tide: n }; return x; };
    const made = (x: GameState) => settle(act(x, { type: 'activate_mana', player: 'alice', object: isle!, ability: 0 } as never)).players.alice!.pool.U;
    expect([made(at(2)), made(at(3))]).toEqual([1, 2]);
    expect([counters(until(later(at(2)), 'alice', 'main1'), rikala, 'tide'), counters(until(later(at(3)), 'alice', 'main1'), rikala, 'tide')]).toEqual([3, 0]);
  });

  it('Ashling’s Prerogative: quick, or late', () => {
    const at = (n: number) => beast(`Ox ${n}`, 'Ox', n ? `{${n}}` : '{0}');
    const g = game(["Ashling's Prerogative", at(1), at(2)]);
    mana(g);
    const s = say(g, "Ashling's Prerogative", {}, { as_enters: { kind: 'as_enters', choice: 'even', word: 'even' } as never }).g;
    const go = (name: string) => { const t = say(s, name).g; const o = t.zones.battlefield.at(-1)!; return [t.objects[o]!.tapped, has(t, o, 'haste')]; };
    expect([go('Ox 1'), go('Ox 2')]).toEqual([[true, false], [false, true]]);
  });

  it('Ink-Treader Nephilim: whoever aims at it, everybody gets one', () => {
    const g = game(['Ink-Treader Nephilim', BEAR, free('Zap', 'Instant', 'Zap deals 1 damage to target creature.')]);
    const [ink, a, b] = [field(g, 'Ink-Treader Nephilim'), field(g, 'Bear'), field(g, 'Bear', 'bob')];
    const s = say(g, 'Zap', aim(ink)).g;
    expect([ink, a, b].map((x) => s.objects[x]!.damage ?? 0)).toEqual([1, 1, 1]);
    const t = say(g, 'Zap', aim(a)).g;
    expect([ink, a, b].map((x) => t.objects[x]!.damage ?? 0)).toEqual([0, 1, 0]);
  });

  it('Wall of Mourning: one for each opponent', () => {
    const g = game(['Wall of Mourning'], { players: 3 });
    mana(g);
    const s = say(g, 'Wall of Mourning').g;
    expect(s.zones.exile.length).toBe(2);
  });

  it('Sudden Salvation: a card for each opponent who got something back', () => {
    const g = game(['Sudden Salvation', BEAR], { players: 3 });
    mana(g);
    const three = [field(g, 'Bear'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    const s = three.reduce((x, id) => dies(x, id), g);
    mana(s);
    const n = hand(s);
    const t = say(s, 'Sudden Salvation', { targets: [three.map(obj)] }).g;
    expect([zones(t, ...three), three.map((x) => t.objects[x]!.tapped), owner(t, ...three), hand(t) - n]).toEqual([['battlefield', 'battlefield', 'battlefield'], [true, true, true], ['alice', 'bob', 'bob'], 1]);
  });

  it('The Spot, Living Portal: two things, until he’s gone', () => {
    const g = game(['The Spot, Living Portal', BEAR, free('Relic', 'Artifact')]);
    mana(g);
    const [bear, relic] = [field(g, 'Bear', 'bob'), yard(g, 'Relic', 'bob')];
    const s = say(g, 'The Spot, Living Portal', {}, { trigger_targets: { kind: 'trigger_targets', targets: [[obj(bear)], [obj(relic)]] } as never }).g;
    expect(zones(s, bear, relic)).toEqual(['exile', 'exile']);
    const spot = s.zones.battlefield.at(-1)!;
    const t = dies(s, spot);
    expect([zones(t, spot, bear, relic), deck(t).at(-1)]).toEqual([['library', 'hand', 'hand'], spot]);
  });

  it('Dreadlight Monstrosity: only with a card in exile', () => {
    const g = game(['Dreadlight Monstrosity', BEAR]);
    mana(g);
    const id = field(g, 'Dreadlight Monstrosity');
    give(g, 'bob', 'Bear', 'exile');
    expect(uses(g, id).length).toBe(0);
    give(g, 'alice', 'Bear', 'exile');
    expect(uses(g, id).length).toBe(1);
  });

  it('Batroc the Leaper: bigger, and more of them', () => {
    const g = game(['Batroc the Leaper', TITAN]);
    mana(g);
    const titan = field(g, 'Titan', 'bob');
    const s = say(g, 'Batroc the Leaper', { kicked: 2 }, { trigger_targets: { kind: 'trigger_targets', targets: [[bob, obj(titan)]] } as never }).g;
    const batroc = s.zones.battlefield.at(-1)!;
    expect([size(s, batroc), life(s, 'bob')[0], s.objects[titan]!.damage]).toEqual([[4, 4], 16, 4]);
    expect(life(say(g, 'Batroc the Leaper').g, 'bob')[0]).toBe(20);
  });

  it('Light Up the Night: one more for a creature', () => {
    const g = game(['Light Up the Night', TITAN]);
    mana(g);
    const titan = field(g, 'Titan', 'bob');
    expect(say(g, 'Light Up the Night', { x: 3, ...aim(titan) }).g.objects[titan]!.damage).toBe(4);
    expect(life(say(g, 'Light Up the Night', { x: 3, ...at_('bob') }).g, 'bob')[0]).toBe(17);
  });

  it('Jeskai Infiltrator: one of two cards', () => {
    const g = game(['Jeskai Infiltrator', BEAR]);
    const monk = field(g, 'Jeskai Infiltrator');
    const [bear] = onTop(g, 'alice', 'Bear');
    const s = until(attacking(g, [monk]), 'alice', 'main2');
    expect([zones(s, monk, bear!), size(s, monk), size(s, bear!), s.objects[monk]!.faceDown !== undefined, s.objects[bear!]!.faceDown !== undefined]).toEqual([['battlefield', 'battlefield'], [2, 2], [2, 2], true, true]);
  });

  it('Arcane Artisan: a copy of what is given up, while it is there', () => {
    const g = game(['Arcane Artisan', TITAN, free('Rite', 'Sorcery')]);
    mana(g);
    const id = field(g, 'Arcane Artisan');
    const [titan, rite] = [give(g, 'bob', 'Titan', 'hand'), give(g, 'bob', 'Rite', 'hand')];
    const s = activate(g, id, /draws a card/, at_('bob'), these(titan));
    expect([zone(s, titan), tokens(s, 'bob', 'Titan').length]).toEqual(['exile', 1]);
    expect(tokens(activate(g, id, /draws a card/, at_('bob'), these(rite)), 'bob', 'Rite').length).toBe(0);
    const gone = dies(s, id);
    expect([tokens(gone, 'bob', 'Titan').length, tokens(settle(ending(gone)), 'bob', 'Titan').length]).toEqual([1, 0]);
  });

  it('Fugitive of the Judoon: a Human and an artifact for a Doctor', () => {
    const g = game(['Fugitive of the Judoon', beast('Rose', 'Human'), free('Key', 'Artifact'), beast('Who', 'Doctor')]);
    const saga = field(g, 'Fugitive of the Judoon');
    g.objects[saga]!.counters = { lore: 2 };
    const [rose, key] = [field(g, 'Rose'), field(g, 'Key')];
    const who = onTop(g, 'alice', 'Forest', 'Forest', 'Forest', 'Who')[3];
    const s = until(later(g), 'alice', 'main1', { ...yes, ...these(rose, key), ...find(1, who!) });
    expect(zones(s, rose, key, who!)).toEqual(['exile', 'exile', 'battlefield']);
  });
});

describe('what is left of them', () => {
  it('Druid of the Emerald Grove: the lands to the hand, one of them out, or both', () => {
    const g = game(['Druid of the Emerald Grove']);
    mana(g);
    const two = onTop(g, 'alice', 'Forest', 'Mountain');
    const go = (x: GameState) => { const s = say(x, 'Druid of the Emerald Grove', {}, { ...find(2, ...two), ...first }).g; return [...zones(s, ...two), two.filter((l) => s.objects[l]!.tapped).length]; };
    expect(outcomes(g, go, 120)).toEqual(['["battlefield","battlefield",2]', '["battlefield","hand",1]', '["hand","hand",0]']);
  });

  it('Ellywick Tumblestrum: a legend among them; and for the dungeons behind you', () => {
    const g = game(['Ellywick Tumblestrum', BEAR, beast('Chief', 'Elf', '{0}', { type_line: 'Legendary Creature — Elf' })]);
    const elly = field(g, 'Ellywick Tumblestrum');
    g.objects[elly]!.counters = { loyalty: 7 };
    const [chief, bear] = onTop(g, 'alice', 'Chief', 'Bear');
    const go = (id: string) => { const s = activate(g, elly, /top six/, {}, these(id)); return [zone(s, id), life(s, 'alice')[0]]; };
    expect([go(chief!), go(bear!)]).toEqual([['hand', 23], ['hand', 20]]);
    const mine_ = field(g, 'Bear');
    g.players.alice!.completed = ['Tomb of Annihilation', 'Lost Mine of Phandelver', 'Tomb of Annihilation'];
    const s = activate(g, elly, /emblem/);
    expect([size(s, mine_), has(s, mine_, 'trample'), has(s, mine_, 'haste')]).toEqual([[6, 6], true, true]);
  });

  it('Rulebreaker commanders say what their deck may have: Grizzlegom, Hurloon Hero; Maular, the Next Evolution; Seluma, Light of Aysen; The Everforger; Tolabow, Loch Rascal; Valko Indorian', () => {
    const g = game(['Grizzlegom, Hurloon Hero', 'Maular, the Next Evolution', 'Seluma, Light of Aysen', 'The Everforger', 'Tolabow, Loch Rascal', 'Valko Indorian']);
    const allows = (name: string) => g.cards[name]!.faces[0]!.abilities.flatMap((a) => (a.kind === 'static' && a.effect.type === 'deck_rule' ? [(a.effect as unknown as { allows: object[] }).allows] : []))[0];
    const basic = { types: ['Land'], supertypes: ['Basic'] };
    expect(allows('Grizzlegom, Hurloon Hero')).toEqual([{ types: ['Land'] }]);
    expect(allows('Maular, the Next Evolution')).toEqual([{ types: ['Creature'], manaValue: { op: 'ge', n: 7 } }, basic]);
    expect(allows('Seluma, Light of Aysen')).toEqual([{ subtypes: ['Angel'] }, basic]);
    expect(allows('The Everforger')).toEqual([expect.objectContaining({}), { subtypes: ['Equipment'] }, basic]);
    expect(allows('Tolabow, Loch Rascal')).toEqual([{ types: ['Instant', 'Sorcery'], oneMoreColor: true }, basic]);
    expect(allows('Valko Indorian')).toEqual([{ subtypes: ['Phyrexian'] }, basic]);
  });

  it('what a permanent loses as it enters says nothing of how it enters (CR 614.12: Blood Moon, Humility)', () => {
    const g = game([free('Moon', 'Enchantment', 'Nonbasic lands are Mountains.'), free('Hush', 'Enchantment', 'Creatures lose all abilities.'), free('Spire', 'Land', 'This land enters tapped.\n{T}: Add {G}.'), beast('Hydra', 'Hydra', '{0}', { oracle_text: 'This creature enters with three +1/+1 counters on it.' })]);
    const go = (x: GameState) => {
      const id = give(x, 'alice', 'Spire', 'hand');
      const s = say(settle(act(x, { type: 'play_land', player: 'alice', object: id } as never)), 'Hydra').g;
      return [s.objects[id]!.tapped, counters(s, s.zones.battlefield.at(-1)!)];
    };
    expect(go(structuredClone(g))).toEqual([true, 3]);
    field(g, 'Moon');
    field(g, 'Hush');
    expect(go(g)).toEqual([false, 0]);
  });
});
void [alice, pay, objects_];
