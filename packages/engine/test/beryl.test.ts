import { describe, expect, it } from 'vitest';
import { defaultCastChoice, legalActions, type Action, type GameState } from '../src/index.js';
import { settle } from './cedh.js';
import { act, give, start, toStep } from './helpers.js';
import { free as gratis, tap, tokens, zone, type Kinds } from './printed.js';
import { aim, attack, card, counters, dies, energy, firsts, game, has, obj, option, refused, say as say_ } from './saying.js';
import { attacking, beast, blocking, bob, casts, declare, ending, free, later, mine, no, now, plus, SHARE, these, useIts, uses, yard } from './turns.js';
import { calm, field, hand, life, mana, player, size, until, wear } from './scenes.js';

/** Dungeons, challenge decks and playtest cards: grammar/beryl.ts. */
const alice = player('alice');
const BEAR = beast('Bear', 'Bear');
const TITAN = beast('Titan', 'Giant', '{0}', { power: '7', toughness: '7' });
const ZIP = free('Zip', 'Instant', 'You gain 1 life.');
const say = (g: GameState, name: string, more: object = {}, replies: Kinds = {}, who = 'alice') => {
  mana(g, who);
  return say_(g, name, { autoTap: true, ...more }, { ...calm, ...firsts, ...replies }, 'hand', who);
};
const rich = (g: GameState, who = 'alice') => (mana(g, who), g);
const poison = (g: GameState, who = 'alice') => g.players[who]!.poison ?? 0;
const called = (g: GameState, name: string, who = 'alice') => tokens(g, who, name);
const makes = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a) => a.type === 'activate_mana' && a.object === id);
const yes: Kinds = {
  may: { kind: 'may', yes: true },
  cast_free: ((p: { player: string; object: string }, g: GameState) => ({ kind: 'cast_free', cast: true, ...defaultCastChoice(g, p.player, p.object) })) as never,
};
const SCRY: Kinds = { scry: ((p: { objects: string[] }) => ({ kind: 'scry', top: p.objects, bottom: [] })) as never };

describe('dungeons (CR 309)', () => {
  const VENTURE = free('Explore', 'Sorcery', 'Venture into the dungeon.');
  const into = (...words: string[]) => option((p) => words.find((w) => p.options.includes(w)) ?? p.options[0]!);
  const go = (g: GameState, n: number, replies: Kinds) => {
    let s = g;
    for (let i = 0; i < n; i++) s = say(s, 'Explore', {}, { ...SCRY, ...replies }).g;
    return s;
  };
  it('Tomb of Annihilation: a card, a creature, an artifact and a land', () => {
    const g = game([VENTURE, BEAR, 'Tomb of Annihilation', free('Rock', 'Artifact')]);
    const [bear, rock, land] = [field(g, 'Bear'), field(g, 'Rock'), field(g, 'Forest')];
    const replies = into('Tomb of Annihilation', 'Oubliette');
    const s = go(g, 1, replies);
    expect(life(s, 'alice', 'bob')).toEqual(life(g, 'alice', 'bob').map((n) => n - 1));
    const before = hand(s);
    const t = go(s, 1, replies);
    expect([bear, rock, land].map((x) => zone(t, x))).toEqual(['graveyard', 'graveyard', 'graveyard']);
    expect(hand(t)).toBe(before - 1);
    expect(called(go(t, 1, replies), 'The Atropal')).toHaveLength(1);
  });
  it('Dungeon of the Mad Mage: cards played as the room’s ability resolves, paying for them', () => {
    const g = game([VENTURE, BEAR, TITAN, 'Dungeon of the Mad Mage', card('Ox', 'Creature — Ox', '{2}', '', { power: '1', toughness: '4' })]);
    const replies = { ...yes, ...into('Dungeon of the Mad Mage', 'Runestone Caverns') };
    const s = go(g, 4, replies);
    const [ox, land] = [give(s, 'alice', 'Ox', 'library'), give(s, 'alice', 'Forest', 'library')];
    s.zones.library.alice = [ox, land, ...s.zones.library.alice!.filter((x) => x !== ox && x !== land)];
    const t = go(s, 1, { ...replies, ...these(ox, land) });
    expect([zone(t, ox), zone(t, land)]).toEqual(['battlefield', 'battlefield']);
    const u = go(t, 1, replies);
    const three = ['Titan', 'Bear', 'Bear'].map((n) => give(u, 'alice', n, 'library'));
    u.zones.library.alice = [...three, ...u.zones.library.alice!.filter((x) => !three.includes(x))];
    const v = go(u, 1, { ...replies, ...these(three[0]!) });
    expect(three.map((x) => zone(v, x))).toEqual(['battlefield', 'hand', 'hand']);
  });
});

