import { describe, expect, it } from 'vitest';
import { chars, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle } from './cedh.js';
import { onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at, attack, card, COPIES, counters, dies, enters, firsts, game, has, obj, objects, option, owner, refused, say, spellOn, zones, type P } from './saying.js';
import { field, hand, life, mana, pay, player, size, to, until, wear } from './scenes.js';

const free = (name: string, type: string, text = '', more: object = {}) => card(name, type, '{0}', text, more);
const picks = (f: (p: P, g: GameState) => string[]) => objects((p, g) => (p.candidates.length ? f(p, g) : []));
const casts = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a) => (a.type === 'cast' || a.type === 'play_land') && a.object === id);
const later = (g: GameState, replies: Kinds = {}) => until(g, 'bob', 'main1', replies);
const mine = (g: GameState, replies: Kinds = {}) => until(later(g, replies), 'alice', 'main1', replies);
const no: Kinds = { may: { kind: 'may', yes: false } };
const bob = player('bob');
const colors = (g: GameState, id: string) => chars(g, g.objects[id]!).colors;
const subtypes = (g: GameState, id: string) => chars(g, g.objects[id]!).subtypes;
const yard = (g: GameState, name: string, who = 'alice') => give(g, who, name, 'graveyard');
const pass = (g: GameState, who = g.priority!) => act(g, { type: 'pass', player: who } as Action);
const plus = (g: GameState, id: string, n: number, kind = '+1/+1') => void (g.objects[id]!.counters[kind] = n);
/** Declared, with what triggers then resolved: the declare attackers step. */
const attacking = (g: GameState, ids: string[], replies: Kinds = {}) => {
  const s = settle(g, replies, (x) => x.pending?.kind === 'declare_attackers');
  return settle(act(s, { type: 'choose', player: s.pending!.player, answer: { kind: 'declare_attackers', attacks: ids.map((attacker) => ({ attacker, target: bob })) } } as Action), replies, (x) => !x.pending && !x.stack.length);
};
/** Cast, and held on the stack with the other player to act. */
const held = (g: GameState, name: string, more: object = {}) => pass(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', name, 'hand'), autoTap: true, ...more } as Action), 'alice');

/** The rest of grammar/brim.ts and verge.ts (brim.test.ts, banding.test.ts). */
describe('the list, 1101 to 1400, continued', () => {
  it('statics: Adamaro, Shifting Sky, Loot, Master’s Councillors, Evolved Spinoderm, Aether Web, Awaken the Ancient, Animate Wall, Indrik Umbra', () => {
    let g = game(['Adamaro, First to Desire', 'Shifting Sky'], { players: 3 });
    const spirit = field(g, 'Adamaro, First to Desire');
    give(g, 'carol', 'Bear', 'hand');
    expect(size(g, spirit)).toEqual([hand(g, 'carol'), hand(g, 'carol')]);
    mana(g);
    const [bear, forest] = [field(g, 'Bear'), field(g, 'Forest')];
    const sky = say(g, 'Shifting Sky', {}, enters({ choice: 'R' })).g;
    expect([colors(sky, bear), colors(sky, forest)]).toEqual([['R'], []]);

    g = game(['Loot, the Anomaly']);
    const loot = field(g, 'Loot, the Anomaly');
    expect(life(attack(g, [[loot, bob]]), 'bob')).toEqual([18]);

    g = game(["Master's Councillors"]);
    const m = field(g, "Master's Councillors");
    for (let i = 0; i < 7; i++) yard(g, 'Bear');
    expect(size(g, m)).toEqual([3, 3]);
    for (let i = 0; i < 7; i++) yard(g, 'Bear', 'bob');
    expect(size(g, m)).toEqual([5, 3]);

    g = game(['Evolved Spinoderm']);
    const beast = field(g, 'Evolved Spinoderm');
    for (const [n, trample] of [[4, false], [3, false], [2, true], [0, true]] as const) {
      plus(g, beast, n, 'oil');
      expect([has(g, beast, 'trample'), has(g, beast, 'hexproof')]).toEqual([trample, !trample]);
    }

    g = game(['Aether Web', 'Awaken the Ancient', 'Animate Wall', 'Indrik Umbra', free('Rampart', 'Creature — Wall', 'Defender', { power: '0', toughness: '4' }), free('Shade', 'Creature — Shade', 'Shadow', { power: '2', toughness: '2' })]);
    const [shade, guard, land, wall] = [field(g, 'Shade'), field(g, 'Bear', 'bob'), field(g, 'Mountain'), field(g, 'Rampart')];
    const block = () => zones(attack(g, [[shade, bob]], [[guard, shade]]), shade)[0];
    expect(() => expect(block()).toBe('graveyard')).toThrow();
    wear(g, 'Aether Web', guard, 'bob');
    expect([block(), size(g, guard), has(g, guard, 'reach')]).toEqual(['graveyard', [3, 3], true]);
    wear(g, 'Awaken the Ancient', land);
    expect([size(g, land), colors(g, land), has(g, land, 'haste'), chars(g, g.objects[land]!).types.sort()]).toEqual([[7, 7], ['R'], true, ['Creature', 'Land']]);
    refused(() => attack(g, [[wall, bob]]));
    wear(g, 'Animate Wall', wall);
    expect(life(attack(g, [[wall, bob], [land, bob]]), 'bob')).toEqual([13]);

    g = game(['Indrik Umbra']);
    const [cat, b1, b2] = [field(g, 'Cat'), field(g, 'Bear', 'bob'), field(g, 'Bear', 'bob')];
    wear(g, 'Indrik Umbra', cat);
    refused(() => attack(g, [[cat, bob]], [[b1, cat]]));
    const u = attack(g, [[cat, bob]], [[b1, cat], [b2, cat]], { assign_combat_damage: (p) => ({ kind: 'assign_combat_damage', assignments: Object.fromEntries((p as unknown as { choices: { attacker: string; suggested: unknown }[] }).choices.map((c) => [c.attacker, c.suggested])) }) as never });
    expect([zones(u, b1, b2).filter((x) => x === 'graveyard').length, size(u, cat)]).toEqual([2, [5, 5]]);
  });

  it('attacking: Errantry, Master of Cruelties, Shauku, Bob, Wardscale Dragon, Kitesail Skirmisher, Teferi’s Moat, Ayesha the Armorer, Boros Battleshaper', () => {
    let g = game(['Errantry']);
    const [ogre, bear] = [field(g, 'Ogre'), field(g, 'Bear')];
    wear(g, 'Errantry', ogre);
    expect(life(attack(g, [[ogre, bob]]), 'bob')).toEqual([14]);
    refused(() => attack(g, [[ogre, bob], [bear, bob]]));

    g = game(['Master of Cruelties']);
    const [demon, cat, wall] = [field(g, 'Master of Cruelties'), field(g, 'Cat'), field(g, 'Bear', 'bob')];
    expect(life(attack(g, [[demon, bob]]), 'bob')).toEqual([1]);
    expect(life(attack(g, [[demon, bob]], [[wall, demon]]), 'bob')).toEqual([20]);
    refused(() => attack(g, [[demon, bob], [cat, bob]]));

    g = game(['Shauku, Endbringer']);
    const vampire = field(g, 'Shauku, Endbringer');
    expect(life(attack(g, [[vampire, bob]]), 'bob')).toEqual([15]);
    field(g, 'Bear', 'bob');
    refused(() => attack(g, [[vampire, bob]]));

    g = game(['Bob, Reluctant HYDRA Agent']);
    const [agent, other] = [field(g, 'Bob, Reluctant HYDRA Agent'), field(g, 'Bear')];
    const b = attacking(g, [agent]);
    expect([zone(b, agent), life(b, 'alice', 'bob')]).toEqual(['hand', [22, 18]]);
    expect(zone(attacking(g, [agent, other]), agent)).toBe('battlefield');

    g = game(['Wardscale Dragon', free('Trick', 'Instant', 'You gain 1 life.')]);
    const dragon = field(g, 'Wardscale Dragon');
    const [theirs, own] = [give(g, 'bob', 'Trick', 'hand'), give(g, 'alice', 'Trick', 'hand')];
    const d = attacking(g, [dragon]);
    expect([casts(pass(d, 'alice'), theirs, 'bob').length, casts(d, own).length]).toEqual([0, 1]);
    const after = until(d, 'alice', 'main2');
    expect(casts(pass(after, 'alice'), theirs, 'bob').length).toBe(1);

    g = game(['Kitesail Skirmisher'], { players: 3 });
    const [pirate, x, y] = [field(g, 'Kitesail Skirmisher'), field(g, 'Bear'), field(g, 'Ogre')];
    let s = settle(g, {}, (q) => q.pending?.kind === 'declare_attackers');
    s = act(s, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [[pirate, 'bob'], [x, 'bob'], [y, 'carol']].map(([attacker, p]) => ({ attacker, target: player(p!) })) } } as Action);
    s = settle(s, {}, (q) => !q.pending && !q.stack.length);
    expect([has(s, x, 'flying'), has(s, y, 'flying')]).toEqual([true, false]);

    g = game(["Teferi's Moat"]);
    mana(g);
    const goblin = free('Goblin', 'Creature — Goblin', '', { power: '1', toughness: '1', colors: ['R'] });
    void goblin;
    g = game(["Teferi's Moat", free('Redcap', 'Creature — Goblin', '', { power: '1', toughness: '1', colors: ['R'] }), free('Redwing', 'Creature — Bird', 'Flying', { power: '1', toughness: '1', colors: ['R'] })]);
    mana(g);
    const [cap, wing] = [field(g, 'Redcap', 'bob'), field(g, 'Redwing', 'bob')];
    const moat = later(say(g, "Teferi's Moat", {}, enters({ choice: 'R' })).g);
    const go = (id: string) => () => {
      const q = settle(moat, {}, (z) => z.pending?.kind === 'declare_attackers');
      return act(q, { type: 'choose', player: 'bob', answer: { kind: 'declare_attackers', attacks: [{ attacker: id, target: player('alice') }] } } as Action);
    };
    refused(go(cap));
    expect(go(wing)().combat).toBeTruthy();

    g = game(['Ayesha Tanaka, Armorer']);
    const [ayesha, blocker] = [field(g, 'Ayesha Tanaka, Armorer'), field(g, 'Giant', 'bob')];
    for (let i = 0; i < 2; i++) field(g, 'Rock', 'bob');
    const hits = () => life(attack(g, [[ayesha, bob]], [[blocker, ayesha]], objects(() => [])), 'bob')[0];
    expect(hits()).toBe(20);
    field(g, 'Rock', 'bob');
    refused(hits);

    g = game(['Boros Battleshaper']);
    field(g, 'Boros Battleshaper');
    const [must, cant] = [field(g, 'Bear'), field(g, 'Giant', 'bob')];
    const both: Kinds = { trigger_targets: { kind: 'trigger_targets', targets: [[obj(must)], [obj(cant)]] } as never };
    refused(() => attack(g, [], [], both));
    // (The Giant isn't there to block with.)
    expect(life(attack(g, [[must, bob]], [[cant, must]], both), 'bob')).toEqual([18]);
    expect(life(attack(g, [[must, bob]], [], both), 'bob')).toEqual([18]);
  });

  it('life: Lich draws, Firemane Angel, Golgari Brownscale, Mohiam, Time to Feed, Time Reaper', () => {
    let g = game(['Lich', free('Balm', 'Instant', 'You gain 3 life.')]);
    mana(g);
    const l = say(g, 'Lich').g;
    expect(life(l, 'alice')).toEqual([0]);
    const n = hand(l);
    const b = say(l, 'Balm').g;
    expect([life(b, 'alice'), hand(b) - n]).toEqual([[0], 3]);
    expect(life(say(g, 'Balm').g, 'alice')).toEqual([23]);

    g = game(['Firemane Angel']);
    const angel = field(g, 'Firemane Angel');
    expect(life(until(later(g, yes), 'alice', 'draw', yes), 'alice')).toEqual([21]);
    expect(life(until(later(dies(g, angel), yes), 'alice', 'draw', yes), 'alice')).toEqual([21]);
    const away = game(['Firemane Angel']);
    give(away, 'alice', 'Firemane Angel', 'exile');
    expect(life(until(later(away, yes), 'alice', 'draw', yes), 'alice')).toEqual([20]);

    g = game(['Golgari Brownscale', free('Dig', 'Sorcery', 'Return target creature card from your graveyard to your hand.'), free('Hoist', 'Instant', "Return target creature to its owner's hand.")]);
    const scale = yard(g, 'Golgari Brownscale');
    expect(life(say(g, 'Dig', aim(scale)).g, 'alice')).toEqual([22]);
    expect(life(say(g, 'Dig', aim(yard(g, 'Bear'))).g, 'alice')).toEqual([20]);
    expect(life(say(g, 'Hoist', aim(field(g, 'Golgari Brownscale'))).g, 'alice')).toEqual([20]);

    g = game(['Mohiam, Imperial Truthsayer']);
    const mohiam = field(g, 'Mohiam, Imperial Truthsayer');
    field(g, 'Tomb');
    const [t1] = onTop(g, 'bob', 'Bear');
    expect(zone(activate(g, mohiam, /Look/, at('bob'), { ...objects(() => []), ...yes }), t1!)).toBe('graveyard');
    const [a1] = onTop(g, 'alice', 'Forest');
    const m = later(g, { ...pay(true), trigger_targets: { kind: 'trigger_targets', targets: [[player('alice'), bob]] } as never });
    expect([zones(m, a1!, t1!), life(m, 'bob')]).toEqual([['exile', 'exile'], [18]]);
    expect([casts(m, t1!, 'bob').length]).toEqual([1]);

    g = game(['Time to Feed']);
    mana(g);
    const [big, small] = [field(g, 'Giant'), field(g, 'Bear', 'bob')];
    const f = say(g, 'Time to Feed', { targets: [[obj(small)], [obj(big)]] }).g;
    expect([zone(f, small), life(f, 'alice')]).toEqual(['graveyard', [23]]);

    g = game(['Time Reaper']);
    const [reaper, gone] = [field(g, 'Time Reaper'), give(g, 'bob', 'Bear', 'exile')];
    const r = attack(g, [[reaper, bob]]);
    expect([zone(r, gone), r.zones.library.bob!.at(-1), life(r, 'alice')]).toEqual(['library', gone, [23]]);
    g.zones.exile.length = 0;
    expect(life(attack(g, [[reaper, bob]]), 'alice')).toEqual([20]);
  });

  it('spells: Nyota Uhura, Meletis Charlatan, Thrull Wizard, Torchling, Sevinne, Rose Noble, Iron Fist, Sentinel’s Mark, Covenant of Minds, Distant Memories', () => {
    let g = game(['Nyota Uhura, Communications', card('Two', 'Sorcery', '{2}', 'You gain 1 life.')]);
    mana(g, 'bob');
    mana(g);
    const u = say(g, 'Nyota Uhura, Communications', {}, enters({ choice: '2' })).g;
    const n = hand(u);
    const cast = (s: GameState, name: string) => settle(act(pass(s, 'alice'), { type: 'cast', player: 'bob', object: give(s, 'bob', name, 'hand') } as Action), {});
    const turn = later(u);
    mana(turn, 'bob');
    void cast;
    const k = hand(turn);
    expect(hand(say(turn, 'Two', {}, {}, 'hand', 'bob').g) - k).toBe(1);
    expect(hand(say(turn, 'Insight', {}, {}, 'hand', 'bob').g) - k).toBe(0);
    void n;

    g = game(['Meletis Charlatan']);
    mana(g, 'bob');
    const wizard = field(g, 'Meletis Charlatan', 'bob');
    let s = held(g, 'Insight');
    const h = hand(s);
    s = activate(s, wizard, /copies it/, aim(spellOn(s)), COPIES, 'bob');
    expect([hand(s) - h, hand(s, 'bob') - hand(g, 'bob')]).toEqual([2, 0]);

    g = game(['Thrull Wizard', card('Gloom', 'Sorcery', '{B}', 'You gain 4 life.')]);
    mana(g, 'bob');
    const thrull = field(g, 'Thrull Wizard', 'bob');
    g.players.alice!.pool.B = 2;
    const w = held(g, 'Gloom');
    const reply = (yes_: boolean) => life(activate(w, thrull, /Counter/, aim(spellOn(w)), pay(yes_), 'bob'), 'alice')[0];
    expect([reply(true), reply(false)]).toEqual([24, 20]);

    g = game(['Torchling']);
    mana(g);
    mana(g, 'bob');
    const [torch, bear] = [field(g, 'Torchling'), field(g, 'Bear', 'bob')];
    const shock = give(g, 'bob', 'Shock', 'hand');
    let q = act(pass(g, 'alice'), { type: 'cast', player: 'bob', object: shock, targets: [[obj(torch)]], autoTap: true } as Action);
    q = pass(q, 'bob');
    const c = activate(q, torch, /Change the target/, aim(spellOn(q)), { ...picks((p) => p.candidates.filter((id) => id === bear)), ...to(obj(bear)), copy_targets: { kind: 'copy_targets', targets: [[obj(bear)]] } as never });
    expect(zones(c, torch, bear)).toEqual(['battlefield', 'graveyard']);

    g = game(['Sevinne, the Chronoclasm', card('Echoing', 'Sorcery', '{0}', 'Draw a card.\nFlashback {0}')]);
    field(g, 'Sevinne, the Chronoclasm');
    const e = (st: GameState, from: string) => { const id = give(st, 'alice', 'Echoing', from as never); const before = hand(st); const out = settle(act(st, { ...casts(st, id)[0]!, autoTap: true } as Action), COPIES); return [hand(out) - before, out] as const; };
    expect(e(g, 'hand')[0]).toBe(0);
    const [first, once] = e(g, 'graveyard');
    expect([first, e(once, 'graveyard')[0]]).toEqual([2, 1]);

    g = game(['Rose Noble', free('Medic', 'Creature — Time Lord Doctor', '', { power: '1', toughness: '1' }), free('Pal', 'Creature — Human', "Doctor's companion", { power: '1', toughness: '1' }), free('Dolt', 'Creature — Human', '', { power: '1', toughness: '1' })]);
    field(g, 'Rose Noble');
    const draws = (name: string) => hand(say(g, name).g) - hand(g);
    const base = draws('Dolt');
    expect([draws('Medic') - base, draws('Pal') - base]).toEqual([1, 1]);

    g = game(['Iron Fist, Living Weapon', free('Pat', 'Instant', 'Target creature gets +0/+1 until end of turn.')]);
    const [fist, victim] = [field(g, 'Iron Fist, Living Weapon'), field(g, 'Bear', 'bob')];
    refused(() => activate(g, fist, /damage/, aim(victim)));
    const p = say(g, 'Pat', aim(fist)).g;
    const ability = legalActions(p, 'alice').find((a) => a.type === 'activate' && a.object === fist)!;
    expect(zone(settle(act(p, { ...ability, targets: [[obj(victim)]] } as Action)), victim)).toBe('graveyard');

    g = game(["Sentinel's Mark"]);
    mana(g);
    const host = field(g, 'Bear');
    expect(has(say(g, "Sentinel's Mark", aim(host)).g, host, 'lifelink')).toBe(true);
    const end = attacking(g, [host]);
    mana(end);
    const marked = say(end, "Sentinel's Mark", aim(host)).g;
    expect([has(marked, host, 'lifelink'), size(marked, host)]).toEqual([false, [3, 4]]);

    g = game(['Covenant of Minds', 'Distant Memories']);
    mana(g);
    const top = onTop(g, 'alice', 'Rock', 'Bear', 'Cat');
    const deal = (yes_: boolean) => { const had = hand(g); const o = say(g, 'Covenant of Minds', at('bob'), { may: { kind: 'may', yes: yes_ } }).g; return [zones(o, ...top), hand(o) - had]; };
    expect(deal(true)).toEqual([['hand', 'hand', 'hand'], 3]);
    expect(deal(false)).toEqual([['graveyard', 'graveyard', 'graveyard'], 5]);
    const want = g.zones.library.alice![5]!;
    const seek = (yes_: boolean) => { const had = hand(g); const o = say(g, 'Distant Memories', {}, { search: { kind: 'search', objects: [want] } as never, may: { kind: 'may', yes: yes_ } }).g; return [zone(o, want), hand(o) - had]; };
    expect(seek(true)).toEqual(['hand', 1]);
    expect(seek(false)).toEqual(['exile', 3]);
  });

  it('entering: Arcbound Wanderer, Voidpouncer, Spike Cannibal, Gilt-Leaf Winnower, Woodcaller Automaton, Yannik, Gruul Spellbreaker, Invasion of Pyrulea, Harry Kim', () => {
    let g = game(['Arcbound Wanderer', free('Golem', 'Artifact Creature — Golem', '', { power: '1', toughness: '1' })]);
    Object.assign(g.players.alice!.pool, { W: 1, U: 1, B: 1, C: 3 });
    const w = say(g, 'Arcbound Wanderer');
    expect(size(w.g, w.id)).toEqual([3, 3]);
    const golem = field(w.g, 'Golem');
    expect(size(dies(w.g, w.id, { ...yes, ...to(obj(golem)) }), golem)).toEqual([4, 4]);

    g = game(['Voidpouncer']);
    mana(g);
    const plain = say(g, 'Voidpouncer');
    const kicked = say(g, 'Voidpouncer', { kicked: 1 });
    expect([size(plain.g, plain.id), has(plain.g, plain.id, 'haste')]).toEqual([[3, 1], false]);
    expect([size(kicked.g, kicked.id), has(kicked.g, kicked.id, 'trample'), has(kicked.g, kicked.id, 'haste')]).toEqual([[5, 3], true, true]);

    g = game(['Spike Cannibal']);
    mana(g);
    const [a, b] = [field(g, 'Bear'), field(g, 'Ogre', 'bob')];
    plus(g, a, 2);
    plus(g, b, 1);
    const s = say(g, 'Spike Cannibal');
    expect([counters(s.g, s.id), counters(s.g, a), counters(s.g, b)]).toEqual([4, 0, 0]);

    g = game(['Gilt-Leaf Winnower', free('Lopsided', 'Creature — Beast', '', { power: '1', toughness: '3' })]);
    mana(g);
    const [odd, even] = [field(g, 'Lopsided', 'bob'), field(g, 'Bear', 'bob')];
    // (Only the one is a target.)
    expect(zones(say(g, 'Gilt-Leaf Winnower', {}, yes).g, odd, even)).toEqual(['graveyard', 'battlefield']);

    g = game(['Woodcaller Automaton']);
    mana(g);
    const forest = field(g, 'Forest');
    g.objects[forest]!.tapped = true;
    const t = say(g, 'Woodcaller Automaton').g;
    expect([size(t, forest), t.objects[forest]!.tapped, has(t, forest, 'haste'), subtypes(t, forest).sort(), chars(t, t.objects[forest]!).types.includes('Land')]).toEqual([[8, 8], false, true, ['Forest', 'Treefolk'], true]);

    g = game(['Yannik, Scavenging Sentinel']);
    mana(g);
    const [giant, cat] = [field(g, 'Giant'), field(g, 'Cat', 'bob')];
    const id = give(g, 'alice', 'Yannik, Scavenging Sentinel', 'hand');
    const y = settle(act(g, { type: 'cast', player: 'alice', object: id, autoTap: true } as Action), { ...no, ...picks((p) => p.candidates.slice(0, 1)), trigger_targets: (p) => (/distribute/.test((p as unknown as { text: string }).text) ? { kind: 'trigger_targets', targets: [[obj(id), obj(cat)]], divide: [3, 2] } : { kind: 'trigger_targets', targets: [[player('alice')]] }) as never });
    expect([zone(y, giant), counters(y, id), counters(y, cat)]).toEqual(['exile', 3, 2]);
    expect(zone(dies(y, id), giant)).toBe('battlefield');

    g = game(['Gruul Spellbreaker', free('Point', 'Instant', 'Target player loses 1 life.')]);
    const ogre = field(g, 'Gruul Spellbreaker');
    expect(has(g, ogre, 'hexproof')).toBe(true);
    const point = give(g, 'bob', 'Point', 'hand');
    const [now, then] = [pass(g, 'alice'), later(g)];
    const targets = (q: GameState) => { try { act(q, { type: 'cast', player: 'bob', object: point, targets: [[player('alice')]] } as Action); return true; } catch { return false; } };
    expect([targets(now), targets(then), has(then, ogre, 'hexproof')]).toEqual([false, true, false]);

    g = game(['Invasion of Pyrulea // Gargantuan Slabhorn']);
    mana(g);
    const scry: Kinds = { scry: (p) => ({ kind: 'scry', top: (p as unknown as { objects: string[] }).objects, bottom: [] }) as never, ...objects(() => []) };
    const reads = (name: string) => { onTop(g, 'alice', name); const had = hand(g); const o = say(g, 'Invasion of Pyrulea // Gargantuan Slabhorn', {}, scry).g; return hand(o) - had; };
    expect([reads('Forest'), reads('Bear'), reads('Invasion of Pyrulea // Gargantuan Slabhorn')]).toEqual([1, 0, 1]);

    g = game(['Ensign Harry Kim, Operations']);
    const kim = field(g, 'Ensign Harry Kim, Operations');
    const after = (name: string) => counters(say(g, name).g, kim);
    mana(g);
    expect([after('Cat'), after('Bear')]).toEqual([0, 1]);
  });

  it('upkeep and end: Chisei, Magmatic Sprinter, Parasitic Implant, Sphere of Annihilation, All Hallow’s Eve, Aethermage’s Touch, Guardian of Forever, Wake to Slaughter', () => {
    let g = game(['Chisei, Heart of Oceans']);
    const [chisei, bear] = [field(g, 'Chisei, Heart of Oceans'), field(g, 'Bear')];
    const up = (s: GameState, r: Kinds) => until(later(s), 'alice', 'draw', r);
    expect(zone(up(g, yes), chisei)).toBe('graveyard');
    plus(g, bear, 1);
    const c = up(g, { ...pay(true), ...picks((p) => p.candidates.slice(0, 1)) });
    expect([zone(c, chisei), counters(c, bear)]).toEqual(['battlefield', 0]);
    expect(zone(up(g, pay(false)), chisei)).toBe('graveyard');

    g = game(['Magmatic Sprinter']);
    const runner = field(g, 'Magmatic Sprinter');
    plus(g, runner, 3, 'oil');
    const r = later(g, pay(true));
    expect([zone(r, runner), counters(r, runner, 'oil')]).toEqual(['battlefield', 1]);
    expect(zone(later(g, pay(false)), runner)).toBe('hand');
    expect(zone(until(until(r, 'alice', 'main1'), 'bob', 'main1', pay(true)), runner)).toBe('hand');

    g = game(['Parasitic Implant']);
    const host = field(g, 'Ogre', 'bob');
    wear(g, 'Parasitic Implant', host);
    const p = up(g, {});
    expect([zone(p, host), tokens(p, 'alice', 'Phyrexian Myr').length]).toEqual(['graveyard', 1]);

    g = game(['Sphere of Annihilation']);
    const sphere = field(g, 'Sphere of Annihilation');
    plus(g, sphere, 2, 'void');
    const [two, five, dead, rock] = [field(g, 'Bear', 'bob'), field(g, 'Giant', 'bob'), yard(g, 'Bear'), yard(g, 'Rock')];
    expect(zones(up(g, {}), sphere, two, dead, five, rock)).toEqual(['exile', 'exile', 'exile', 'battlefield', 'graveyard']);

    g = game(["All Hallow's Eve"]);
    mana(g);
    const [ours, theirs] = [yard(g, 'Bear'), yard(g, 'Ogre', 'bob')];
    const eve = say(g, "All Hallow's Eve");
    expect([zone(eve.g, eve.id), counters(eve.g, eve.id, 'scream')]).toEqual(['exile', 2]);
    const one = mine(eve.g);
    expect([counters(one, eve.id, 'scream'), zone(one, ours)]).toEqual([1, 'graveyard']);
    const done = mine(one);
    expect([zone(done, eve.id), zones(done, ours, theirs), owner(done, ours, theirs)]).toEqual(['graveyard', ['battlefield', 'battlefield'], ['alice', 'bob']]);

    g = game(["Aethermage's Touch"]);
    mana(g);
    const [found] = onTop(g, 'alice', 'Giant', 'Rock', 'Rock', 'Rock');
    const t = say(g, "Aethermage's Touch", {}, { ...yes, ...picks((q) => q.candidates.slice(0, Math.max(1, q.min))) }).g;
    expect([zone(t, found!), zone(later(t), found!)]).toEqual(['battlefield', 'hand']);

    g = game(['The Guardian of Forever']);
    mana(g);
    const [guardian, ogre] = [field(g, 'The Guardian of Forever'), field(g, 'Ogre')];
    const o = activate(g, guardian, /Return that card/, {}, { sacrifice: { kind: 'sacrifice', objects: [ogre] } as never });
    expect([zone(o, ogre), zone(later(o), ogre)]).toEqual(['graveyard', 'battlefield']);

    g = game(['Wake to Slaughter']);
    mana(g);
    const [d1, d2] = [yard(g, 'Bear'), yard(g, 'Giant')];
    const asked: string[] = [];
    const wake = say(g, 'Wake to Slaughter', { targets: [[obj(d1), obj(d2)]] }, objects((q) => { asked.push(q.player); return [d1]; })).g;
    expect([asked, zones(wake, d1, d2), has(wake, d2, 'haste')]).toEqual([['bob'], ['hand', 'battlefield'], true]);
    expect(zone(later(wake), d2)).toBe('exile');
  });

  it('dying and the rest: Cherished Hatchling, Deathpact Angel, Knight of the Holy Nimbus, Ruric Thar, Henry Wu, Corruption of Towashi, Nog, Dathon, Seasinger', () => {
    let g = game(['Cherished Hatchling', free('Rex', 'Creature — Dinosaur', '', { power: '4', toughness: '4' })]);
    const [hatch, prey] = [field(g, 'Cherished Hatchling'), field(g, 'Bear', 'bob')];
    const h = pass(dies(pass(later(g), 'bob'), hatch), 'bob');
    const rex = give(h, 'alice', 'Rex', 'hand');
    expect(casts(h, rex).length).toBe(1);
    const fought = settle(act(h, { ...casts(h, rex)[0]!, autoTap: true } as Action), { ...yes, ...to(obj(prey)) });
    expect([zone(fought, prey), fought.objects[rex]!.damage]).toEqual(['graveyard', 2]);

    g = game(['Deathpact Angel']);
    const angel = field(g, 'Deathpact Angel');
    const d = dies(g, angel);
    const [cleric] = tokens(d, 'alice', 'Cleric');
    d.objects[cleric!]!.sick = false;
    mana(d);
    expect([colors(d, cleric!).sort(), zone(activate(d, cleric!, /Return a card named/), angel)]).toEqual([['B', 'W'], 'battlefield']);

    g = game(['Knight of the Holy Nimbus', free('Slaughter', 'Instant', "Destroy target creature. It can't be regenerated.")]);
    const knight = field(g, 'Knight of the Holy Nimbus');
    const k = dies(g, knight);
    expect([zone(k, knight), k.objects[knight]!.tapped, zone(dies(k, knight), knight)]).toEqual(['battlefield', true, 'battlefield']);
    expect(zone(say(g, 'Slaughter', aim(knight)).g, knight)).toBe('graveyard');
    mana(g, 'bob');
    const spoiled = activate(pass(g, 'alice'), knight, /can't be regenerated/, {}, {}, 'bob');
    expect(zone(dies(spoiled, knight), knight)).toBe('graveyard');

    g = game(['Ruric Thar, Magecrusher']);
    const thar = field(g, 'Ruric Thar, Magecrusher');
    expect([has(g, thar, 'hexproof'), has(attack(g, [[thar, bob]]), thar, 'hexproof')]).toEqual([true, false]);

    g = game(['Henry Wu, InGen Geneticist', free('Aide', 'Creature — Human', '', { power: '1', toughness: '1' })]);
    field(g, 'Henry Wu, InGen Geneticist');
    const [ogre, bear] = [field(g, 'Ogre'), field(g, 'Bear')];
    const wu = (food: string) => { const had = hand(g); const s = say(g, 'Aide', {}, { ...yes, ...picks(() => [food]), sacrifice: { kind: 'sacrifice', objects: [food] } as never }).g; return [zone(s, food), hand(s) - had, tokens(s, 'alice', 'Treasure').length]; };
    expect([wu(ogre), wu(bear)]).toEqual([['graveyard', 1, 1], ['graveyard', 1, 0]]);

    g = game(['Corruption of Towashi']);
    mana(g);
    const n = hand(g);
    const t = say(g, 'Corruption of Towashi').g;
    const [egg] = tokens(t, 'alice', 'Incubator');
    const x = settle(act(t, legalActions(t, 'alice').find((a) => a.type === 'activate' && a.object === egg)! as Action), yes);
    expect([hand(x) - n, size(x, egg!)]).toEqual([1, [4, 4]]);

    g = game(['Nog, Ambitious Cadet']);
    mana(g);
    const nog = field(g, 'Nog, Ambitious Cadet');
    let s = activate(g, nog, /Ferengi Scout/);
    expect([size(s, nog), subtypes(s, nog)]).toEqual([[3, 4], ['Ferengi', 'Scout']]);
    s = activate(s, nog, /Ferengi Officer/);
    const land = yard(s, 'Forest');
    expect([subtypes(s, nog), casts(s, land).length]).toEqual([['Ferengi', 'Officer'], 1]);

    g = game(['Dathon, His Heart Open']);
    mana(g);
    const [dathon, shrine] = [field(g, 'Dathon, His Heart Open'), field(g, 'Shrine')];
    plus(g, shrine, 2, 'verse');
    expect(counters(activate(g, dathon, /Choose a counter/, aim(shrine)), shrine, 'verse')).toBe(3);

    g = game(['Seasinger']);
    const singer = field(g, 'Seasinger');
    field(g, 'Island');
    const prize = field(g, 'Giant', 'bob');
    refused(() => activate(g, singer, /Gain control/, aim(prize)));
    field(g, 'Island', 'bob');
    const got = activate(g, singer, /Gain control/, aim(prize));
    expect([owner(got, prize), owner(dies(got, singer), prize)]).toEqual([['alice'], ['bob']]);
  });

  it('counted and paid: Resolute Veggiesaur, Space Family Goblinson, Veteran Survivor, Waiting in the Weeds, Nimble Hobbit, Nature’s Blessing, Winterthorn Blessing, Goblin Tinkerer, Cautery Sliver, Hemlock Vial, Food Fight, Inspire Awe', () => {
    const DIE = free('Tumble', 'Sorcery', 'Roll a d6.');
    let g = game(['Resolute Veggiesaur', 'The Space Family Goblinson', DIE]);
    const [dino, family] = [field(g, 'Resolute Veggiesaur'), field(g, 'The Space Family Goblinson')];
    const seen: [number, boolean][] = [];
    for (let i = 0; i < 4; i++) {
      g = say(g, 'Tumble').g;
      seen.push([counters(g, dino), has(g, family, 'trample')]);
    }
    expect(seen).toEqual([[0, false], [0, false], [1, true], [1, true]]);
    expect(has(later(g), family, 'trample')).toBe(false);

    g = game(['Veteran Survivor']);
    const vet = field(g, 'Veteran Survivor');
    g.objects[vet]!.tapped = true;
    let v = g;
    for (let i = 0; i < 3; i++) {
      const dead = yard(v, 'Bear', 'bob');
      v.objects[vet]!.tapped = true;
      v = until(v, 'alice', 'end', to(obj(dead)));
      if (i < 2) { expect(size(v, vet)).toEqual([2, 1]); v = mine(v); }
    }
    expect([size(v, vet), has(v, vet, 'hexproof')]).toEqual([[5, 4], true]);

    g = game(['Waiting in the Weeds']);
    mana(g);
    for (let i = 0; i < 2; i++) field(g, 'Forest');
    field(g, 'Forest', 'bob');
    const tapped = field(g, 'Forest', 'bob');
    g.objects[tapped]!.tapped = true;
    const c = say(g, 'Waiting in the Weeds').g;
    expect([tokens(c, 'alice', 'Cat').length, tokens(c, 'bob', 'Cat').length]).toEqual([2, 1]);

    g = game(['Nimble Hobbit', free('Snack', 'Artifact — Food')]);
    const [hobbit, guard] = [field(g, 'Nimble Hobbit'), field(g, 'Bear', 'bob')];
    for (let i = 0; i < 3; i++) field(g, 'Tomb');
    expect(attacking(g, [hobbit], { ...no, ...pay(false) }).objects[guard]!.tapped).toBe(false);
    const snack = field(g, 'Snack');
    const eaten = attacking(g, [hobbit], { ...yes, ...firsts });
    expect([zone(eaten, snack), eaten.objects[guard]!.tapped]).toEqual(['graveyard', true]);

    g = game(["Nature's Blessing"]);
    mana(g);
    const [bless, bear] = [field(g, "Nature's Blessing"), field(g, 'Bear')];
    const b = (k: number) => activate(g, bless, /Discard a card/, aim(bear), { ...firsts, ...option((p) => p.options[k]!) });
    expect([size(b(0), bear), has(b(1), bear, 'banding'), has(later(b(2)), bear, 'first_strike'), has(b(3), bear, 'trample')]).toEqual([[3, 3], true, true, true]);

    g = game(['Winterthorn Blessing']);
    mana(g);
    const [ours, theirs] = [field(g, 'Bear'), field(g, 'Ogre', 'bob')];
    const w = say(g, 'Winterthorn Blessing', { targets: [[obj(ours)], [obj(theirs)]] }).g;
    expect([size(w, ours), w.objects[theirs]!.tapped, later(w).objects[theirs]!.tapped]).toEqual([[3, 3], true, true]);

    g = game(['Goblin Tinkerer']);
    mana(g);
    const [tinker, rock] = [field(g, 'Goblin Tinkerer'), field(g, 'Rock', 'bob')];
    expect(zones(activate(g, tinker, /Destroy target artifact/, aim(rock)), rock, tinker)).toEqual(['graveyard', 'graveyard']);
    expect(zone(activate(g, tinker, /Destroy target artifact/, aim(field(g, 'Sol Ring', 'bob'))), tinker)).toBe('battlefield');

    g = game(['Swallow Whole']);
    mana(g);
    const [helper, meal] = [field(g, 'Bear'), field(g, 'Giant', 'bob')];
    refused(() => say(g, 'Swallow Whole', aim(meal)));
    g.objects[meal]!.tapped = true;
    const fed = say(g, 'Swallow Whole', { ...aim(meal), costs: { crew: [helper] } }).g;
    expect([zone(fed, meal), counters(fed, helper), fed.objects[helper]!.tapped]).toEqual(['exile', 1, true]);

    g = game(['Cautery Sliver', free('Zap', 'Instant', 'Zap deals 2 damage to any target.')]);
    mana(g);
    const [s1, s2, beast] = [field(g, 'Cautery Sliver'), field(g, 'Cautery Sliver'), field(g, 'Bear')];
    // (The second of the abilities it has from itself.)
    const shield = (more: object) => settle(act(g, { ...legalActions(g, 'alice').filter((a) => a.type === 'activate' && a.object === s1)[1]!, ...more } as Action));
    refused(() => shield(aim(beast)));
    expect(zone(say(shield(aim(s2)), 'Zap', aim(s2)).g, s2)).toBe('battlefield');
    expect(life(say(shield(at('alice')), 'Zap', at('alice')).g, 'alice')).toEqual([19]);

    g = game(['Hemlock Vial', free('Blade', 'Artifact — Equipment', 'Equip {0}')]);
    mana(g);
    const vial = field(g, 'Hemlock Vial');
    const [armed, bare] = [field(g, 'Bear'), field(g, 'Ogre')];
    const blade = wear(g, 'Blade', armed);
    const p = activate(g, vial, /deathtouch/);
    expect([armed, bare, blade].map((id) => has(p, id, 'deathtouch'))).toEqual([true, false, true]);

    g = game(['Food Fight']);
    mana(g);
    field(g, 'Food Fight');
    field(g, 'Food Fight');
    const food = field(g, 'Rock');
    const throwing = legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === food)!;
    expect(life(settle(act(g, { ...throwing, targets: [[bob]] } as Action)), 'bob')).toEqual([17]);

    g = game(['Inspire Awe', free('Idol', 'Enchantment Creature — Spirit', '', { power: '1', toughness: '1' }), free('Halo', 'Enchantment — Aura', 'Enchant creature')]);
    mana(g);
    const [idol, haloed, none] = [field(g, 'Idol'), field(g, 'Bear'), field(g, 'Giant')];
    wear(g, 'Halo', haloed);
    const quiet: Kinds = { scry: (q) => ({ kind: 'scry', top: (q as unknown as { objects: string[] }).objects, bottom: [] }) as never };
    expect(life(attack(say(g, 'Inspire Awe', {}, quiet).g, [[idol, bob], [haloed, bob], [none, bob]]), 'bob')).toEqual([17]);

    g = game(['Woolly Razorback', 'Torrent Elemental', 'Valley Rannet', 'Jhessian Zombies']);
    mana(g);
    const boar = field(g, 'Woolly Razorback', 'bob');
    plus(g, boar, 1, 'ice');
    const [attacker, second] = [field(g, 'Giant'), field(g, 'Giant')];
    // Blocking takes the last counter off: it deals its damage.
    expect(zone(attack(g, [[attacker, bob]], [[boar, attacker]]), attacker)).toBe('graveyard');
    plus(g, boar, 2, 'ice');
    expect([zone(attack(g, [[second, bob]], [[boar, second]]), second), has(g, boar, 'defender')]).toEqual(['battlefield', true]);
    const torrent = give(g, 'alice', 'Torrent Elemental', 'exile');
    const back = settle(act(g, legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === torrent)! as Action));
    expect([zone(back, torrent), back.objects[torrent]!.tapped]).toEqual(['battlefield', true]);
    const cycles = (name: string) => { const id = give(g, 'alice', name, 'hand'); return legalActions(g, 'alice').filter((a) => a.type === 'activate' && a.object === id).length; };
    expect([cycles('Valley Rannet'), cycles('Jhessian Zombies')]).toEqual([2, 2]);
  });
});
