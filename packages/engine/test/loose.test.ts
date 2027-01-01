import { describe, expect, it } from 'vitest';
import { legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle } from './cedh.js';
import { no, onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at, attack, card, chapter, counters, dies, enters, game, has, obj, objects, owner, refused, say, zones, type P } from './saying.js';
import { calm, field, hand, life, mana, pay, pick, player, size, to, until, walker, wear } from './scenes.js';

/** The list by how much cards are played, after stray.test.ts (grammar/loose.ts). */
const free = (name: string, type: string, text: string, more: object = {}) => card(name, type, '{0}', text, more);
const creature = (name: string, sub: string, p = 2, t = p, text = '') => card(name, `Creature — ${sub}`, '{0}', text, { power: String(p), toughness: String(t) });
const picks = (f: (p: P, g: GameState) => string[]) => objects((p, g) => (p.candidates.length ? f(p, g) : []));
const first = picks((p) => p.candidates.slice(0, Math.max(1, p.min)));
const combat = (g: GameState, replies: Kinds = {}) => settle(g, { ...calm, ...replies }, (x) => x.pending?.kind === 'declare_attackers' || x.step === 'main2');
const attacks = (g: GameState, list: [string, object][]) => act(g, { type: 'choose', player: g.pending!.player, answer: { kind: 'declare_attackers', attacks: list.map(([attacker, target]) => ({ attacker, target })) } } as Action);
const casts = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a) => (a.type === 'cast' || a.type === 'play_land') && a.object === id);
const later = (g: GameState, replies: Kinds = {}) => until(g, 'bob', 'main1', replies);
const mine = (g: GameState, replies: Kinds = {}) => until(later(g, replies), 'alice', 'main1', replies);
const asked = (targets: object[][], more: object = {}): Kinds => ({ trigger_targets: { kind: 'trigger_targets', targets, ...more } as never });

describe('chosen by others', () => {
  it('the Oaths: that player chooses who, among those with more than they have', () => {
    const upkeep = (name: string, set: (g: GameState) => void, replies: Kinds = {}) => {
      const g = game([name, free('Plains Card', 'Basic Land — Plains', '')], { players: 3 });
      field(g, name);
      set(g);
      const seen: { player?: string; options?: string[] } = {};
      const r = until(g, 'bob', 'main1', {
        ...yes,
        search: (p) => ({ kind: 'search', objects: (p as unknown as P).candidates.slice(0, 1) }) as never,
        trigger_targets: (p) => {
          const c = (p as unknown as { prompts: { candidates: { player: string }[] }[] }).prompts[0]!.candidates;
          Object.assign(seen, { player: p.player, options: c.map((x) => x.player) });
          return { kind: 'trigger_targets', targets: [[c[0]!]] } as never;
        },
        ...replies,
      });
      return { g, r, seen };
    };
    const many = (who: string[], name: string) => (g: GameState) => who.forEach((p) => [1, 2].forEach(() => field(g, name, p)));
    const druids = upkeep('Oath of Druids', (g) => {
      many(['alice', 'carol'], 'Bear')(g);
      onTop(g, 'bob', 'Forest', 'Shock', 'Giant');
    });
    expect([druids.seen, tokens(druids.r, 'bob', 'Giant').length]).toEqual([{ player: 'bob', options: ['alice', 'carol'] }, 0]);
    const his = druids.r.zones.battlefield.filter((x) => druids.r.objects[x]!.controller === 'bob');
    expect([his.length, druids.r.zones.graveyard.bob!.length]).toEqual([1, 2]);
    // Nobody has more than he does: no target, and nothing happens (CR 603.3d).
    const none = upkeep('Oath of Druids', many(['bob', 'carol'], 'Bear'));
    expect([none.seen, none.r.zones.graveyard.bob!.length]).toEqual([{}, 0]);

    const lieges = upkeep('Oath of Lieges', (g) => {
      many(['alice', 'carol'], 'Forest')(g);
      onTop(g, 'bob', 'Plains Card');
    });
    expect([lieges.seen.player, lieges.r.zones.battlefield.filter((x) => lieges.r.objects[x]!.controller === 'bob').length]).toEqual(['bob', 1]);
    const mages = upkeep('Oath of Mages', (g) => void ((g.players.alice!.life = 30), (g.players.carol!.life = 25)));
    expect(life(mages.r, 'alice', 'bob', 'carol')).toEqual([29, 20, 25]);
    const scholars = upkeep('Oath of Scholars', (g) => {
      many(['alice', 'carol'], 'Bear')(g);
      ['alice', 'alice', 'alice', 'carol', 'carol', 'carol'].forEach((p) => give(g, p, 'Shock', 'hand'));
    });
    // Three for his hand, and the turn's own card.
    expect([hand(scholars.r, 'bob'), scholars.r.zones.graveyard.bob!.length > 0]).toEqual([4, true]);
    const ghouls = upkeep('Oath of Ghouls', (g) => void ['Bear', 'Ogre'].forEach((n) => give(g, 'bob', n, 'graveyard')), first);
    expect([ghouls.seen.options, ghouls.r.zones.graveyard.bob!.length]).toEqual([['alice', 'carol'], 1]);
  });

  it('Deliver Unto Evil, Sculpted Sunburst, Rags // Riches, Highcliff Felidar', () => {
    let g = game(['Deliver Unto Evil', free('Bolas', 'Legendary Planeswalker — Bolas', '+1: Draw a card.', { loyalty: '4' })]);
    mana(g);
    const four = ['Bear', 'Ogre', 'Cat', 'Shock'].map((n) => give(g, 'alice', n, 'graveyard'));
    const all = { targets: [four.map(obj)] };
    const two = say(g, 'Deliver Unto Evil', all, picks((p) => (expect(p.player).toBe('bob'), [four[0]!, four[1]!])));
    expect([zones(two.g, ...four), zone(two.g, two.id)]).toEqual([['graveyard', 'graveyard', 'hand', 'hand'], 'exile']);
    g.objects[field(g, 'Bolas')]!.counters.loyalty = 4;
    expect(zones(say(g, 'Deliver Unto Evil', all).g, ...four)).toEqual(['hand', 'hand', 'hand', 'hand']);

    g = game(['Sculpted Sunburst'], { players: 3 });
    mana(g);
    const [ogre, cat] = [field(g, 'Ogre'), field(g, 'Cat')];
    const [bear, giant, hers] = [field(g, 'Bear', 'bob'), field(g, 'Giant', 'bob'), field(g, 'Giant', 'carol')];
    const s = say(g, 'Sculpted Sunburst', {}, picks((p) => (p.player === 'alice' ? [ogre] : p.candidates.slice(0, 1)))).g;
    expect(zones(s, ogre, cat, bear, giant, hers)).toEqual(['battlefield', 'exile', 'battlefield', 'exile', 'exile']);

    g = game(['Rags // Riches'], { players: 3 });
    mana(g);
    const [b, o, c] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob'), field(g, 'Cat', 'carol')];
    const riches = give(g, 'alice', 'Rags // Riches', 'graveyard');
    const r = settle(act(g, { type: 'cast', player: 'alice', object: riches, face: 1, autoTap: true } as Action), { ...calm, ...picks((p) => [p.candidates.at(-1)!]) }, (x) => !x.stack.length && !x.pending);
    expect(owner(r, b, o, c)).toEqual(['bob', 'alice', 'alice']);
    expect(owner(mine(r), o)).toEqual(['alice']);

    g = game(['Highcliff Felidar'], { players: 3 });
    mana(g);
    const l = [field(g, 'Bear', 'bob'), field(g, 'Giant', 'bob'), field(g, 'Bear', 'carol'), field(g, 'Bear', 'carol'), field(g, 'Giant')];
    const f = say(g, 'Highcliff Felidar', {}, first).g;
    expect(zones(f, ...l)).toEqual(['battlefield', 'graveyard', 'graveyard', 'battlefield', 'battlefield']);
  });

  it('Decoy Gambit, Devastating Mastery, Umbilicus, Hokori', () => {
    let g = game(['Decoy Gambit'], { players: 3 });
    mana(g);
    const [bear, ogre] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'carol')];
    const n = hand(g);
    const d = say(g, 'Decoy Gambit', { targets: [[obj(bear), obj(ogre)]] }, { pay: (p) => ({ kind: 'pay', pay: p.player === 'bob' }) as never });
    expect([zones(d.g, bear, ogre), hand(d.g) - n]).toEqual([['battlefield', 'hand'], 1]);

    g = game(['Devastating Mastery']);
    mana(g);
    const l = [field(g, 'Bear', 'bob'), field(g, 'Rock', 'bob'), field(g, 'Ogre', 'bob'), field(g, 'Forest', 'bob')];
    const id = give(g, 'alice', 'Devastating Mastery', 'hand');
    const alt = legalActions(g, 'alice').find((a) => a.type === 'cast' && a.object === id && (a as { alt?: string }).alt) as Action;
    const m = settle(act(g, alt), { ...calm, ...picks((p) => (expect([p.player, p.max]).toEqual(['bob', 2]), [l[0]!, l[1]!])) }, (x) => !x.stack.length && !x.pending);
    expect(zones(m, ...l)).toEqual(['hand', 'hand', 'graveyard', 'battlefield']);
    expect(zones(say(g, 'Devastating Mastery').g, ...l)).toEqual(['graveyard', 'graveyard', 'graveyard', 'battlefield']);

    g = game(['Umbilicus']);
    field(g, 'Umbilicus');
    const his = field(g, 'Bear', 'bob');
    const paid = later(g, yes);
    expect([life(paid, 'bob'), zone(paid, his)]).toEqual([[18], 'battlefield']);
    expect(zone(later(g, no), his)).toBe('hand');

    g = game(['Hokori, Dust Drinker']);
    field(g, 'Hokori, Dust Drinker');
    const lands = [1, 2, 3].map(() => field(g, 'Forest', 'bob'));
    lands.forEach((x) => (g.objects[x]!.tapped = true));
    const h = later(g, picks((p) => (expect(p.player).toBe('bob'), [lands[1]!])));
    expect(lands.map((x) => Boolean(h.objects[x]!.tapped))).toEqual([true, false, true]);
  });
});