describe('challenge decks', () => {
  const REVELER = beast('Reveler', 'Satyr Reveler');
  const combat = (g: GameState, replies: Kinds = {}) => settle(until(g, 'alice', 'beginning_of_combat', replies), { ...calm, ...replies }, (x) => x.step === 'beginning_of_combat' && !x.stack.length && !x.pending);
  it('Impulsive Destruction: 3 damage to each player who gave nothing up', () => {
    const g = game([gratis('Impulsive Destruction'), free('Rock', 'Artifact')]);
    const rock = field(g, 'Rock', 'bob');
    const s = say(g, 'Impulsive Destruction', {}, yes).g;
    expect([zone(s, rock), ...life(s, 'alice', 'bob')]).toEqual(['graveyard', life(g, 'alice')[0]! - 3, life(g, 'bob')[0]]);
  });
  it('Intervention of Keranos and Rip to Pieces: as combat begins', () => {
    const g = game([gratis('Intervention of Keranos'), gratis('Rip to Pieces'), BEAR, TITAN, REVELER]);
    const [bear, titan] = [field(g, 'Bear'), field(g, 'Titan', 'bob')];
    const s = say(g, 'Intervention of Keranos').g;
    expect([zone(s, bear), zone(combat(s), bear), zone(combat(s), titan)]).toEqual(['battlefield', 'graveyard', 'battlefield']);
    field(g, 'Reveler'); field(g, 'Reveler', 'bob');
    const t = combat(say(g, 'Rip to Pieces').g);
    expect([...life(t, 'alice', 'bob'), zone(t, bear), t.objects[titan]!.damage]).toEqual([...life(g, 'alice', 'bob').map((n) => n - 2), 'graveyard', 2]);
  });
  it('Impulsive Charge and Dance of Panic: Revelers hurry, and must attack', () => {
    const g = game([gratis('Impulsive Charge'), 'Dance of Panic', REVELER]);
    const fresh = give(g, 'alice', 'Reveler', 'battlefield', { sick: true });
    const s = combat(say(g, 'Impulsive Charge').g);
    expect(has(s, fresh, 'haste')).toBe(true);
    const asked = settle(s, calm, (x) => x.pending?.kind === 'declare_attackers');
    refused(() => act(asked, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [] } } as Action));
    field(g, 'Dance of Panic');
    for (let i = 0; i < 3; i++) field(g, 'Reveler', 'bob');
    expect(has(g, fresh, 'haste')).toBe(false);
    field(g, 'Reveler', 'bob');
    expect(has(g, fresh, 'haste')).toBe(true);
  });
  it('Noxious Hydra Breath: one or the other', () => {
    const HEAD = beast('Hydra Head', 'Head');
    const g = game([gratis('Noxious Hydra Breath'), BEAR, HEAD]);
    const [bear, head, other] = [field(g, 'Bear'), field(g, 'Hydra Head'), field(g, 'Bear', 'bob')];
    for (const x of [bear, head]) g.objects[x]!.tapped = true;
    expect(life(say(g, 'Noxious Hydra Breath', { modes: [0] }).g, 'alice', 'bob')).toEqual(life(g, 'alice', 'bob').map((n) => n - 5));
    const s = say(g, 'Noxious Hydra Breath', { modes: [1] }).g;
    expect([bear, head, other].map((x) => zone(s, x))).toEqual(['graveyard', 'battlefield', 'battlefield']);
  });
});

describe('copies of named cards', () => {
  it('Jund ’Em Out: one of six, cast for nothing', () => {
    const g = game(["Jund 'Em Out", BEAR]);
    field(g, 'Bear', 'bob');
    const s = say(g, "Jund 'Em Out", {}, yes).g;
    expect(s.history!.filter((h) => h.e.type === 'cast')).toHaveLength(2);
  });
  it('Dwarven Confluencer: a Mana Confluence for whoever lost the land', () => {
    const g = game(['Dwarven Confluencer']);
    const land = field(g, 'Forest', 'bob');
    const s = useIts(rich(g), field(g, 'Dwarven Confluencer'), aim(land), calm);
    const [made] = called(s, 'Mana Confluence', 'bob');
    expect([zone(s, land), now(s, made!).types]).toEqual(['graveyard', ['Land']]);
    const t = tap(until(s, 'bob', 'main1', calm), 'bob', made!, { choice: 'G' });
    expect(life(t, 'bob')[0]).toBe(life(s, 'bob')[0]! - 1);
  });
  it('The Heron Moon: a counter for each time cards are exiled, and Emrakul at thirteen', () => {
    const TWO = free('Sweep', 'Sorcery', 'Exile the top two cards of target player’s library.'.replace('’', "'"));
    const g = game(['The Heron Moon', TWO]);
    const moon = field(g, 'The Heron Moon');
    const s = say(g, 'Sweep', { targets: [[bob]] }).g;
    expect(counters(s, moon, 'release')).toBe(1);
    expect(counters(say(s, 'Sweep', { targets: [[alice]] }).g, moon, 'release')).toBe(1);
    plus(s, moon, 12, 'release');
    const t = say(s, 'Sweep', { targets: [[bob]] }, { cast_free: { kind: 'cast_free', cast: false } as never }).g;
    expect([zone(t, moon), called(t, 'Emrakul, the Promised End').length]).toEqual(['graveyard', 1]);
  });
});

describe('mana and lands', () => {
  it('Mox Poison: two poison counters with each mana', () => {
    const g = game(['Mox Poison']);
    const mox = field(g, 'Mox Poison');
    const s = tap(g, 'alice', mox, { choice: 'U' });
    expect([poison(s), s.players.alice!.pool.U, s.stack.length]).toEqual([2, 1, 0]);
  });
  it('Under-Construction Skyscraper: a scry with the mana at level 8', () => {
    const g = game(['Under-Construction Skyscraper']);
    const land = field(g, 'Under-Construction Skyscraper');
    expect(makes(g, land)).toHaveLength(1);
    plus(g, land, 8, 'level');
    const s = act(g, makes(g, land).at(-1)!);
    expect(s.pending?.kind).toBe('scry');
    expect([settle(s, SCRY).stack.length, s.players.alice!.pool.C]).toEqual([0, 1]);
  });
  it('Second City: for the second spell in a turn, and a pizza for it', () => {
    const g = game(['Second City', card('Zap', 'Instant', '{R}', 'You gain 1 life.')]);
    const land = field(g, 'Second City');
    const [one, two] = [give(g, 'alice', 'Zap', 'hand'), give(g, 'alice', 'Zap', 'hand')];
    const cast = (s: GameState, id: string) => act(s, { type: 'cast', player: 'alice', object: id, autoTap: true } as Action);
    const ready = (s: GameState) => tap(s, 'alice', land, { ability: 1, choice: 'R' });
    refused(() => cast(ready(g), one));
    g.players.alice!.pool.R = 1;
    const s = settle(cast(g, one));
    const t = settle(cast(ready(s), two));
    const [pizza] = called(t, 'Deep Dish Pizza');
    const before = hand(t);
    const u = useIts(rich(t), pizza!);
    expect([life(u, 'alice')[0]! - life(t, 'alice')[0]!, hand(u) - before, now(t, pizza!).subtypes]).toEqual([3, 1, ['Food']]);
  });
  it('Fetching Garden: tapped only if it was played from your hand', () => {
    const g = game(['Fetching Garden', free('Plant', 'Sorcery', 'Put a land card from your hand onto the battlefield.')]);
    const [one, two] = [give(g, 'alice', 'Fetching Garden', 'hand'), give(g, 'alice', 'Fetching Garden', 'hand')];
    const s = act(g, { type: 'play_land', player: 'alice', object: one } as Action);
    const t = say(s, 'Plant', {}, these(two)).g;
    expect([one, two].map((x) => [zone(t, x), t.objects[x]!.tapped])).toEqual([['battlefield', true], ['battlefield', false]]);
  });
  it('Maestros’ Totally Safe Hideout: a creature for a second one', () => {
    const g = game(["Maestros' Totally Safe Hideout", BEAR, TITAN]);
    const bear = field(g, 'Bear');
    const play = (answer: Kinds) => settle(act(g, { type: 'play_land', player: 'alice', object: give(g, 'alice', "Maestros' Totally Safe Hideout", 'hand') } as Action), answer);
    let n = 0;
    const s = play({ may: () => ({ kind: 'may', yes: n++ === 0 }) as never, ...these(bear) });
    expect([zone(s, bear), called(s, "Maestros' Totally Safe Hideout").length]).toEqual(['graveyard', 1]);
    const t = play(no);
    expect([zone(t, bear), called(t, "Maestros' Totally Safe Hideout").length]).toEqual(['battlefield', 0]);
  });
  it('Spaghetti Junction: eight counters make an Eldrazi', () => {
    const g = game(['Spaghetti Junction', BEAR]);
    const land = field(g, 'Spaghetti Junction');
    const car = called(useIts(rich(g), land), 'Vehicle Token');
    expect(car).toHaveLength(1);
    plus(g, land, 7, 'traffic');
    const s = useIts(rich(g), land);
    const [vehicle] = called(s, 'Vehicle Token');
    const bear = field(s, 'Bear');
    const t = useIts(s, vehicle!, { costs: { crew: [bear] } });
    t.objects[vehicle!]!.sick = false;
    const u = attacking(t, [vehicle!], calm);
    const [big] = called(u, 'Atlantakul');
    expect([zone(u, land), size(u, big!), now(u, big!).supertypes]).toEqual(['graveyard', [20, 20], ['Legendary']]);
  });
  it('Chea: mana and life for each familiar, by type or by name', () => {
    const CAT = beast('Mog', 'Cat');
    const g = game(['Chea, Friend to Maybe Too Many', CAT, BEAR, beast('Old Familiar', 'Shade')]);
    const chea = field(g, 'Chea, Friend to Maybe Too Many');
    for (const n of ['Mog', 'Bear', 'Old Familiar']) field(g, n);
    const s = tap(g, 'alice', chea);
    expect([s.players.alice!.pool.G, s.stack.length, ...life(s, 'alice', 'bob')]).toEqual([2, 0, life(g, 'alice')[0], life(g, 'bob')[0]! - 2]);
    const theirs = until(g, 'bob', 'main1', calm);
    const give_ = (n: string) => give(theirs, 'alice', n, 'hand');
    const asks = act(theirs, { type: 'pass', player: 'bob' } as Action);
    expect(['Mog', 'Old Familiar', 'Bear'].map((n) => { const id = give_(n); return asks.priority === 'alice' && casts(rich(act(theirs, { type: 'pass', player: 'bob' } as Action)), id).length > 0; })).toEqual([true, true, false]);
  });
});