describe('costs and permissions', () => {
  it('offering (CR 702.48): what is sacrificed comes off the cost, and it has flash', () => {
    const g = game(['Patron of the Orochi', card('Snake', 'Creature — Snake', '{3}{G}{G}', '', { power: '1', toughness: '1' }), card('Egg', 'Creature — Snake', '{G}', '', { power: '0', toughness: '1' })]);
    const patron = give(g, 'alice', 'Patron of the Orochi', 'hand');
    const [snake, egg] = [field(g, 'Snake'), field(g, 'Egg')];
    const his = later(g);
    expect(casts(his, patron)).toEqual([]);
    // {6}{G}{G} less {3}{G}{G}.
    Object.assign(his.players.alice!.pool, { C: 3 });
    const mineNow = act({ ...his }, { type: 'pass', player: 'bob' });
    const way = casts(mineNow, patron)[0] as Action & { costs?: { sacrifice?: string[] } };
    expect(way).toBeTruthy();
    const r = settle(act(mineNow, way), calm, (x) => !x.stack.length && !x.pending);
    expect(zones(r, patron, snake, egg)).toEqual(['battlefield', 'graveyard', 'battlefield']);
    // The Egg takes {G} off; {6}{G} is more than there is.
    refused(() => act(mineNow, { type: 'cast', player: 'alice', object: patron, autoTap: true, extras: ['offering'], costs: { sacrifice: [egg] } } as Action));
  });

  it('Gavi, New Perspectives: cycling for nothing', () => {
    const wraith = card('Wraith', 'Creature — Wraith', '{3}{B}{B}', 'Cycling—Pay 2 life.', { power: '3', toughness: '4' });
    const plains = card('Eagle', 'Creature — Bird', '{4}{W}{W}', 'Plainscycling {2}', { power: '3', toughness: '4' });
    let g = game(['Gavi, Nest Warden', wraith, plains]);
    const [one, two] = [give(g, 'alice', 'Wraith', 'hand'), give(g, 'alice', 'Eagle', 'hand')];
    const ways = (x: GameState, id: string) => legalActions(x, 'alice').filter((a) => a.type === 'activate' && a.object === id).length;
    expect([ways(g, one), ways(g, two)]).toEqual([1, 0]);
    field(g, 'Gavi, Nest Warden');
    expect([ways(g, one), ways(g, two)]).toEqual([2, 1]);
    const nothing = legalActions(g, 'alice').filter((a) => a.type === 'activate' && a.object === one).at(-1)!;
    const r = settle(act(g, nothing), calm, (x) => !x.stack.length && !x.pending);
    expect([life(r, 'alice'), zone(r, one), ways(r, two)]).toEqual([[20], 'graveyard', 0]);

    g = game(['New Perspectives', plains]);
    field(g, 'New Perspectives');
    const eagle = give(g, 'alice', 'Eagle', 'hand');
    while (hand(g) > 6) g.zones.hand.alice = g.zones.hand.alice!.filter((x) => x === eagle || x !== g.zones.hand.alice![0]);
    const six = ways(g, eagle);
    give(g, 'alice', 'Shock', 'hand');
    expect([six, hand(g), ways(g, eagle)]).toEqual([0, 7, 1]);
  });

  it('Experimental Frenzy, Fires of Invention, Memory Vessel', () => {
    let g = game(['Experimental Frenzy', free('Freebie', 'Sorcery', 'You gain 1 life.')]);
    field(g, 'Experimental Frenzy');
    const [land, spell] = [give(g, 'alice', 'Forest', 'hand'), give(g, 'alice', 'Freebie', 'hand')];
    const [forest] = onTop(g, 'alice', 'Forest');
    expect([casts(g, land).length, casts(g, spell).length, casts(g, forest!).length > 0]).toEqual([0, 0, true]);
    g.zones.library.alice!.shift();
    const under = onTop(g, 'alice', 'Freebie')[0]!;
    expect(casts(g, under).length > 0).toBe(true);

    g = game(['Fires of Invention', free('Trick', 'Instant', 'You gain 1 life.')]);
    field(g, 'Fires of Invention');
    const l = [1, 2, 3].map(() => give(g, 'alice', 'Trick', 'hand'));
    const once = say(g, 'Trick').g;
    const twice = say(once, 'Trick').g;
    expect([g, once, twice].map((x) => casts(x, l[0]!).length > 0)).toEqual([true, true, false]);
    expect(casts(act(later(g), { type: 'pass', player: 'bob' }), l[0]!)).toEqual([]);

    g = game(['Memory Vessel', free('Trick', 'Instant', 'You gain 1 life.')]);
    const vessel = field(g, 'Memory Vessel');
    const mineHand = give(g, 'alice', 'Trick', 'hand');
    const hisHand = give(g, 'bob', 'Trick', 'hand');
    const [a] = onTop(g, 'alice', 'Trick', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest');
    const [b] = onTop(g, 'bob', 'Trick', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest');
    const v = activate(g, vessel, /exiles the top seven/);
    expect([zones(v, a!, b!), casts(v, a!).length > 0, casts(v, b!).length, casts(v, mineHand).length]).toEqual([['exile', 'exile'], true, 0, 0]);
    const his = later(v);
    expect([casts(his, b!, 'bob').length > 0, casts(his, hisHand, 'bob').length]).toEqual([true, 0]);
    const back = until(his, 'alice', 'main1');
    expect([casts(back, a!).length, casts(back, mineHand).length > 0]).toEqual([0, true]);
  });

  it('Skyclave Shade, Skyblade’s Boon, Nathan Drake, Quark', () => {
    let g = game(['Skyclave Shade']);
    mana(g);
    const shade = give(g, 'alice', 'Skyclave Shade', 'graveyard');
    const land = give(g, 'alice', 'Forest', 'hand');
    expect(casts(g, shade)).toEqual([]);
    const r = settle(act(g, { type: 'play_land', player: 'alice', object: land } as Action), calm, (x) => !x.stack.length && !x.pending);
    expect(casts(r, shade).length > 0).toBe(true);
    const after = mine(r);
    mana(after);
    expect(casts(after, shade)).toEqual([]);

    g = game(["Skyblade's Boon"]);
    mana(g);
    const boon = give(g, 'alice', "Skyblade's Boon", 'graveyard');
    expect(zone(activate(g, boon, /Return Skyblade/), boon)).toBe('hand');
    const worn = wear(g, "Skyblade's Boon", field(g, 'Bear'));
    expect(zone(activate(g, worn, /Return Skyblade/), worn)).toBe('hand');

    g = game(['Nathan Drake, Treasure Hunter', card('Blue', 'Sorcery', '{U}', 'You gain 1 life.')]);
    field(g, 'Nathan Drake, Treasure Hunter');
    [1, 2].forEach(() => field(g, 'Forest'));
    const own = give(g, 'alice', 'Blue', 'hand');
    onTop(g, 'bob', 'Blue');
    expect(casts(g, own)).toEqual([]);

    g = game(['Quark, Humble Proprietor', card('Coin Trick', 'Instant', '{1}', 'You gain 1 life.')]);
    field(g, 'Quark, Humble Proprietor');
    const t = later(g);
    const treasure = tokens(t, 'alice', 'Treasure')[0]!;
    expect([Boolean(treasure), legalActions(act(t, { type: 'pass', player: 'bob' }), 'alice').some((x) => x.type === 'activate_mana' && x.object === treasure)]).toEqual([true, false]);
    // Nor is it counted on to pay for a spell.
    const trick = give(t, 'alice', 'Coin Trick', 'hand');
    expect(casts(act(t, { type: 'pass', player: 'bob' }), trick)).toEqual([]);
  });

  it('Mana Short, Worldpurge', () => {
    let g = game(['Mana Short']);
    mana(g);
    mana(g, 'bob', 3);
    const forest = field(g, 'Forest', 'bob');
    const s = say(g, 'Mana Short', at('bob')).g;
    expect([Boolean(s.objects[forest]!.tapped), Object.values(s.players.bob!.pool).reduce((x, y) => x + (y as number), 0)]).toEqual([true, 0]);

    g = game(['Worldpurge']);
    mana(g);
    const l = [field(g, 'Bear'), field(g, 'Ogre', 'bob')];
    const w = say(g, 'Worldpurge', {}, picks((p) => p.candidates.slice(0, 2))).g;
    expect([zones(w, ...l).every((z) => z !== 'battlefield'), hand(w), hand(w, 'bob')]).toEqual([true, 2, 2]);
  });
});

describe('graveyards, exile and copies', () => {
  it('Murktide Regent, Ethereal Forager: what was delved away is exiled with it (CR 702.66a)', () => {
    let g = game(['Murktide Regent', free('Blink', 'Instant', "Exile target creature, then return it to the battlefield under its owner's control.")]);
    mana(g, 'alice', 2);
    const five = ['Shock', 'Shock', 'Bear', 'Shock', 'Forest'].map((n) => give(g, 'alice', n, 'graveyard'));
    Object.assign(g.players.alice!.pool, { W: 0, B: 0, R: 0, G: 0, C: 0, U: 2 });
    const r = say(g, 'Murktide Regent', { costs: { delve: five } });
    expect([zones(r.g, ...five), counters(r.g, r.id)]).toEqual([['exile', 'exile', 'exile', 'exile', 'exile'], 3]);
    expect(counters(say(r.g, 'Blink', aim(r.id)).g, r.id)).toBe(0);

    g = game(['Ethereal Forager']);
    Object.assign(g.players.alice!.pool, { U: 2 });
    const four = ['Shock', 'Bear', 'Forest', 'Cat'].map((n) => give(g, 'alice', n, 'graveyard'));
    const f = say(g, 'Ethereal Forager', { costs: { delve: four } });
    const h = attack(mine(f.g), [[f.id, player('bob')]], [], { ...yes, ...picks((p) => (expect(p.candidates).toEqual([four[0]]), [four[0]!])) });
    expect(zones(h, four[0]!, four[1]!)).toEqual(['hand', 'exile']);
  });

  it('Kathril: one of each keyword in your graveyard, and a counter for each', () => {
    const g = game(['Kathril, Aspect Warper', creature('Angel', 'Angel', 4, 4, 'Flying, first strike'), creature('Snake', 'Snake', 1, 1, 'Deathtouch')]);
    mana(g);
    const bear = field(g, 'Bear');
    ['Angel', 'Snake', 'Cat'].forEach((n) => give(g, 'alice', n, 'graveyard'));
    const r = say(g, 'Kathril, Aspect Warper', {}, picks(() => [bear]));
    expect([['flying', 'first_strike', 'deathtouch', 'reach'].map((k) => counters(r.g, bear, k)), counters(r.g, r.id)]).toEqual([[1, 1, 1, 0], 3]);
  });

  it('Moorland Rescuer, Stitcher Geralf, Vault 13, Endless Horizons, Morality Shift', () => {
    let g = game(['Moorland Rescuer']);
    const rescuer = field(g, 'Moorland Rescuer');
    g.objects[rescuer]!.counters['+1/+1'] = 1;
    const [cat, bear, giant] = [give(g, 'alice', 'Cat', 'graveyard'), give(g, 'alice', 'Bear', 'graveyard'), give(g, 'alice', 'Giant', 'graveyard')];
    const n = size(g, rescuer)[0]!;
    const r = dies(g, rescuer, picks((p) => p.candidates.filter((x) => x !== giant && (n >= 3 || x === cat))));
    expect([zones(r, rescuer, cat, giant), n >= 3 ? zone(r, bear) : 'battlefield']).toEqual([['exile', 'battlefield', 'graveyard'], 'battlefield']);

    g = game(['Stitcher Geralf']);
    mana(g);
    const geralf = field(g, 'Stitcher Geralf');
    const [a] = onTop(g, 'alice', 'Ogre', 'Shock', 'Cat');
    const [b] = onTop(g, 'bob', 'Giant', 'Shock', 'Forest');
    const s = activate(g, geralf, /mills three/, {}, picks(() => [a!, b!]));
    expect([zones(s, a!, b!), tokens(s, 'alice', 'Zombie').map((x) => size(s, x))]).toEqual([['exile', 'exile'], [[8, 8]]]);

    g = game(["Vault 13: Dweller's Journey"], { players: 3 });
    mana(g);
    const three = [field(g, 'Bear'), field(g, 'Ogre', 'bob'), field(g, 'Giant', 'carol')];
    let v = say(g, "Vault 13: Dweller's Journey", {}, { trigger_targets: { kind: 'trigger_targets', targets: [three.map(obj)] } as never }).g;
    expect(zones(v, ...three)).toEqual(['exile', 'exile', 'exile']);
    for (const _ of [2, 3]) v = until(until(v, 'bob', 'main1'), 'alice', 'main1', { scry: (p) => ({ kind: 'scry', top: (p as { objects: string[] }).objects, bottom: [] }) as never, ...picks(() => three.slice(0, 2)) });
    expect([zones(v, ...three), owner(v, three[1]!)]).toEqual([['battlefield', 'battlefield', 'library'], ['bob']]);

    g = game(['Endless Horizons', free('Plains Card', 'Basic Land — Plains', '')]);
    mana(g);
    const l = onTop(g, 'alice', 'Plains Card', 'Plains Card', 'Forest');
    const e = say(g, 'Endless Horizons', {}, { search: { kind: 'search', objects: [l[0]!, l[1]!] } as never });
    expect(zones(e.g, l[0]!, l[1]!)).toEqual(['exile', 'exile']);
    expect(zones(mine(e.g, first), l[0]!, l[1]!).sort()).toEqual(['exile', 'hand']);

    g = game(['Morality Shift']);
    mana(g);
    const yard = ['Bear', 'Ogre'].map((x) => give(g, 'alice', x, 'graveyard'));
    const size_ = g.zones.library.alice!.length;
    const m = say(g, 'Morality Shift').g;
    expect([zones(m, ...yard), m.zones.library.alice!.length, m.zones.graveyard.alice!.length]).toEqual([['library', 'library'], 2, size_ + 1]);
  });

  it('Haunting Imitation, Head Games, Demonic Bargain, Nazahn, Vision Quest', () => {
    let g = game(['Haunting Imitation']);
    mana(g);
    onTop(g, 'alice', 'Giant');
    onTop(g, 'bob', 'Shock');
    const h = say(g, 'Haunting Imitation');
    const copy = tokens(h.g, 'alice', 'Giant')[0]!;
    expect([size(h.g, copy), has(h.g, copy, 'flying'), zone(h.g, h.id)]).toEqual([[1, 1], true, 'graveyard']);
    onTop(g, 'alice', 'Forest');
    const none = say(g, 'Haunting Imitation');
    expect(zone(none.g, none.id)).toBe('hand');

    g = game(['Head Games']);
    mana(g);
    g.zones.hand.bob = [];
    const his = ['Giant', 'Shock'].map((x) => give(g, 'bob', x, 'hand'));
    const lands = onTop(g, 'bob', 'Forest', 'Forest', 'Forest');
    const r = say(g, 'Head Games', at('bob'), { search: (p) => (expect([p.player, (p as unknown as P).count]).toEqual(['alice', 2]), { kind: 'search', objects: lands.slice(0, 2) }) as never });
    expect([zones(r.g, ...his), zones(r.g, ...lands), hand(r.g, 'bob')]).toEqual([['library', 'library'], ['hand', 'hand', 'library'], 2]);

    g = game(['Demonic Bargain']);
    mana(g);
    const deep = g.zones.library.alice!.slice(0, 14);
    const d = say(g, 'Demonic Bargain', {}, { search: { kind: 'search', objects: [deep[13]!] } as never }).g;
    expect([zone(d, deep[0]!), zone(d, deep[12]!), zone(d, deep[13]!)]).toEqual(['exile', 'exile', 'hand']);

    g = game(['Nazahn, Revered Bladesmith', card('Hammer of Nazahn', 'Legendary Artifact — Equipment', '{4}', 'Equip {4}')]);
    mana(g);
    const [hammer, sword] = onTop(g, 'alice', 'Hammer of Nazahn', 'Sword');
    const find = (x: string) => zone(say(g, 'Nazahn, Revered Bladesmith', {}, { search: { kind: 'search', objects: [x] } as never }).g, x);
    expect([find(hammer!), find(sword!)]).toEqual(['battlefield', 'hand']);

    g = game(['Vision Quest', card('Golem Card', 'Artifact Creature — Golem', '{4}', '', { power: '1', toughness: '1' })]);
    mana(g);
    const golem = give(g, 'alice', 'Golem Card', 'graveyard');
    const q = say(g, 'Vision Quest', { x: 4 }, { search: { kind: 'search', objects: [golem] } as never }).g;
    expect([zone(q, golem), counters(q, golem), has(q, golem, 'haste')]).toEqual(['battlefield', 4, true]);
  });

  it('assimilating: yours, with a counter, a Borg artifact creature and no other creature type', () => {
    let g = game(['Assimilation Assessor']);
    mana(g);
    const ogre = give(g, 'bob', 'Ogre', 'graveyard');
    const a = say(g, 'Assimilation Assessor');
    expect(zone(a.g, ogre)).toBe('exile');
    const r = attack(mine(a.g), [[a.id, player('bob')]], [], first);
    expect([owner(r, ogre), size(r, ogre), zone(r, ogre)]).toEqual([['alice'], [4, 4], 'battlefield']);

    g = game(['The Borg Queen']);
    mana(g);
    const l = onTop(g, 'bob', 'Forest', 'Shock', 'Bear', 'Forest');
    const q = say(g, 'The Borg Queen').g;
    expect([zones(q, ...l), owner(q, l[2]!), size(q, l[2]!)]).toEqual([['library', 'library', 'battlefield', 'library'], ['alice'], [5, 5]]);

    g = game(['Assimilate the Wounded'], { players: 3 });
    mana(g);
    const [bear, cat] = [field(g, 'Bear', 'bob'), give(g, 'carol', 'Cat', 'graveyard')];
    const dead = dies(g, bear);
    mana(dead);
    refused(() => say(dead, 'Assimilate the Wounded', { targets: [[obj(cat)]] }));
    const w = say(dead, 'Assimilate the Wounded', { targets: [[obj(bear)]] }).g;
    expect([owner(w, bear), counters(w, bear)]).toEqual([['alice'], 1]);
  });

  it('Mimeoplasm, The Day of the Doctor, End-Blaze Epiphany, Shadow Urchin', () => {
    let g = game(['Mimeoplasm, Revered One']);
    mana(g);
    const two = ['Giant', 'Ogre'].map((n) => give(g, 'alice', n, 'graveyard'));
    const m = say(g, 'Mimeoplasm, Revered One', { x: 2 }, { ...enters({ objects: two }), ...picks((p) => p.candidates) });
    expect([zones(m.g, ...two), counters(m.g, m.id)]).toEqual([['exile', 'exile'], 6]);
    mana(m.g);
    const c = activate(m.g, m.id, /becomes a copy/, aim(two[0]!));
    expect([size(c, m.id), legalActions(c, 'alice').some((a) => a.type === 'activate' && a.object === m.id)]).toEqual([[6, 6], true]);

    g = game(['The Day of the Doctor', free('Hero', 'Legendary Creature — Human', '', { power: '2', toughness: '2' })]);
    // (The first of them is drawn before the chapter.)
    const [, f, s, hero, last] = onTop(g, 'alice', 'Forest', 'Forest', 'Shock', 'Hero', 'Bear');
    const d = chapter(g, 'The Day of the Doctor', 1);
    expect([zones(d.g, f!, s!, hero!, last!), casts(d.g, hero!).length > 0]).toEqual([['library', 'library', 'exile', 'library'], true]);
    const after = mine(d.g);
    expect(casts(after, hero!).length > 0 || zone(after, hero!) === 'exile').toBe(true);

    g = game(['End-Blaze Epiphany']);
    mana(g);
    const ogre = field(g, 'Ogre', 'bob');
    const three = onTop(g, 'alice', 'Shock', 'Bear', 'Cat', 'Forest');
    const e = say(g, 'End-Blaze Epiphany', { x: 3, ...aim(ogre) }, picks(() => [three[1]!])).g;
    expect([zones(e, ...three), casts(e, three[0]!).length]).toEqual([['exile', 'exile', 'exile', 'library'], 0]);
    const next = mine(e);
    mana(next);
    expect(casts(next, three[1]!).length > 0).toBe(true);

    g = game(['Shadow Urchin']);
    field(g, 'Shadow Urchin');
    const cat = field(g, 'Cat');
    g.objects[cat]!.counters['+1/+1'] = 2;
    const l = onTop(g, 'alice', 'Forest', 'Forest', 'Forest');
    const u = dies(g, cat);
    expect([zones(u, ...l), casts(u, l[0]!).length > 0]).toEqual([['exile', 'exile', 'library'], true]);
    expect(casts(mine(u), l[0]!)).toEqual([]);
  });
});

describe('damage, fights and combat', () => {
  it('Acorn Catapult, Crooked Scales, Duel for Dominance, Barroom Brawl', () => {
    let g = game(['Acorn Catapult'], { players: 3 });
    mana(g);
    const cat = field(g, 'Acorn Catapult');
    const bear = field(g, 'Bear', 'bob');
    expect(tokens(activate(g, cat, /deals 1/, aim(bear)), 'bob', 'Squirrel').length).toBe(1);
    expect(tokens(activate(g, cat, /deals 1/, at('carol')), 'carol', 'Squirrel').length).toBe(1);

    g = game(['Crooked Scales']);
    mana(g);
    const scales = field(g, 'Crooked Scales');
    const [mine_, his] = [field(g, 'Bear'), field(g, 'Bear', 'bob')];
    for (const seed of [1, 2, 3, 4, 5]) {
      g.rng = seed;
      // Refused to pay: one of them is destroyed, whichever way it falls. Paying, it is always the other's in the end.
      const r = activate(g, scales, /Flip a coin/, aim(his, mine_), pay(false));
      expect(zones(r, mine_, his).sort()).toEqual(['battlefield', 'graveyard']);
      mana(g, 'alice', 60);
      expect(zones(activate(g, scales, /Flip a coin/, aim(his, mine_), pay(true)), mine_, his)).toEqual(['battlefield', 'graveyard']);
    }

    g = game(['Duel for Dominance']);
    mana(g);
    const [ogre, giant] = [field(g, 'Ogre'), field(g, 'Giant', 'bob')];
    expect(counters(say(g, 'Duel for Dominance', aim(field(g, 'Cat'), giant)).g, ogre)).toBe(0);
    field(g, 'Giant');
    const d = say(g, 'Duel for Dominance', aim(ogre, giant)).g;
    expect([zone(d, ogre), d.objects[giant]!.damage]).toEqual(['graveyard', 4]);

    g = game(['Barroom Brawl'], { players: 3 });
    mana(g);
    const [a, b, c] = [field(g, 'Bear'), field(g, 'Ogre', 'bob'), field(g, 'Giant', 'carol')];
    refused(() => say(g, 'Barroom Brawl', aim(a, c)));
    const r = say(g, 'Barroom Brawl', aim(a, b), { may: [{ kind: 'may', yes: true }, { kind: 'may', yes: false }] as never, copy_targets: { kind: 'copy_targets', targets: [[obj(b)], [obj(c)]] } as never }).g;
    expect([zone(r, a), r.objects[c]!.damage, zone(r, b)]).toEqual(['graveyard', 3, 'graveyard']);
  });

  it('Greatbow Doyen, Orca, Meteor Swarm, Death to Our Enemies, Invasion of Regatha', () => {
    let g = game(['Greatbow Doyen', creature('Archer', 'Elf Archer', 2, 2)]);
    field(g, 'Greatbow Doyen');
    const archer = field(g, 'Archer');
    const giant = field(g, 'Giant', 'bob');
    // 3 damage from the 3/3 Archer to the creature that blocked it, and as much to that creature's controller, dead as it is.
    const r = attack(g, [[archer, player('bob')]], [[giant, archer]]);
    expect([zone(r, archer), life(r, 'alice', 'bob')]).toEqual(['graveyard', [20, 17]]);

    g = game(['Orca, Siege Demon'], { players: 3 });
    const orca = field(g, 'Orca, Siege Demon');
    const n = size(g, orca)[0]!;
    const bear = field(g, 'Bear', 'bob');
    const o = dies(g, orca, asked([[obj(bear), player('carol')]], { divide: [2, n - 2] }));
    expect([zone(o, bear), life(o, 'carol')]).toEqual(['graveyard', [20 - (n - 2)]]);

    g = game(['Meteor Swarm']);
    mana(g);
    const [x, y] = [field(g, 'Giant', 'bob'), field(g, 'Ogre', 'bob')];
    const m = say(g, 'Meteor Swarm', { x: 2, targets: [[obj(x), obj(y)]], divide: [5, 3] }).g;
    expect(zones(m, x, y)).toEqual(['graveyard', 'graveyard']);
    refused(() => say(g, 'Meteor Swarm', { x: 1, targets: [[obj(x), obj(y)]], divide: [5, 3] }));

    g = game(['Death to Our Enemies', free('Ping', 'Sorcery', 'You gain 1 life.')]);
    const plan = field(g, 'Death to Our Enemies');
    g.objects[plan]!.counters.plan = 3;
    const his = field(g, 'Ogre', 'bob');
    const e = say(g, 'Ping', {}, asked([[obj(his), player('bob')]], { divide: [3, 4] })).g;
    expect([zones(e, plan, his), life(e, 'bob'), tokens(e, 'alice', 'Treasure').length]).toEqual([['graveyard', 'graveyard'], [16], 1]);

    g = game(['Invasion of Regatha // Disciples of the Inferno'], { players: 3 });
    mana(g);
    const cat = field(g, 'Cat', 'carol');
    const i = say(g, 'Invasion of Regatha // Disciples of the Inferno', {}, { ...enters({ player: 'bob', choice: 'bob' }), ...asked([[player('carol')], [obj(cat)]]) }).g;
    expect([life(i, 'alice', 'bob', 'carol'), zone(i, cat)]).toEqual([[20, 20, 16], 'graveyard']);
  });

  it('Two-Headed Giant wins no flips (CR 705.2)', () => {
    const g = game(['Two-Headed Giant', free('Winner', 'Enchantment', 'Whenever you win a coin flip, draw a card.')]);
    const giant = field(g, 'Two-Headed Giant');
    field(g, 'Winner');
    const seen = new Set<string>();
    for (let seed = 1; seed < 40; seed++) {
      g.rng = seed;
      const n = hand(g);
      const r = settle(attacks(combat(g), [[giant, player('bob')]]), calm, (x) => !x.stack.length && x.step !== 'declare_attackers');
      expect(hand(r)).toBe(n);
      seen.add(has(r, giant, 'double_strike') ? 'two' : has(r, giant, 'menace') ? 'none' : 'one');
    }
    expect([...seen].sort()).toEqual(['none', 'one', 'two']);
  });

  it('Tide of War, Rigo, Old Fat Spider, Rinoa', () => {
    let g = game(['Tide of War']);
    field(g, 'Tide of War');
    const [mine_, two, his] = [field(g, 'Giant'), field(g, 'Bear'), field(g, 'Giant', 'bob')];
    const seen = new Set<string>();
    for (let seed = 1; seed < 12; seed++) {
      g.rng = seed;
      const r = attack(g, [[mine_, player('bob')], [two, player('bob')]], [[his, mine_]]);
      seen.add(zones(r, mine_, two, his).join());
    }
    expect([...seen].sort()).toEqual(['battlefield,battlefield,graveyard', 'graveyard,battlefield,battlefield']);

    g = game(['Rigo, Streetwise Mentor', free('Walker', 'Legendary Planeswalker — Jace', '+1: Draw a card.', { loyalty: '4' })], { players: 3 });
    field(g, 'Rigo, Streetwise Mentor');
    const [a, b, c] = [field(g, 'Cat'), field(g, 'Cat'), field(g, 'Cat')];
    const pw = field(g, 'Walker', 'bob');
    g.objects[pw]!.counters.loyalty = 4;
    const n = hand(g);
    expect(hand(attack(g, [[a, player('bob')], [b, player('bob')], [c, walker(pw)]])) - n).toBe(2);

    g = game(["Old Fat Spider Can't See Me", free('Zap', 'Instant', 'Destroy target enchantment.')]);
    const ogre = field(g, 'Ogre', 'bob');
    const s = chapter(g, "Old Fat Spider Can't See Me", 2, to(obj(ogre)));
    const hits = (x: GameState) => attack(until(x, 'bob', 'main1'), [[ogre, player('alice')]]);
    expect([life(hits(s.g), 'alice'), life(hits(say(s.g, 'Zap', aim(s.id)).g), 'alice')]).toEqual([[20], [17]]);

    g = game(['Rinoa, Angel Wing']);
    field(g, 'Rinoa, Angel Wing');
    const [x, y, wall] = [field(g, 'Bear'), field(g, 'Cat'), field(g, 'Giant', 'bob')];
    const other = field(g, 'Giant', 'bob');
    const r = attack(g, [[x, player('bob')], [y, player('bob')]], [[wall, x], [other, y]], { ...yes, ...picks((p) => (expect(p.candidates.length).toBe(2), [x])) });
    expect([zones(r, x, y), counters(r, x, 'flying'), Boolean(r.objects[x]!.tapped)]).toEqual([['battlefield', 'graveyard'], 1, true]);
  });
});

describe('what they are, and whose', () => {
  it('Sugar Coat, Diligent Zookeeper, Goliath Hatchery, Kosei, Grimdancer', () => {
    let g = game(['Sugar Coat', creature('Angel', 'Angel', 4, 4, 'Flying')]);
    const angel = field(g, 'Angel', 'bob');
    wear(g, 'Sugar Coat', angel);
    mana(g, 'bob');
    const his = later(g);
    mana(his, 'bob');
    const eat = legalActions(his, 'bob').find((a) => a.type === 'activate' && a.object === angel)!;
    const ate = settle(act(his, eat), calm, (x) => !x.stack.length && !x.pending);
    expect([has(g, angel, 'flying'), life(ate, 'bob'), zone(ate, angel)]).toEqual([false, [23], 'graveyard']);

    g = game(['Diligent Zookeeper', creature('Pair', 'Elf Druid', 1, 1), creature('Shifter', 'Shapeshifter', 1, 1, 'Changeling'), creature('Person', 'Human Wizard', 1, 1)]);
    field(g, 'Diligent Zookeeper');
    expect(['Pair', 'Person', 'Shifter'].map((n) => size(g, field(g, n)))).toEqual([[3, 3], [1, 1], [1, 1]]);
    expect(size(g, field(g, 'Bear'))[0]).toBe(3);

    g = game(['Goliath Hatchery', creature('Mite', 'Mite', 1, 1, 'Toxic 3')]);
    field(g, 'Goliath Hatchery');
    const mite = field(g, 'Mite');
    g.players.bob!.poison = 3;
    const n = hand(mine(g, picks(() => [mite])));
    g.players.bob!.poison = 2;
    expect(n - hand(mine(g))).toBe(3);

    g = game(['Kosei, Penitent Warlord', free('Coat', 'Enchantment — Aura', 'Enchant creature')], { players: 3 });
    const kosei = field(g, 'Kosei, Penitent Warlord');
    wear(g, 'Coat', kosei);
    const sword = field(g, 'Sword');
    g.objects[sword]!.attachedTo = { id: kosei, zcc: g.objects[kosei]!.zcc };
    const p = size(g, kosei)[0]!;
    const without = attack(g, [[kosei, player('bob')]]);
    g.objects[kosei]!.counters['+1/+1'] = 1;
    const withIt = attack(g, [[kosei, player('bob')]]);
    expect([life(without, 'bob', 'carol'), life(withIt, 'bob', 'carol'), hand(withIt) - hand(without)]).toEqual([[20 - p, 20], [20 - p - 1, 20 - p - 1], p + 1]);

    g = game(['Grimdancer']);
    mana(g);
    const d = say(g, 'Grimdancer', {}, enters({ choice: 'menace and lifelink' }));
    expect(['menace', 'deathtouch', 'lifelink'].map((k) => counters(d.g, d.id, k))).toEqual([1, 0, 1]);
  });

  it('Act of Authority, Karona, Contested War Zone, Daring Thief, Djinn, Systems Override', () => {
    let g = game(['Act of Authority']);
    const act_ = field(g, 'Act of Authority');
    const his = field(g, 'Rock', 'bob');
    const r = mine(g, { ...yes, ...to(obj(his)) });
    expect([zone(r, his), owner(r, act_)]).toEqual(['exile', ['bob']]);

    g = game(['Karona, False God']);
    const karona = field(g, 'Karona, False God');
    g.objects[karona]!.tapped = true;
    const b = later(g);
    expect([owner(b, karona), Boolean(b.objects[karona]!.tapped), owner(until(b, 'alice', 'main1'), karona)]).toEqual([['bob'], false, ['alice']]);

    g = game(['Contested War Zone']);
    const war = field(g, 'Contested War Zone', 'bob');
    expect(owner(attack(g, [[field(g, 'Bear'), player('bob')]]), war)).toEqual(['alice']);

    g = game(['Daring Thief']);
    const thief = field(g, 'Daring Thief');
    g.objects[thief]!.tapped = true;
    const [bear, giant, rock] = [field(g, 'Bear'), field(g, 'Giant', 'bob'), field(g, 'Rock', 'bob')];
    const t = mine(g, { ...yes, ...asked([[obj(bear)], [obj(giant)]]) });
    expect(owner(t, bear, giant)).toEqual(['bob', 'alice']);
    refused(() => mine(g, { ...yes, ...asked([[obj(bear)], [obj(rock)]]) }));

    g = game(['Djinn of Infinite Deceits']);
    const djinn = field(g, 'Djinn of Infinite Deceits');
    const [x, y] = [field(g, 'Bear'), field(g, 'Giant', 'bob')];
    const can = (z: GameState) => legalActions(z, 'alice').some((a) => a.type === 'activate' && a.object === djinn);
    expect(owner(activate(g, djinn, /Exchange/, { targets: [[obj(x), obj(y)]] }), x, y)).toEqual(['bob', 'alice']);
    const fight_ = attacks(combat(g), [[x, player('bob')]]);
    expect([can(g), can(fight_)]).toEqual([true, false]);

    g = game(['Systems Override', free('Ship', 'Artifact — Spacecraft', 'Station')]);
    mana(g);
    const ship = field(g, 'Ship', 'bob');
    const s = say(g, 'Systems Override', aim(ship)).g;
    expect([owner(s, ship), counters(s, ship, 'charge')]).toEqual([['alice'], 10]);
    const end = later(s);
    expect([owner(end, ship), counters(end, ship, 'charge')]).toEqual([['bob'], 0]);
  });

  it('Kaya, Kellan, Hurkyl, Messenger Jays, Heroic Return, Dark Intimations', () => {
    let g = game(['Kaya, Ghost Assassin']);
    const kaya = field(g, 'Kaya, Ghost Assassin');
    g.objects[kaya]!.counters.loyalty = 2;
    const bear = field(g, 'Bear', 'bob');
    const self = activate(g, kaya, /Exile Kaya/, { targets: [[]] }, pick(/this/));
    expect([zone(self, kaya), life(self, 'alice')]).toEqual(['exile', [18]]);
    const back = mine(self);
    expect([zone(back, kaya), counters(back, kaya, 'loyalty')]).toEqual(['battlefield', 5]);
    expect(zones(activate(g, kaya, /Exile Kaya/, aim(bear), pick(/target/)), bear, kaya)).toEqual(['exile', 'battlefield']);

    g = game(['Kellan, Daring Traveler // Journey On']);
    const kellan = field(g, 'Kellan, Daring Traveler // Journey On');
    const seen = (name: string, k: Kinds) => {
      const [x] = onTop(g, 'alice', name);
      return zone(attack(g, [[kellan, player('bob')]], [], k), x!);
    };
    expect([seen('Bear', no), seen('Giant', yes), seen('Shock', no)]).toEqual(['hand', 'graveyard', 'library']);

    g = game(['Hurkyl, Master Wizard', free('Trick', 'Instant', 'You gain 1 life.'), free('Bauble', 'Artifact', '')]);
    field(g, 'Hurkyl, Master Wizard');
    const five = onTop(g, 'alice', 'Trick', 'Trick', 'Bauble', 'Bear', 'Forest');
    const cast = say(g, 'Trick').g;
    const end = until(cast, 'bob', 'upkeep', { ...picks((p) => p.candidates.slice(0, 1)) });
    expect([zones(end, ...five).filter((z) => z === 'hand').length, zone(end, five[0]!)]).toEqual([1, 'hand']);

    g = game(['Messenger Jays']);
    mana(g);
    const n = hand(g);
    const jays = say(g, 'Messenger Jays', {}, { choose_option: (p) => ({ kind: 'choose_option', choice: p.player === 'alice' ? 'quill' : 'feather' }) as never, discard: (p, x) => ({ kind: 'discard', objects: x.zones.hand[p.player as 'alice']!.slice(0, 1) }) as never });
    expect([counters(jays.g, jays.id), hand(jays.g) - n, jays.g.zones.graveyard.alice!.length]).toEqual([1, 0, 1]);

    g = game(['Heroic Return', creature('Cape', 'Human Hero', 2, 2)]);
    mana(g);
    const [cape, cat] = [give(g, 'alice', 'Cape', 'graveyard'), give(g, 'alice', 'Cat', 'graveyard')];
    expect([cape, cat].map((x) => counters(say(g, 'Heroic Return', aim(x)).g, x))).toEqual([2, 0]);

    g = game(['Dark Intimations', free('Bolas', 'Legendary Planeswalker — Bolas', '+1: Draw a card.', { loyalty: '4' })]);
    const dark = give(g, 'alice', 'Dark Intimations', 'graveyard');
    const b = say(g, 'Bolas');
    expect([zone(b.g, dark), counters(b.g, b.id, 'loyalty')]).toEqual(['exile', 5]);
  });

  it('Mischievous Quanar’s copy, Muck Drubb, Nullstone Gargoyle, Drizzt, Gimli, Lich’s Tomb', () => {
    let g = game(['Muck Drubb', card('Bolt', 'Instant', '{0}', 'Destroy target creature.')]);
    const [mine_, bear] = [give(g, 'alice', 'Muck Drubb', 'hand'), field(g, 'Bear')];
    mana(g);
    const held = act(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Bolt', 'hand'), autoTap: true, targets: [[obj(bear)]] } as Action), { type: 'cast', player: 'alice', object: mine_, autoTap: true } as Action);
    const r = settle(held, calm, (x) => !x.stack.length && !x.pending);
    expect(zones(r, bear, mine_)).toEqual(['battlefield', 'graveyard']);

    g = game(['Nullstone Gargoyle', free('Trick', 'Instant', 'You gain 1 life.')]);
    field(g, 'Nullstone Gargoyle');
    const one = say(g, 'Trick').g;
    const two = say(act(one, { type: 'pass', player: 'alice' }), 'Trick', {}, {}, 'hand', 'bob').g;
    expect([life(one, 'alice'), life(two, 'bob')]).toEqual([[20], [21]]);

    g = game(["Drizzt Do'Urden"]);
    const drizzt = field(g, "Drizzt Do'Urden");
    const big = field(g, 'Giant', 'bob');
    expect([counters(dies(g, big), drizzt), counters(dies(g, field(g, 'Bear', 'bob')), drizzt)]).toEqual([5 - size(g, drizzt)[0]!, 0]);

    g = game(['Gimli, Mournful Avenger']);
    const gimli = field(g, 'Gimli, Mournful Avenger');
    const cats = [1, 2, 3].map(() => field(g, 'Cat'));
    const ogre = field(g, 'Ogre', 'bob');
    const g2 = dies(dies(g, cats[0]!), cats[1]!);
    expect([counters(g2, gimli), g2.objects[ogre]!.damage]).toEqual([2, 0]);
    expect(zone(dies(g2, cats[2]!, to(obj(ogre))), ogre)).toBe('graveyard');

    g = game(["Lich's Tomb", free('Drain', 'Sorcery', 'You lose 2 life.')]);
    field(g, "Lich's Tomb");
    const l = [field(g, 'Bear'), field(g, 'Cat'), field(g, 'Rock')];
    const d = say(g, 'Drain', {}, { sacrifice: { kind: 'sacrifice', objects: [l[0]!, l[1]!] } as never }).g;
    expect(zones(d, ...l)).toEqual(['graveyard', 'graveyard', 'battlefield']);
  });

  it('Immortal Coil, Kumano, Etched Host Doombringer, Portent Tracker, Wurmquake, Waking the Trolls', () => {
    let g = game(['Immortal Coil', free('Zap', 'Instant', 'Zap deals 2 damage to any target.')]);
    field(g, 'Immortal Coil');
    ['Bear', 'Cat', 'Ogre'].forEach((n) => give(g, 'alice', n, 'graveyard'));
    const z = say(g, 'Zap', at('alice'), first, 'hand', 'alice').g;
    expect([life(z, 'alice'), z.zones.graveyard.alice!.length]).toEqual([[20], 2]);

    g = game(['Kumano Faces Kakkazan // Etching of Kumano', free('Zap', 'Instant', 'Zap deals 1 damage to any target.')]);
    const etching = field(g, 'Kumano Faces Kakkazan // Etching of Kumano');
    g.objects[etching]!.face = 1;
    const [bear, ogre] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob')];
    const hurt = say(g, 'Zap', aim(bear)).g;
    expect([zone(dies(hurt, bear), bear), zone(dies(hurt, ogre), ogre)]).toEqual(['exile', 'graveyard']);

    g = game(['Portent Tracker', free('Siege', 'Battle — Siege', 'When this Siege enters, you gain 1 life.', { defense: '5' })]);
    const tracker = field(g, 'Portent Tracker');
    const s = say(g, 'Siege', {}, enters({ player: 'bob', choice: 'bob' }));
    const t = activate(s.g, tracker, /Choose target battle/, aim(s.id));
    expect(counters(t, s.id, 'defense')).toBe(4);

    g = game(['Wurmquake'], { players: 3 });
    mana(g);
    g.players.bob!.poison = 3;
    const w = say(g, 'Wurmquake').g;
    expect(tokens(w, 'alice', 'Phyrexian Wurm').map((x) => size(w, x))).toEqual([[6, 6], [6, 6]]);

    g = game(['Waking the Trolls']);
    [1, 2, 3].forEach(() => field(g, 'Forest'));
    field(g, 'Forest', 'bob');
    const trolls = chapter(g, 'Waking the Trolls', 3);
    expect(tokens(trolls.g, 'alice', 'Troll').length).toBe(2);
  });
});