describe('tokens and counters', () => {
  it('Halving Season: half as many of each kind, rounded down', () => {
    const PAIR = free('Litter', 'Sorcery', 'Create three 1/1 green Saproling creature tokens. Create a 2/2 black Zombie creature token.');
    const g = game(['Halving Season', PAIR, BEAR, free('Grow', 'Instant', 'Put three +1/+1 counters on target creature.')]);
    field(g, 'Halving Season', 'bob');
    const s = say(g, 'Litter').g;
    expect([called(s, 'Saproling Token').length, called(s, 'Zombie Token').length]).toEqual([1, 0]);
    const bear = field(g, 'Bear');
    expect(counters(say(g, 'Grow', aim(bear)).g, bear)).toBe(1);
  });
  it('Robot Chicken: an Egg for each spell, and what an Egg takes along', () => {
    const g = game(['Robot Chicken', ZIP, BEAR]);
    field(g, 'Robot Chicken');
    const bear = field(g, 'Bear', 'bob');
    const s = say(g, 'Zip').g;
    const [egg] = called(s, 'Egg Token');
    expect(now(s, egg!).types).toEqual(['Artifact', 'Creature']);
    const t = dies(s, egg!, { trigger_targets: { kind: 'trigger_targets', targets: [[obj(bear)]] } as never });
    expect(zone(t, bear)).toBe('graveyard');
  });
  it('Questing Cosplayer: all that Questing Beast does', () => {
    const g = game(['Questing Cosplayer', BEAR, TITAN]);
    const [bear, small, titan] = [field(g, 'Bear'), field(g, 'Bear', 'bob'), field(g, 'Titan', 'bob')];
    const s = say(g, 'Questing Cosplayer', {}, { trigger_targets: { kind: 'trigger_targets', targets: [[obj(bear)]] } as never }).g;
    const [role] = called(s, 'Questing');
    expect([s.objects[role!]!.attachedTo?.id, ...['vigilance', 'deathtouch', 'haste'].map((k) => has(s, bear, k))]).toEqual([bear, true, true, true]);
    refused(() => blocking(s, [bear], [[small, bear]], calm));
    expect(blocking(s, [bear], [[titan, bear]], calm).combat!.blockers).toHaveProperty(titan);
  });
  it('Shichifukujin Dragon: seven counters, and three for two at end of turn', () => {
    const g = game(['Shichifukujin Dragon']);
    const s = say(g, 'Shichifukujin Dragon').g;
    const dragon = s.zones.battlefield.find((x) => s.objects[x]!.card === 'Shichifukujin Dragon')!;
    expect(size(s, dragon)).toEqual([7, 7]);
    const t = useIts(rich(s), dragon);
    expect([counters(t, dragon), counters(later(t, calm), dragon)]).toEqual([5, 8]);
    expect(uses(rich(ending(s, calm)), dragon)).toHaveLength(0);
  });
  it('You Compleat Me: ten life at most, and an emblem', () => {
    const g = game(['You Compleat Me', free('Feast', 'Instant', 'You gain 5 life.')]);
    const s = say(g, 'You Compleat Me').g;
    expect(life(s, 'alice')[0]).toBe(10);
    expect(life(say(s, 'Feast').g, 'alice')[0]).toBe(10);
    s.players.alice!.life = 7;
    expect(life(say(s, 'Feast').g, 'alice')[0]).toBe(10);
    const emblem = Object.values(s.objects).find((o) => o.emblem)!.id;
    const t = tap(s, 'alice', emblem, { choice: 'B' });
    expect([life(t, 'alice')[0], t.players.alice!.pool.B - s.players.alice!.pool.B]).toEqual([5, 1]);
    s.players.alice!.life = 9;
    const before = hand(s);
    const u = until(later(s, calm), 'alice', 'draw', calm);
    expect([life(u, 'alice')[0], hand(u) >= before]).toEqual([8, true]);
  });
  it('Muraganda Eldrazi: no abilities to speak of, and a counter that takes them', () => {
    const FLYER = free('Kite', 'Creature — Bird', 'Flying\nWhen this creature dies, you gain 3 life.', { power: '1', toughness: '1' });
    const WINGS = free('Wings', 'Instant', 'Target creature gains flying until end of turn.');
    const g = game(['Muraganda Eldrazi', 'Muraganda Petroglyphs', FLYER, WINGS]);
    field(g, 'Muraganda Petroglyphs');
    const kite = field(g, 'Kite');
    const s = say(g, 'Muraganda Eldrazi', {}, { trigger_targets: { kind: 'trigger_targets', targets: [[obj(kite)]] } as never }).g;
    const eldrazi = s.zones.battlefield.find((x) => s.objects[x]!.card === 'Muraganda Eldrazi')!;
    expect([size(s, eldrazi), size(s, kite), has(s, kite, 'flying')]).toEqual([[8, 7], [3, 3], false]);
    expect(has(say(s, 'Wings', aim(kite)).g, kite, 'flying')).toBe(false);
    expect(life(dies(s, kite), 'alice')).toEqual(life(s, 'alice'));
  });
  it('Flavor Disaster: turned up for its negamorph cost, smaller by a counter', () => {
    const g = game(['Flavor Disaster', BEAR]);
    const bear = field(g, 'Bear');
    const id = give(g, 'alice', 'Flavor Disaster', 'hand');
    const s = settle(act(rich(g), casts(rich(g), id).find((a) => JSON.stringify(a).includes('morph'))!));
    expect(size(s, id)).toEqual([2, 2]);
    const up = legalActions(rich(s), 'alice').find((a) => a.type === 'turn_face_up' && a.object === id)!;
    const t = settle(act(s, up), { trigger_targets: { kind: 'trigger_targets', targets: [[obj(bear)]] } as never });
    expect([size(t, id), size(t, bear), counters(t, id, '-1/-1')]).toEqual([[3, 2], [5, 5], 1]);
  });
});

describe('combat', () => {
  const calm_: Kinds = { ...calm };
  const on = (g: GameState, name: string, who = 'alice') => g.zones.battlefield.find((x) => g.objects[x]!.card === name && g.objects[x]!.controller === who)!;
  const blocksOf = (g: GameState, id: string) => Object.entries(g.combat!.attackers).filter(([, a]) => a.blockers.some((b) => b.id === id)).map(([x]) => x).sort();
  it('Noble Ox: every unblocked creature attacking you, and no other', () => {
    const g = game(['Noble Ox', BEAR, TITAN, beast('Wall', 'Wall', '{0}', { power: '0', toughness: '9' })], { players: 3 });
    const s0 = until(g, 'bob', 'main1', calm);
    const [a, b, c, d] = [field(s0, 'Bear', 'bob'), field(s0, 'Titan', 'bob'), field(s0, 'Bear', 'bob'), field(s0, 'Titan', 'bob')];
    const wall = field(s0, 'Wall');
    const at = settle(s0, calm_, (x) => x.pending?.kind === 'declare_attackers');
    const s = act(at, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [a, b, d].map((x) => ({ attacker: x, target: alice })).concat([{ attacker: c, target: player('carol') }]) } } as Action);
    const t = settle(s, { ...calm, declare_blockers: (p) => ({ kind: 'declare_blockers', blocks: p.player === 'alice' ? [{ blocker: wall, attacker: d }] : [] }) as never }, (x) => x.step === 'declare_blockers' && !x.pending && x.priority === 'alice');
    const u = say(t, 'Noble Ox').g;
    expect([blocksOf(u, on(u, 'Noble Ox')), blocksOf(u, wall)]).toEqual([[a, b].sort(), [d]]);
  });
  it('New Master of Arms: what blocks tapped deals no combat damage', () => {
    const g = game(['New Master of Arms', BEAR, TITAN]);
    const [master, bear, titan] = [field(g, 'New Master of Arms'), field(g, 'Bear'), field(g, 'Titan', 'bob')];
    const s = blocking(g, [bear], [[titan, bear]], calm);
    expect(zone(until(s, 'alice', 'main2', calm), bear)).toBe('graveyard');
    s.objects[titan]!.tapped = true;
    expect(zone(until(s, 'alice', 'main2', calm), bear)).toBe('battlefield');
    expect(uses(rich(blocking(g, [master], [[titan, master]], calm)), master)).toHaveLength(1);
  });
  it('Narod: damage by mana value', () => {
    const CHEAP = beast('Cub', 'Bear', '{0}', { power: '5', toughness: '5' });
    const DEAR = beast('Elder', 'Bear', '{3}{G}', { power: '1', toughness: '5' });
    const g = game(['Narod, the Beige Flower', CHEAP, DEAR]);
    field(g, 'Narod, the Beige Flower', 'bob');
    const [cub, elder] = [field(g, 'Cub'), field(g, 'Elder')];
    expect(life(attack(g, [[cub, bob], [elder, bob]]), 'bob')[0]).toBe(life(g, 'bob')[0]! - 4);
    expect(size(g, cub)).toEqual([5, 5]);
  });
  it('Toddler’s Rage: what is past lethal goes to the attacking player', () => {
    const g = game(["Toddler's Rage", BEAR, TITAN]);
    const [bear, titan] = [field(g, 'Bear'), field(g, 'Titan', 'bob')];
    const s = blocking(g, [bear], [[titan, bear]], calm);
    wear(s, "Toddler's Rage", titan, 'bob');
    const t = until(s, 'alice', 'main2', { ...calm, ...SHARE });
    expect([size(s, titan), zone(t, bear), life(t, 'alice')[0]]).toEqual([[9, 8], 'graveyard', life(g, 'alice')[0]! - 7]);
  });
  it('Sliver of Hope: no damage to your attacking Slivers', () => {
    const SLIVER = beast('Scrap', 'Sliver');
    const g = game(['Sliver of Hope', SLIVER, TITAN]);
    const [, scrap, titan] = [field(g, 'Sliver of Hope'), field(g, 'Scrap'), field(g, 'Titan', 'bob')];
    expect(zone(attack(g, [[scrap, bob]], [[titan, scrap]]), scrap)).toBe('battlefield');
    const s = until(g, 'bob', 'main1', calm);
    const t = blocking(s, [titan], [[scrap, titan]], calm, alice);
    expect(zone(until(t, 'bob', 'main2', calm), scrap)).toBe('graveyard');
  });
  it('Phyrexian Seedling: proliferates before it would die (CR 702.15b)', () => {
    const g = game(['Phyrexian Seedling', beast('Mite', 'Insect', '{0}', { power: '1', toughness: '4' }), beast('Ogre', 'Ogre', '{0}', { power: '2', toughness: '4' })]);
    const seed = field(g, 'Phyrexian Seedling');
    plus(g, seed, 1);
    const grow: Kinds = { proliferate: { kind: 'proliferate', objects: [seed], players: [] } as never };
    const fight = (foe: string) => attack(g, [[seed, bob]], [[field(g, foe, 'bob'), seed]], grow);
    const s = fight('Mite');
    expect([zone(s, seed), counters(s, seed)]).toEqual(['battlefield', 2]);
    expect(zone(fight('Ogre'), seed)).toBe('graveyard');
  });
  it('Chatzuk: each creature in a band, for each creature in it', () => {
    const KNIGHT = beast('Knight', 'Knight', '{0}', { oracle_text: 'Banding' } as object);
    const g = game(['Chatzuk, Mighty Guitarist', KNIGHT, BEAR]);
    const [chatzuk, a, b, c] = [field(g, 'Chatzuk, Mighty Guitarist'), field(g, 'Knight'), field(g, 'Bear'), field(g, 'Bear')];
    const at = settle(g, calm_, (x) => x.pending?.kind === 'declare_attackers');
    const s = act(at, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [chatzuk, a, b, c].map((x) => ({ attacker: x, target: bob })), bands: [[chatzuk, a, b]] } } as Action);
    const t = settle(s, calm, (x) => !x.pending && !x.stack.length);
    expect([chatzuk, a, b, c].map((x) => size(t, x)[0])).toEqual([5, 5, 5, 2]);
  });
  it('Hish: Nagas and Serpents are Snakes, hard to block and venomous', () => {
    const g = game(['Hish of the Snake Cult', beast('Eel', 'Serpent Warrior'), BEAR, TITAN]);
    const [, eel, bear] = [field(g, 'Hish of the Snake Cult'), field(g, 'Eel'), field(g, 'Bear', 'bob')];
    expect([now(g, eel).subtypes, has(g, eel, 'deathtouch')]).toEqual([['Snake'], true]);
    refused(() => blocking(g, [eel], [[bear, eel]], calm));
    expect(poison(attack(g, [[eel, bob]]), 'bob')).toBe(2);
  });
  it('Meandered Towershell: away with the creature, and back with it attacking', () => {
    const g = game(['Meandered Towershell', BEAR]);
    const bear = field(g, 'Bear');
    const aura = wear(g, 'Meandered Towershell', bear);
    expect(has(g, bear, 'landwalk')).toBe(true);
    const s = until(attacking(g, [bear], calm), 'alice', 'main2', calm);
    expect([bear, aura].map((x) => zone(s, x))).toEqual(['exile', 'exile']);
    const t = settle(toStep(mine(s, calm), 'declare_attackers'), calm, (x) => x.step === 'declare_attackers' && !x.pending && !x.stack.length);
    expect([zone(t, bear), t.objects[bear]!.tapped, Object.keys(t.combat!.attackers), t.objects[aura]!.attachedTo?.id]).toEqual(['battlefield', true, [bear], bear]);
  });
});

describe('playtest cards', () => {
  const on = (g: GameState, name: string) => g.zones.battlefield.find((x) => g.objects[x]!.card === name)!;
  it('TL;DR: keywords alone don’t count', () => {
    const PLAIN = free('Plain Drake', 'Creature — Drake', 'Flying\nWard {1}', { power: '2', toughness: '2' });
    const TALKER = free('Talker', 'Creature — Human', 'Flying\nWhen this creature enters, scry 1.', { power: '2', toughness: '2' });
    const GIFT = free('Gift of Words', 'Enchantment — Aura', 'Enchant creature\nEnchanted creature has "{T}: Draw a card."');
    const g = game(['TL;DR', PLAIN, TALKER, GIFT]);
    const [drake, talker] = [field(g, 'Plain Drake'), field(g, 'Talker')];
    expect(zone(say(g, 'TL;DR', aim(talker)).g, talker)).toBe('exile');
    expect(zone(say(g, 'TL;DR', aim(drake)).g, drake)).toBe('battlefield');
    wear(g, 'Gift of Words', drake);
    expect(zone(say(g, 'TL;DR', aim(drake)).g, drake)).toBe('exile');
  });
  it('Subgoyf: subtypes that aren’t creature types', () => {
    const g = game(['Subgoyf', BEAR, free('Blade', 'Artifact — Equipment'), free('Curse', 'Enchantment — Aura Curse')]);
    const goyf = field(g, 'Subgoyf');
    for (const n of ['Bear', 'Blade', 'Curse', 'Forest']) yard(g, n);
    yard(g, 'Forest', 'bob');
    expect(size(g, goyf)).toEqual([4, 5]);
  });
  it('Mothers Yamazaki: exactly two of them', () => {
    const g = game(['Mothers Yamazaki', beast('Ronin', 'Samurai'), ZIP]);
    const [one, ronin] = [field(g, 'Mothers Yamazaki'), field(g, 'Ronin')];
    expect(size(g, ronin)).toEqual([2, 2]);
    const two = field(g, 'Mothers Yamazaki');
    const s = say(g, 'Zip').g;
    expect([zone(s, one), zone(s, two), size(s, ronin), has(s, ronin, 'haste')]).toEqual(['battlefield', 'battlefield', [6, 6], true]);
    field(s, 'Mothers Yamazaki');
    const t = say(s, 'Zip', {}, { legend_rule: (p) => ({ kind: 'legend_rule', keep: (p as unknown as { objects: string[] }).objects[0] }) as never }).g;
    expect(t.zones.battlefield.filter((x) => t.objects[x]!.card === 'Mothers Yamazaki')).toHaveLength(1);
  });
  it('Common Black Removal: destroy, and one thing more', () => {
    const g = game(['Common Black Removal', TITAN]);
    const titan = field(g, 'Titan', 'bob');
    const cast = (mode: number) => say(g, 'Common Black Removal', { ...aim(titan), modes: [mode] }, {}).g;
    const s = cast(0);
    expect([zone(s, titan), called(s, 'Food').length]).toEqual(['graveyard', 1]);
    expect(cast(3).zones.library.bob!.length).toBe(g.zones.library.bob!.length - 7);
  });
  it('Terry Pin: sorcery timing ignored, loyalty’s own timing kept', () => {
    const g = game(['Terry Pin, Turboturtle', BEAR, free('Blade', 'Artifact — Equipment', 'Equipped creature gets +1/+1.\nEquip {1}')]);
    const blade = field(g, 'Blade');
    field(g, 'Bear');
    const s = rich(ending(g, calm));
    expect(uses(s, blade)).toHaveLength(0);
    field(s, 'Terry Pin, Turboturtle');
    expect(uses(s, blade).length).toBeGreaterThan(0);
  });
  it('Aswan Jaguar: a creature type from that opponent’s deck', () => {
    const g = game(['Aswan Jaguar', BEAR, TITAN]);
    for (const z of ['library', 'hand'] as const) g.zones[z].bob = g.zones[z].bob!.filter((x) => !now(g, x).types.includes('Creature'));
    give(g, 'bob', 'Titan', 'library');
    const s = say(g, 'Aswan Jaguar').g;
    const jaguar = on(s, 'Aswan Jaguar');
    expect(s.objects[jaguar]!.chosen?.creatureType).toBe('Giant');
    const [bear, titan] = [field(s, 'Bear', 'bob'), field(s, 'Titan', 'bob')];
    s.objects[jaguar]!.sick = false;
    refused(() => useIts(rich(s), jaguar, aim(bear)));
    expect(zone(useIts(rich(s), jaguar, aim(titan)), titan)).toBe('graveyard');
  });
  it('Flanking Licid: an Aura that gives flanking, until {R} is paid', () => {
    const g = game(['Flanking Licid', BEAR]);
    const [licid, bear] = [field(g, 'Flanking Licid'), field(g, 'Bear')];
    const s = useIts(rich(g), licid, aim(bear));
    expect([now(s, licid).types, has(s, bear, 'flanking'), s.objects[licid]!.attachedTo?.id]).toEqual([['Enchantment'], true, bear]);
  });
  it('Night of the Flying Merfolk: told in the end step', () => {
    const g = game(['Night of the Flying Merfolk']);
    const s = say(g, 'Night of the Flying Merfolk').g;
    const saga = on(s, 'Night of the Flying Merfolk');
    expect(counters(s, saga, 'lore')).toBe(0);
    const t = later(s, calm);
    const fish = called(t, 'Merfolk Token');
    expect([counters(t, saga, 'lore'), fish.length]).toEqual([1, 2]);
    const u = mine(t, calm);
    expect(counters(u, saga, 'lore')).toBe(1);
    const v = mine(attack(u, fish.map((x) => [x, bob] as [string, object])), calm);
    expect([counters(v, saga, 'lore'), ...fish.map((x) => counters(v, x, 'flying'))]).toEqual([2, 1, 1]);
    const w = attack(v, fish.map((x) => [x, bob] as [string, object]));
    const x = later(w, calm);
    expect([zone(x, saga), w.zones.library.alice!.length - x.zones.library.alice!.length]).toEqual(['graveyard', 2]);
  });
  it('Avacyn’s Collar: shackled to what you don’t control', () => {
    const g = game(["Avacyn's Collar, the Symbol of Her Church", BEAR]);
    const [collar, mine_, theirs] = [field(g, "Avacyn's Collar, the Symbol of Her Church"), field(g, 'Bear'), field(g, 'Bear', 'bob')];
    refused(() => useIts(rich(g), collar, aim(mine_)));
    expect(useIts(rich(g), collar, aim(theirs)).objects[collar]!.attachedTo?.id).toBe(theirs);
  });
  it('Boltfire: again from exile, then on the bottom of the library', () => {
    const g = game(['Boltfire']);
    const id = give(g, 'alice', 'Boltfire', 'exile');
    const way = casts(rich(g), id)[0]!;
    const s = settle(act(g, { ...way, targets: [[bob]] } as Action));
    expect([life(s, 'bob')[0], s.zones.library.alice!.at(-1)]).toEqual([life(g, 'bob')[0]! - 2, id]);
  });
  it('Friarball: a copy for each other mana value, lands among them', () => {
    const g = game(['Friarball', ZIP, card('Two', 'Instant', '{2}', 'You gain 1 life.'), card('Deux', 'Instant', '{1}{U}', 'You gain 1 life.')]);
    const s = act(g, { type: 'play_land', player: 'alice', object: give(g, 'alice', 'Forest', 'hand') } as Action);
    const t = say(say(say(s, 'Zip').g, 'Two').g, 'Deux').g;
    expect(called(say(t, 'Friarball').g, 'Monk Token')).toHaveLength(3);
  });
  it('Arcanum Things: another Equipment in its place', () => {
    const g = game(['Arcanum Things', BEAR, free('Blade', 'Artifact — Equipment', 'Equipped creature gets +1/+1.\nEquip {1}')]);
    const [bear, blade] = [field(g, 'Bear'), give(g, 'alice', 'Blade', 'hand')];
    const things = wear(g, 'Arcanum Things', bear);
    const swap = uses(rich(g), things).find((a) => a.type === 'activate' && a.ability === 0)!;
    const s = settle(act(g, swap), { ...calm, ...these(blade) });
    expect([zone(s, things), zone(s, blade), s.objects[blade]!.attachedTo?.id, size(s, bear)]).toEqual(['hand', 'battlefield', bear, [3, 3]]);
  });
  it('Wowzer: only with every last thing', () => {
    const g = game(['Wowzer, the Aspirational', free('Hoard', 'Sorcery', 'Create a Blood token. Create a Clue token. Create a Food token. Create a Map token. Create a Powerstone token. Create a Treasure token.')]);
    const wowzer = field(g, 'Wowzer, the Aspirational');
    const s = say(g, 'Hoard').g;
    energy(s, 1);
    s.monarch = 'alice';
    (s.players.alice!.designations ??= {})["the city's blessing"] = true;
    expect(attack(s, [[wowzer, bob]]).winner).toBeNull();
    s.initiative = 'alice';
    expect(settle(declare(s, [wowzer], calm), calm, (x) => x.over === true).winner).toBe('alice');
  });
  it('Kozilek, Compleated: {C/P} is {C} or 2 life, poison, and hands cut to two', () => {
    const g = game(['Kozilek, Compleated', BEAR]);
    const id = give(g, 'alice', 'Kozilek, Compleated', 'hand');
    Object.assign(g.players.alice!.pool, { W: 0, U: 0, B: 0, R: 0, G: 9, C: 0 });
    const way = casts(g, id)[0]!;
    const s = settle(act(g, way), { ...calm, ...firsts });
    expect([life(s, 'alice')[0], poison(s, 'bob'), hand(s, 'bob')]).toEqual([life(g, 'alice')[0]! - 4, 2, 2]);
    const t = mine(s, calm);
    for (let i = 0; i < 3; i++) field(t, 'Bear', 'bob');
    const n = t.zones.battlefield.filter((x) => t.objects[x]!.controller === 'bob').length;
    const u = attacking(t, [id], { ...calm, ...firsts });
    expect(u.zones.battlefield.filter((x) => u.objects[x]!.controller === 'bob')).toHaveLength(n - 2);
  });
});
