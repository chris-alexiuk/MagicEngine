import { describe, expect, it } from 'vitest';
import { chars, legalActions, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { settle } from './cedh.js';
import { onTop, tokens, yes, zone, type Kinds } from './printed.js';
import { activate, aim, at, attack, card, chapter, counters, dies, enters, firsts, game, has, obj, objects, option, owner, refused, say, zones, type P } from './saying.js';
import { calm, field, hand, life, mana, pay, player, size, to, until, wear } from './scenes.js';

const free = (name: string, type: string, text = '', more: object = {}) => card(name, type, '{0}', text, more);
const picks = (f: (p: P, g: GameState) => string[]) => objects((p, g) => (p.candidates.length ? f(p, g) : []));
const first = picks((p) => p.candidates.slice(0, Math.max(1, p.min)));
const every = picks((p) => p.candidates.slice(0, p.max));
const none = objects(() => []);
const casts = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a) => (a.type === 'cast' || a.type === 'play_land') && a.object === id);
const uses = (g: GameState, id: string, who = 'alice') => legalActions(g, who).filter((a) => a.type === 'activate' && a.object === id);
const later = (g: GameState, replies: Kinds = {}) => until(g, 'bob', 'main1', replies);
const mine = (g: GameState, replies: Kinds = {}) => until(later(g, replies), 'alice', 'main1', replies);
const upkeep = (g: GameState, replies: Kinds = {}) => until(later(g, replies), 'alice', 'draw', replies);
const no: Kinds = { may: { kind: 'may', yes: false } };
const bob = player('bob');
const now = (g: GameState, id: string) => chars(g, g.objects[id]!);
const yard = (g: GameState, name: string, who = 'alice') => give(g, who, name, 'graveyard');
const pass = (g: GameState, who = g.priority!) => act(g, { type: 'pass', player: who } as Action);
const plus = (g: GameState, id: string, n: number, kind = '+1/+1') => void (g.objects[id]!.counters[kind] = n);
const declare = (g: GameState, ids: string[], replies: Kinds = {}, target = bob) => {
  const s = settle(g, replies, (x) => x.pending?.kind === 'declare_attackers');
  return act(s, { type: 'choose', player: s.pending!.player, answer: { kind: 'declare_attackers', attacks: ids.map((attacker) => ({ attacker, target })) } } as Action);
};
const attacking = (g: GameState, ids: string[], replies: Kinds = {}) => settle(declare(g, ids, replies), replies, (x) => !x.pending && !x.stack.length);
const beast = (name: string, type: string, cost = '{0}', more: object = {}) => card(name, `Creature — ${type}`, cost, '', { power: '2', toughness: '2', ...more });
/** A target the opponent chooses: who was asked is noted. */
const theirs = (asked: string[], id: string | null): Kinds => ({
  trigger_targets: (p) => {
    asked.push(p.player as string);
    return { kind: 'trigger_targets', targets: [[id ? obj(id) : bob]] } as never;
  },
});

/** What rim.ts left of the entries 1401 to 1700 of the list by how much cards are played (grammar/edge.ts). */
describe('a target of an opponent’s choice (CR 601.2c)', () => {
  it('Evangelize, Preacher: theirs to choose, among what they control', () => {
    const g = game(['Evangelize', 'Preacher']);
    mana(g);
    const [big, small, own] = [field(g, 'Giant', 'bob'), field(g, 'Bear', 'bob'), field(g, 'Ogre')];
    const asked: string[] = [];
    const e = say(g, 'Evangelize', at('bob'), theirs(asked, small)).g;
    expect([asked, owner(e, big, small, own)]).toEqual([['bob'], ['bob', 'alice', 'alice']]);
    refused(() => say(g, 'Evangelize', aim(big)));
    refused(() => say(g, 'Evangelize', at('bob'), theirs([], own)));

    const preacher = field(g, 'Preacher');
    const p = activate(g, preacher, /gain control/, at('bob'), theirs([], small));
    expect(owner(p, small)).toEqual(['alice']);
    expect(owner(mine(p, { keep_tapped: { kind: 'keep_tapped', objects: [preacher] } as never }), small)).toEqual(['alice']);
    expect(owner(mine(p, { keep_tapped: { kind: 'keep_tapped', objects: [] } as never }), small)).toEqual(['bob']);
  });

  it('with one there to choose nothing is asked, and with none it can’t be cast', () => {
    const g = game(['Evangelize']);
    mana(g);
    const id = give(g, 'alice', 'Evangelize', 'hand');
    field(g, 'Bear');
    refused(() => act(g, { type: 'cast', player: 'alice', object: id, targets: [[bob]], autoTap: true } as Action));
    const only = field(g, 'Bear', 'bob');
    expect(owner(say(g, 'Evangelize', at('bob')).g, only)).toEqual(['alice']);
  });

  it('whom to ask is chosen first; it is a target once chosen, and no sooner (hexproof, a trigger of becoming one)', () => {
    const g = game(['Evangelize', free('Shy', 'Creature — Bird', 'When this creature becomes the target of a spell or ability, sacrifice it.', { power: '1', toughness: '1' }), free('Slick', 'Creature — Frog', 'Hexproof', { power: '1', toughness: '1' })], { players: 3 });
    mana(g);
    const [shy, hers] = [field(g, 'Shy', 'bob'), field(g, 'Bear', 'carol')];
    field(g, 'Slick', 'bob');
    const s = say(g, 'Evangelize', at('carol'));
    expect(owner(s.g, shy, hers)).toEqual(['bob', 'alice']);
    // Of Bob's two only one can be a target.
    expect(zone(say(g, 'Evangelize', at('bob')).g, shy)).toBe('graveyard');
  });

  it('Arena, Magus of the Arena, Cuombajj Witches, Diaochan, Volcanic Offering: yours and theirs', () => {
    let g = game(['Arena', 'Magus of the Arena']);
    mana(g);
    for (const name of ['Arena', 'Magus of the Arena']) {
      const h = structuredClone(g);
      const [pit, ours, big, small] = [field(h, name), field(h, 'Ogre'), field(h, 'Giant', 'bob'), field(h, 'Bear', 'bob')];
      const f = activate(h, pit, /fight/, { targets: [[obj(ours)], [bob]] }, theirs([], big));
      expect([name, zones(f, ours, big, small), f.objects[big]!.tapped, f.objects[big]!.damage]).toEqual([name, ['graveyard', 'battlefield', 'battlefield'], true, 3]);
    }

    g = game(['Cuombajj Witches', 'Diaochan, Artful Beauty', 'Volcanic Offering', free('Cave', 'Land'), free('Den', 'Land')]);
    mana(g);
    const [witches, cat] = [field(g, 'Cuombajj Witches'), field(g, 'Cat', 'bob')];
    const w = activate(g, witches, /1 damage/, { targets: [[obj(cat)], [bob]] }, { trigger_targets: { kind: 'trigger_targets', targets: [[player('alice')]] } as never });
    expect([zone(w, cat), life(w, 'alice', 'bob')]).toEqual(['graveyard', [19, 20]]);

    const [dancer, giant, bear] = [field(g, 'Diaochan, Artful Beauty'), field(g, 'Giant', 'bob'), field(g, 'Bear')];
    const d = activate(g, dancer, /Destroy/, { targets: [[obj(giant)], [bob]] }, theirs([], bear));
    expect(zones(d, dancer, giant, bear)).toEqual(['battlefield', 'graveyard', 'graveyard']);

    const [cave, den, ogre] = [field(g, 'Cave', 'bob'), field(g, 'Den', 'bob'), field(g, 'Ogre', 'bob')];
    const asked: string[] = [];
    const v = say(g, 'Volcanic Offering', { targets: [[obj(cave)], [bob], [obj(giant)], [bob]] }, {
      trigger_targets: (p) => (asked.push((p as unknown as { text: string }).text), { kind: 'trigger_targets', targets: [[obj(asked.length === 1 ? den : ogre)]] } as never),
    }).g;
    expect([asked.length, zones(v, cave, den, giant, ogre, cat)]).toEqual([2, ['graveyard', 'graveyard', 'graveyard', 'graveyard', 'battlefield']]);
  });

  it('Mausoleum Turnkey, Karplusan Minotaur, Nova Pentacle, Echo Chamber', () => {
    let g = game(['Mausoleum Turnkey']);
    mana(g);
    const [a, b] = [yard(g, 'Giant'), yard(g, 'Cat')];
    const asked: string[] = [];
    expect([zones(say(g, 'Mausoleum Turnkey', {}, theirs(asked, b)).g, a, b), asked]).toEqual([['graveyard', 'hand'], ['bob']]);

    g = game(['Nova Pentacle', free('Pinger', 'Artifact', '{0}: Pinger deals 2 damage to any target.')]);
    mana(g);
    const [star, pinger, victim, other] = [field(g, 'Nova Pentacle'), field(g, 'Pinger'), field(g, 'Giant'), field(g, 'Bear')];
    const n = activate(g, star, /source of your choice/, at('bob'), { ...theirs([], victim), ...picks(() => [pinger]) });
    const once = activate(n, pinger, /2 damage/, { targets: [[player('alice')]] });
    const twice = activate(once, pinger, /2 damage/, { targets: [[player('alice')]] });
    expect([life(once, 'alice'), once.objects[victim]!.damage, once.objects[other]!.damage, life(twice, 'alice')]).toEqual([[20], 2, 0, [18]]);

    g = game(['Echo Chamber']);
    mana(g);
    const [room, big, small] = [field(g, 'Echo Chamber'), field(g, 'Giant', 'bob'), field(g, 'Bear', 'bob')];
    const c = activate(g, room, /copy/, at('bob'), theirs([], small));
    void big;
    const [twin] = tokens(c, 'alice', 'Bear');
    expect([size(c, twin!), has(c, twin!, 'haste'), zone(later(c), twin!)]).toEqual([[2, 2], true, undefined]);

    g = game(['Karplusan Minotaur']);
    const bull = field(g, 'Karplusan Minotaur');
    plus(g, bull, 1, 'age');
    let won = 0;
    const flipped = upkeep(g, { ...yes, trigger_targets: (p) => (won += p.player === 'alice' ? 1 : 0, { kind: 'trigger_targets', targets: [[p.player === 'alice' ? bob : player('alice')]] } as never) });
    expect([zone(flipped, bull), counters(flipped, bull, 'age'), 40 - life(flipped, 'alice')[0]! - life(flipped, 'bob')[0]!, 20 - life(flipped, 'bob')[0]!]).toEqual(['battlefield', 2, 2, won]);
    expect(zone(upkeep(g, no), bull)).toBe('graveyard');
  });
});

describe('the rest of entries 1401 to 1700', () => {
  it('once and no more: Acrobatic Cheerleader; the second spell: Codespell Cleric', () => {
    let g = game(['Acrobatic Cheerleader']);
    const cheer = field(g, 'Acrobatic Cheerleader');
    const flies = (x0: GameState) => { const x = structuredClone(x0); x.objects[cheer]!.tapped = true; return until(x, 'alice', 'end'); };
    const once = flies(g);
    expect(counters(once, cheer, 'flying')).toBe(1);
    expect(counters(flies(mine(once)), cheer, 'flying')).toBe(1);
    expect(counters(until(g, 'alice', 'end'), cheer, 'flying')).toBe(0);

    g = game(['Codespell Cleric']);
    mana(g);
    const bear = field(g, 'Bear');
    expect(counters(say(g, 'Codespell Cleric', {}, to(obj(bear))).g, bear)).toBe(0);
    const two = say(g, 'Insight').g;
    expect(counters(say(two, 'Codespell Cleric', {}, to(obj(bear))).g, bear)).toBe(1);
    expect(counters(say(say(two, 'Insight').g, 'Codespell Cleric', {}, to(obj(bear))).g, bear)).toBe(0);
  });

  it('libraries and hands: B’Elanna Torres, Bamboozle, Kianne, Stronghold Gambit, Swindler’s Scheme, Void, Tezzeret', () => {
    let g = game(["B'Elanna Torres, Scrapper"]);
    mana(g);
    const torres = field(g, "B'Elanna Torres, Scrapper");
    const look = (name: string, replies: Kinds = {}) => {
      onTop(g, 'alice', 'Cat', 'Cat', name);
      const n = hand(g);
      const s = activate(g, torres, /Surveil/, {}, { surveil: (p) => ({ kind: 'surveil', top: [], graveyard: (p as unknown as { objects: string[] }).objects }) as never, ...yes, ...replies });
      return [hand(s) - n, counters(s, torres)];
    };
    expect([look('Rock'), look('Bear'), look('Rock', no)]).toEqual([[1, 0], [0, 2], [0, 2]]);

    g = game(['Bamboozle']);
    mana(g);
    const four = onTop(g, 'bob', 'Bear', 'Rock', 'Cat', 'Ogre');
    const seen: string[] = [];
    const bam = say(g, 'Bamboozle', at('bob'), { ...objects((p) => (seen.push(p.player), p.candidates.filter((id) => id === four[1] || id === four[3]).length === 2 ? [four[1]!, four[3]!] : p.candidates)) }).g;
    expect([seen[0], zones(bam, ...four), bam.zones.library.bob!.slice(0, 2).sort()]).toEqual(['alice', ['library', 'graveyard', 'library', 'graveyard'], [four[0]!, four[2]!].sort()]);

    g = game(['Kianne, Dean of Substance // Imbraham, Dean of Theory']);
    mana(g);
    const dean = field(g, 'Kianne, Dean of Substance // Imbraham, Dean of Theory');
    g.objects[dean]!.face = 1;
    const top = onTop(g, 'alice', 'Bear', 'Ogre', 'Cat');
    const st = activate(g, dean, /Exile the top X/, { x: 2 }, picks((p) => (p.candidates.includes(top[1]!) ? [top[1]!] : [])));
    expect([zones(st, ...top), counters(st, top[0]!, 'study')]).toEqual([['exile', 'hand', 'library'], 1]);

    g = game(['Stronghold Gambit'], { players: 3 });
    mana(g);
    for (const p of ['alice', 'bob', 'carol']) g.zones.hand[p]!.length = 0;
    const [ogre, bear, rock] = [give(g, 'alice', 'Ogre', 'hand'), give(g, 'bob', 'Bear', 'hand'), give(g, 'carol', 'Rock', 'hand')];
    expect(zones(say(g, 'Stronghold Gambit', {}, first).g, ogre, bear, rock)).toEqual(['hand', 'battlefield', 'hand']);

    g = game(["Swindler's Scheme"]);
    field(g, "Swindler's Scheme");
    const turn = later(g);
    mana(turn, 'bob');
    const scheme = (name: string, replies: Kinds) => {
      const [id] = onTop(turn, 'alice', name);
      const s = say(turn, 'Bear', {}, { ...yes, ...replies }, 'hand', 'bob');
      return [zone(s.g, s.id), zone(s.g, id!), s.g.objects[id!]!.controller];
    };
    const cast: Kinds = { cast_free: { kind: 'cast_free', cast: true } as never };
    expect([scheme('Cat', cast), scheme('Rock', cast)]).toEqual([['graveyard', 'battlefield', 'bob'], ['battlefield', 'library', 'alice']]);

    g = game(['Void']);
    mana(g);
    g.zones.hand.bob!.length = 0;
    const [two, wall, land] = [give(g, 'bob', 'Bear', 'hand'), give(g, 'bob', 'Ogre', 'hand'), give(g, 'bob', 'Forest', 'hand')];
    const [mineB, theirsB, big] = [field(g, 'Bear'), field(g, 'Rock', 'bob'), field(g, 'Giant', 'bob')];
    const v = (n: number) => say(g, 'Void', at('bob'), { ...none, ...option(() => String(n)) }).g;
    expect([zones(v(2), two, wall, land), zones(v(2), mineB, theirsB, big)]).toEqual([['graveyard', 'hand', 'hand'], ['graveyard', 'graveyard', 'battlefield']]);
    expect(zones(v(0), land)).toEqual(['hand']);

    g = game(['Tezzeret, Cruel Machinist']);
    const tez = field(g, 'Tezzeret, Cruel Machinist');
    g.objects[tez]!.counters.loyalty = 8;
    g.zones.hand.alice!.length = 0;
    const cards = ['Forest', 'Shock', 'Bear'].map((n) => give(g, 'alice', n, 'hand'));
    const t = activate(g, tez, /face down/, {}, picks(() => cards.slice(0, 2)));
    expect([zones(t, ...cards), cards.slice(0, 2).map((id) => [size(t, id), now(t, id).types.sort()])]).toEqual([['battlefield', 'battlefield', 'hand'], [[[5, 5], ['Artifact', 'Creature']], [[5, 5], ['Artifact', 'Creature']]]]);
  });

  it('Hollow Specter: as many cards as were paid for, and one of them goes', () => {
    const g = game(['Hollow Specter']);
    const specter = field(g, 'Hollow Specter');
    for (let i = 0; i < 3; i++) field(g, 'Forest');
    g.zones.hand.bob!.length = 0;
    const held = ['Bear', 'Ogre', 'Cat'].map((n) => give(g, 'bob', n, 'hand'));
    const who: string[] = [];
    const s = attack(g, [[specter, bob]], [], { pay: { kind: 'pay', pay: true, x: 2 }, ...picks((p) => (who.push(p.player), p.player === 'bob' ? held.slice(0, 2) : (expect(p.candidates).toEqual(held.slice(0, 2)), [held[1]!]))) });
    expect([who, zones(s, ...held)]).toEqual([['bob', 'alice'], ['hand', 'graveyard', 'hand']]);
  });

  it('attacking when told to: Maddening Imp, Nettling Imp, Norritt', () => {
    const g = game(['Maddening Imp', 'Nettling Imp', 'Norritt', free('Rampart', 'Creature — Wall', '', { power: '1', toughness: '4' })]);
    const [mad, nettle, imp] = [field(g, 'Maddening Imp'), field(g, 'Nettling Imp'), field(g, 'Norritt')];
    const [bear, ogre, wall] = [field(g, 'Bear', 'bob'), field(g, 'Ogre', 'bob'), field(g, 'Rampart', 'bob')];
    expect([uses(g, mad).length, uses(g, nettle).length]).toEqual([0, 0]);
    const turn = pass(later(g), 'bob');
    // Tapped, they can't, and pay for it.
    turn.objects[ogre]!.tapped = true;
    const all = activate(turn, mad, /Non-Wall/);
    const went = until(settle(declare(all, [bear], {}, player('alice')), calm, (x) => x.step === 'main2'), 'alice', 'upkeep');
    expect(zones(went, bear, ogre, wall)).toEqual(['battlefield', 'graveyard', 'battlefield']);
    for (const [id, target, dies_] of [[nettle, ogre, true], [imp, ogre, true], [nettle, bear, false]] as const) {
      const one = activate(turn, id, /non-Wall/, aim(target));
      const then = until(settle(declare(one, target === bear ? [bear] : [], {}, player('alice')), calm, (x) => x.step === 'main2'), 'alice', 'upkeep');
      expect(zone(then, target)).toBe(dies_ ? 'graveyard' : 'battlefield');
    }
    refused(() => activate(turn, nettle, /non-Wall/, aim(wall)));
    // One that came this turn can't be chosen.
    turn.objects[bear]!.sick = true;
    refused(() => activate(turn, nettle, /non-Wall/, aim(bear)));
  });

  it('combat: Defiant Vanguard, Gaze of the Gorgon, Gaze of Pain, Glyph of Life, Mob Mentality, The Wrath of Khan', () => {
    let g = game(['Defiant Vanguard']);
    const [guard, giant, bear] = [field(g, 'Defiant Vanguard', 'bob'), field(g, 'Giant'), field(g, 'Bear')];
    expect(zones(until(attack(g, [[giant, bob], [bear, bob]], [[guard, giant]]), 'alice', 'main2'), guard, giant, bear)).toEqual(['graveyard', 'graveyard', 'battlefield']);

    g = game(['Gaze of the Gorgon']);
    const [cat, big, other] = [field(g, 'Cat'), field(g, 'Giant', 'bob'), field(g, 'Giant', 'bob')];
    mana(g);
    const gaze = say(g, 'Gaze of the Gorgon', aim(cat)).g;
    const fought = until(attack(gaze, [[cat, bob]], [[big, cat]]), 'alice', 'main2');
    expect(zones(fought, cat, big, other)).toEqual(['battlefield', 'graveyard', 'battlefield']);
    // Said after combat, there is no end of combat to wait for this turn.
    const late = until(g, 'alice', 'main2');
    mana(late);
    expect(zone(mine(say(late, 'Gaze of the Gorgon', aim(cat)).g), big)).toBe('battlefield');

    g = game(['Gaze of Pain']);
    mana(g);
    const [a, prey] = [field(g, 'Ogre'), field(g, 'Bear', 'bob')];
    const pain = say(g, 'Gaze of Pain').g;
    expect([life(attack(pain, [[a, bob]], [], { ...to(obj(prey)), ...yes }), 'bob'), zone(attack(pain, [[a, bob]], [], { ...to(obj(prey)), ...yes }), prey)]).toEqual([[20], 'graveyard']);
    expect(life(attack(pain, [[a, bob]], [], { ...to(obj(prey)), ...no }), 'bob')).toEqual([17]);

    g = game(['Glyph of Life', free('Rampart', 'Creature — Wall', '', { power: '0', toughness: '9' })]);
    const [wall, brute] = [field(g, 'Rampart', 'bob'), field(g, 'Giant')];
    const s = pass(attacking(g, [brute]), 'alice');
    mana(s, 'bob');
    const glyph = say(s, 'Glyph of Life', aim(wall), {}, 'hand', 'bob').g;
    const hit = settle(glyph, { declare_blockers: { kind: 'declare_blockers', blocks: [{ blocker: wall, attacker: brute }] } }, (x) => x.step === 'main2');
    expect(life(hit, 'bob')).toEqual([25]);

    g = game(['Mob Mentality', free('Rampart', 'Creature — Wall', '', { power: '0', toughness: '9' })]);
    const [x, y] = [field(g, 'Bear'), field(g, 'Cat')];
    field(g, 'Rampart');
    wear(g, 'Mob Mentality', x);
    expect([has(g, x, 'trample'), life(attack(g, [[x, bob], [y, bob]]), 'bob'), life(attack(g, [[x, bob]]), 'bob')]).toEqual([true, [15], [18]]);

    g = game(['The Wrath of Khan']);
    const five = field(g, 'Giant', 'bob');
    g.objects[five]!.tapped = true;
    const khan = chapter(g, 'The Wrath of Khan', 1, to(obj(five))).g;
    expect([owner(khan, five), khan.objects[five]!.damage]).toEqual([['bob'], 4]);
    const fight = settle(khan, {}, (z) => z.pending?.kind === 'declare_attackers');
    expect([owner(fight, five), fight.objects[five]!.tapped, has(fight, five, 'haste'), owner(later(fight, calm), five)]).toEqual([['alice'], false, true, ['bob']]);
  });

  it('damage: Bronze Horse, Grisly Sigil, Mythos of Vadrok, Rocket Launcher, Tsabo’s Assassin, Die Young, Eliminate the Impossible', () => {
    let g = game(['Bronze Horse', free('Zap', 'Instant', 'Zap deals 2 damage to target creature.'), free('Storm', 'Sorcery', 'Storm deals 2 damage to each creature.')]);
    const horse = field(g, 'Bronze Horse');
    expect(say(g, 'Zap', aim(horse)).g.objects[horse]!.damage).toBe(2);
    field(g, 'Giant');
    expect([say(g, 'Zap', aim(horse)).g.objects[horse]!.damage, say(g, 'Storm').g.objects[horse]!.damage]).toEqual([0, 2]);

    g = game(['Grisly Sigil', free('Zap', 'Instant', 'Zap deals 1 damage to target creature.')]);
    mana(g);
    const big = field(g, 'Giant', 'bob');
    const sigil = (x: GameState) => { const s = say(x, 'Grisly Sigil', aim(big)).g; return [s.objects[big]!.damage, life(s, 'alice')[0]]; };
    expect([sigil(g), sigil(say(g, 'Zap', aim(big)).g)]).toEqual([[1, 21], [4, 23]]);
    // (Combat damage is something else.)
    const cat = field(g, 'Cat');
    const fought = attack(g, [[cat, bob]], [[big, cat]]);
    mana(fought);
    expect(sigil(until(fought, 'alice', 'main2'))).toEqual([2, 21]);

    g = game(['Mythos of Vadrok', free('Bowl', 'Artifact', '{0}: You gain 1 life.')]);
    const [ogre, giant] = [field(g, 'Ogre', 'bob'), field(g, 'Giant', 'bob')];
    const shot = { targets: [[obj(ogre), obj(giant)]], divide: [2, 3] };
    Object.assign(g.players.alice!.pool, { R: 2, W: 1, U: 1 });
    const myth = say(g, 'Mythos of Vadrok', shot).g;
    expect([ogre, giant].map((id) => myth.objects[id]!.damage)).toEqual([2, 3]);
    const foe = settle(later(myth), {}, (x) => x.pending?.kind === 'declare_attackers' || x.step === 'main2');
    expect(foe.pending).toBeNull();
    Object.assign(g.players.alice!.pool, { R: 4, W: 0, U: 0 });
    const plain = settle(later(say(g, 'Mythos of Vadrok', shot).g), {}, (x) => x.pending?.kind === 'declare_attackers' || x.step === 'main2');
    expect(plain.pending?.kind).toBe('declare_attackers');

    g = game(['Rocket Launcher']);
    mana(g);
    const gun = field(g, 'Rocket Launcher');
    const fired = activate(g, gun, /1 damage/, at('bob'));
    expect([life(fired, 'bob'), zone(fired, gun), zone(later(fired), gun)]).toEqual([[19], 'battlefield', 'graveyard']);
    g.objects[gun]!.sick = true;
    expect(uses(g, gun).length).toBe(0);

    g = game(["Tsabo's Assassin", beast('Red', 'Cat', '{0}', { colors: ['R'] }), beast('Green', 'Cat', '{0}', { colors: ['G'] })]);
    const [killer, r1, r2, green] = [field(g, "Tsabo's Assassin"), field(g, 'Red', 'bob'), field(g, 'Red', 'bob'), field(g, 'Green', 'bob')];
    void r2;
    expect([zone(activate(g, killer, /Destroy/, aim(r1)), r1), zone(activate(g, killer, /Destroy/, aim(green)), green)]).toEqual(['graveyard', 'battlefield']);
    field(g, 'Green', 'bob');
    expect(zone(activate(g, killer, /Destroy/, aim(green)), green)).toBe('graveyard');

    g = game(['Die Young']);
    mana(g);
    g.players.alice!.counters = { energy: 2 };
    const five = field(g, 'Giant', 'bob');
    const young = say(g, 'Die Young', aim(five), { pay: { kind: 'pay', pay: true, x: 3 } }).g;
    expect([size(young, five), young.players.alice!.counters!.energy]).toEqual([[2, 2], 1]);

    g = game(['Eliminate the Impossible', free('Blame', 'Sorcery', 'Suspect target creature.')]);
    mana(g);
    const sly = field(g, 'Ogre', 'bob');
    const sus = say(g, 'Blame', aim(sly)).g;
    const clear = say(sus, 'Eliminate the Impossible').g;
    expect([has(sus, sly, 'menace'), has(clear, sly, 'menace'), size(clear, sly), tokens(clear, 'alice', 'Clue').length]).toEqual([true, false, [1, 3], 1]);
  });

  it('counted and compared: Descent into Madness, Equipoise, Sarek, Cleansing, Naya Soulbeast, Hazezon Tamar, Selective Snare, Magnanimous Magistrate, Venser', () => {
    let g = game(['Descent into Madness']);
    const pit = field(g, 'Descent into Madness');
    plus(g, pit, 1, 'despair');
    for (const p of ['alice', 'bob']) g.zones.hand[p]!.length = 0;
    const [bear, theirs1, theirs2] = [field(g, 'Bear'), field(g, 'Bear', 'bob'), give(g, 'bob', 'Shock', 'hand')];
    const own = give(g, 'alice', 'Shock', 'hand');
    const d = upkeep(g, picks((p) => (p.player === 'alice' ? [bear, own] : [theirs1, theirs2]).filter((x) => p.candidates.includes(x))));
    expect(zones(d, bear, own, theirs1, theirs2, pit)).toEqual(['exile', 'exile', 'exile', 'exile', 'battlefield']);

    g = game(['Equipoise']);
    field(g, 'Equipoise');
    field(g, 'Forest');
    const lands = [field(g, 'Island', 'bob'), field(g, 'Island', 'bob'), field(g, 'Island', 'bob')];
    const [cat, rock] = [field(g, 'Cat', 'bob'), field(g, 'Rock', 'bob')];
    field(g, 'Rock');
    const e = upkeep(g, { ...to(bob), ...first });
    expect([lands.filter((id) => e.objects[id]!.phasedOut).length, !!e.objects[cat]!.phasedOut, !!e.objects[rock]!.phasedOut]).toEqual([2, true, false]);

    g = game(['Sarek, Federation Ambassador', beast('Five', 'Cat Dog Elf Bird Frog'), beast('Ten', 'Ape Bear Boar Fish Goat Horse Hydra Imp'), beast('Drone', 'Borg Rat')]);
    const sarek = field(g, 'Sarek, Federation Ambassador');
    field(g, 'Five');
    const n = hand(g);
    const s1 = settle(g, {}, (x) => x.step === 'declare_attackers' || x.pending?.kind === 'declare_attackers');
    expect([hand(s1) - n, counters(s1, sarek)]).toEqual([1, 0]);
    field(g, 'Drone');
    field(g, 'Ten');
    const s2 = settle(g, {}, (x) => x.step === 'declare_attackers' || x.pending?.kind === 'declare_attackers');
    expect([hand(s2) - n, counters(s2, sarek)]).toEqual([3, 2]);

    g = game(['Cleansing']);
    mana(g);
    const [f1, f2] = [field(g, 'Forest'), field(g, 'Island', 'bob')];
    const asks: string[] = [];
    const c = say(g, 'Cleansing', {}, { pay: (p) => { asks.push(p.player as string); return { kind: 'pay', pay: p.player === 'bob' && asks.length < 3 } as never; } }).g;
    expect([asks, zones(c, f1, f2), life(c, 'alice', 'bob')]).toEqual([['alice', 'bob', 'alice', 'bob'], ['battlefield', 'graveyard'], [20, 19]]);

    g = game(['Naya Soulbeast']);
    mana(g);
    onTop(g, 'alice', 'Ogre');
    onTop(g, 'bob', 'Rock');
    const naya = say(g, 'Naya Soulbeast');
    expect(counters(naya.g, naya.id)).toBe(3 + 2);

    g = game(['Hazezon Tamar']);
    mana(g);
    const haz = say(g, 'Hazezon Tamar');
    expect(tokens(haz.g, 'alice', 'Sand Warrior').length).toBe(0);
    for (let i = 0; i < 3; i++) field(haz.g, 'Forest');
    const next = mine(haz.g);
    const sand = tokens(next, 'alice', 'Sand Warrior');
    expect([sand.length, now(next, sand[0]!).colors.sort(), tokens(dies(next, haz.id), 'alice', 'Sand Warrior').length]).toEqual([3, ['G', 'R', 'W'], 0]);

    g = game(['Selective Snare', beast('Tom', 'Cat Rogue'), beast('Pup', 'Dog Rogue'), beast('Rex', 'Dog')]);
    mana(g);
    const [tom, pup, rex] = [field(g, 'Tom', 'bob'), field(g, 'Pup', 'bob'), field(g, 'Rex', 'bob')];
    expect(zones(say(g, 'Selective Snare', { x: 2, targets: [[obj(tom), obj(pup)]] }).g, tom, pup, rex)).toEqual(['hand', 'hand', 'battlefield']);
    refused(() => say(g, 'Selective Snare', { x: 2, targets: [[obj(tom), obj(rex)]] }));

    g = game(['Magnanimous Magistrate']);
    const judge = field(g, 'Magnanimous Magistrate');
    plus(g, judge, 4, 'reprieve');
    const [two, big] = [field(g, 'Bear'), field(g, 'Giant')];
    const back = dies(g, two, yes);
    expect([zone(back, two), counters(back, judge, 'reprieve')]).toEqual(['battlefield', 2]);
    // Five of them it doesn't have.
    expect([zone(dies(g, big, yes), big), zone(dies(g, two, no), two)]).toEqual(['graveyard', 'graveyard']);

    g = game(['Venser, Visionary Traveler', free('Raise', 'Sorcery', 'Return target creature card from your graveyard to the battlefield.'), free('Smuggle', 'Sorcery', 'You may put a creature card from your hand onto the battlefield.')]);
    mana(g);
    const venser = field(g, 'Venser, Visionary Traveler');
    g.objects[venser]!.counters.loyalty = 4;
    const cast = say(g, 'Bear');
    const dead = yard(g, 'Ogre');
    const raised = say(g, 'Raise', aim(dead)).g;
    const held = give(g, 'alice', 'Giant', 'hand');
    const slipped = say(g, 'Smuggle', {}, { ...yes, ...picks((p) => [held].filter((x) => p.candidates.includes(x))) }).g;
    expect([counters(cast.g, cast.id), counters(raised, dead), zone(slipped, held), counters(slipped, held)]).toEqual([0, 2, 'battlefield', 2]);
  });

  it('graveyards and exile: Bound // Determined, Flameskull, Holistic Wisdom, Infinite Diversity, Magus of the Mind, Nether Shadow, Pharika’s Spawn, Proft, Serene Remembrance', () => {
    let g = game(['Bound // Determined', beast('Gold', 'Cat', '{0}', { colors: ['R', 'G', 'W'] })]);
    mana(g);
    const gold = field(g, 'Gold');
    const dead = ['Bear', 'Rock', 'Shock', 'Ogre'].map((n) => yard(g, n));
    const b = say(g, 'Bound // Determined', { face: 0 }, picks((p) => (p.candidates.includes(dead[0]!) ? (expect(p.max).toBe(3), dead.slice(0, 3)) : [gold])));
    expect([zones(b.g, ...dead), zone(b.g, b.id)]).toEqual([['hand', 'hand', 'hand', 'graveyard'], 'exile']);
    const sure = say(g, 'Bound // Determined', { face: 1 }).g;
    mana(sure, 'bob');
    const bear = give(sure, 'alice', 'Bear', 'hand');
    const onStack = pass(act(sure, { type: 'cast', player: 'alice', object: bear, autoTap: true } as Action), 'alice');
    expect(zone(say(onStack, 'Counterspell', aim(bear), {}, 'hand', 'bob').g, bear)).toBe('battlefield');

    g = game(['Flameskull']);
    mana(g);
    const skull = field(g, 'Flameskull');
    const [top] = onTop(g, 'alice', 'Bear');
    const gone = dies(g, skull);
    mana(gone);
    expect([zones(gone, skull, top!), casts(gone, skull).length, casts(gone, top!).length]).toEqual([['exile', 'exile'], 1, 1]);
    const played = settle(act(gone, { ...casts(gone, top!)[0]!, autoTap: true } as Action));
    expect([zone(played, top!), casts(played, skull).length]).toEqual(['battlefield', 0]);

    g = game(['Holistic Wisdom']);
    mana(g);
    const wise = field(g, 'Holistic Wisdom');
    const [ogre, shock] = [yard(g, 'Ogre'), yard(g, 'Shock')];
    g.zones.hand.alice!.length = 0;
    give(g, 'alice', 'Bear', 'hand');
    expect([zone(activate(g, wise, /shares a card type/, aim(ogre), first), ogre), zone(activate(g, wise, /shares a card type/, aim(shock), first), shock)]).toEqual(['hand', 'graveyard']);

    g = game(['Infinite Diversity', beast('Tom', 'Cat Rogue'), beast('Drone', 'Borg Rat')]);
    mana(g);
    field(g, 'Tom');
    field(g, 'Drone');
    const bolt = yard(g, 'Shock');
    const inf = say(g, 'Infinite Diversity', aim(bolt), { cast_free: { kind: 'cast_free', cast: true, targets: [[bob]] } as never });
    expect([life(inf.g, 'bob'), zones(inf.g, bolt, inf.id)]).toEqual([[16], ['exile', 'exile']]);

    g = game(['Magus of the Mind']);
    mana(g);
    const magus = field(g, 'Magus of the Mind');
    const twice = say(say(g, 'Insight').g, 'Insight').g;
    const mind = activate(twice, magus, /Shuffle/);
    expect(mind.zones.exile.length).toBe(3);
    const one = mind.zones.exile.find((id) => casts(mind, id).length);
    expect(one).toBeDefined();

    g = game(['Nether Shadow']);
    const shadow = yard(g, 'Nether Shadow');
    const up = () => zone(upkeep(g, yes), shadow);
    ['Bear', 'Rock', 'Ogre'].forEach((n) => yard(g, n));
    expect(up()).toBe('graveyard');
    yard(g, 'Cat');
    expect(up()).toBe('battlefield');

    g = game(["Pharika's Spawn"]);
    mana(g);
    const theirs = field(g, 'Bear', 'bob');
    const plain = say(g, "Pharika's Spawn");
    expect([zone(plain.g, theirs), counters(plain.g, plain.id)]).toEqual(['battlefield', 0]);
    const spawn = yard(g, "Pharika's Spawn");
    ['Bear', 'Rock', 'Ogre'].forEach((n) => yard(g, n));
    const esc = settle(act(g, { ...casts(g, spawn)[0]!, autoTap: true } as Action), firsts);
    expect([zone(esc, spawn), counters(esc, spawn), zone(esc, theirs)]).toEqual(['battlefield', 2, 'graveyard']);

    g = game(['Proft, Sinister Mastermind']);
    mana(g);
    const proft = give(g, 'alice', 'Proft, Sinister Mastermind', 'hand');
    expect(casts(g, proft).length).toBe(0);
    for (let i = 0; i < 7; i++) yard(g, 'Forest');
    expect(casts(g, proft).length).toBe(1);

    g = game(['Serene Remembrance']);
    mana(g);
    const [a, c] = [yard(g, 'Bear', 'bob'), yard(g, 'Rock', 'bob')];
    const mineY = yard(g, 'Cat');
    const ser = say(g, 'Serene Remembrance', { targets: [[obj(a), obj(c)]] });
    expect([zones(ser.g, a, c), zone(ser.g, ser.id), ser.g.zones.library.bob!.includes(a)]).toEqual([['library', 'library'], 'library', true]);
    refused(() => say(g, 'Serene Remembrance', { targets: [[obj(a), obj(mineY)]] }));
  });

  it('countering and the stack: Interdict, Teferi’s Response, Speedball', () => {
    let g = game(['Interdict', free('Bowl', 'Artifact', '{0}: You gain 1 life.')]);
    mana(g, 'bob');
    const bowl = field(g, 'Bowl');
    const held = pass(act(g, uses(g, bowl)[0]! as Action), 'alice');
    const entry = (held.stack[0] as { id: string }).id;
    const n = hand(held, 'bob');
    const i = say(held, 'Interdict', { targets: [[{ kind: 'ability', entry }]] }, {}, 'hand', 'bob').g;
    expect([life(i, 'alice'), uses(i, bowl).length, hand(i, 'bob') - n, uses(mine(i), bowl).length]).toEqual([[20], 0, 1, 1]);

    g = game(["Teferi's Response", free('Quarry', 'Artifact', '{0}: Destroy target land.'), free('Rubble', 'Sorcery', 'Destroy target land.')]);
    const [forest, isle, quarry] = [field(g, 'Forest'), field(g, 'Island', 'bob'), field(g, 'Quarry', 'bob')];
    const turn = later(g);
    mana(turn);
    const spell = give(turn, 'bob', 'Rubble', 'hand');
    const s1 = pass(act(turn, { type: 'cast', player: 'bob', object: spell, targets: [[obj(forest)]] } as Action), 'bob');
    const r1 = say(s1, "Teferi's Response", aim(spell)).g;
    expect(zones(r1, forest, spell)).toEqual(['battlefield', 'graveyard']);
    const ability = pass(act(turn, { ...uses(turn, quarry, 'bob')[0]!, targets: [[obj(forest)]] } as Action), 'bob');
    const r2 = say(ability, "Teferi's Response", { targets: [[{ kind: 'ability', entry: (ability.stack[0] as { id: string }).id }]] }).g;
    expect(zones(r2, forest, quarry)).toEqual(['battlefield', 'graveyard']);
    const own = pass(act(turn, { type: 'cast', player: 'bob', object: spell, targets: [[obj(isle)]] } as Action), 'bob');
    refused(() => say(own, "Teferi's Response", aim(spell)));

    g = game(['Speedball, New Warrior']);
    mana(g, 'bob');
    const [ball, cat] = [field(g, 'Speedball, New Warrior'), field(g, 'Cat', 'bob')];
    const s = say(pass(g, 'alice'), 'Shock', aim(ball), { ...yes, copy_targets: { kind: 'copy_targets', targets: [[obj(cat)]] } as never }, 'hand', 'bob').g;
    expect([size(s, ball), s.objects[ball]!.damage, zone(s, cat)]).toEqual([[4, 4], 0, 'graveyard']);
  });

  it('upkeeps: Glacial Plating, Infernal Darkness, Herald of Leshrac; Dyfed, Stadium Vendors, Tresserhorn’s Lord', () => {
    let g = game(['Glacial Plating', free('Tundra', 'Snow Land — Plains')]);
    const bear = field(g, 'Bear');
    const [coat] = [wear(g, 'Glacial Plating', bear)];
    void coat;
    field(g, 'Tundra');
    const plating = g.zones.battlefield.find((id) => g.cards[g.objects[id]!.card]!.name === 'Glacial Plating')!;
    const one = upkeep(g, pay(true));
    expect([counters(one, plating, 'age'), size(one, bear)]).toEqual([1, [5, 5]]);
    // Two of them the second time, from one snow land.
    expect(zone(upkeep(one, pay(false)), plating)).toBe('graveyard');

    g = game(['Infernal Darkness', free('Bog', 'Land — Swamp')]);
    const dark = field(g, 'Infernal Darkness');
    const [forest] = [field(g, 'Forest'), field(g, 'Bog')];
    const paid = upkeep(g, pay(true));
    expect([zone(paid, dark), life(paid, 'alice')]).toEqual(['battlefield', [19]]);
    const tap = legalActions(paid, 'alice').find((a) => a.type === 'activate_mana' && a.object === forest);
    if (tap) expect(act(paid, tap).players.alice!.pool.B).toBe(1);
    expect(zone(upkeep(g, pay(false)), dark)).toBe('graveyard');

    g = game(['Herald of Leshrac']);
    const herald = field(g, 'Herald of Leshrac');
    const [l1, l2] = [field(g, 'Forest', 'bob'), field(g, 'Island', 'bob')];
    const took = upkeep(g, { ...yes, ...first });
    expect([[owner(took, l1)[0], owner(took, l2)[0]].filter((p) => p === 'alice').length, size(took, herald)]).toEqual([1, [3, 5]]);
    expect(owner(dies(took, herald), l1, l2)).toEqual(['bob', 'bob']);
    expect(zone(upkeep(took, { ...yes, ...first }), herald)).toBe('graveyard');

    g = game(['Dyfed, the Guiding Hand']);
    const dyfed = field(g, 'Dyfed, the Guiding Hand');
    g.objects[dyfed]!.counters.loyalty = 4;
    const rocks = [field(g, 'Rock'), field(g, 'Rock'), field(g, 'Rock')];
    rocks.forEach((id) => (g.objects[id]!.tapped = true));
    const un = activate(g, dyfed, /Untap X/, { x: 2, targets: [[obj(rocks[0]!), obj(rocks[1]!)]] });
    expect([rocks.map((id) => un.objects[id]!.tapped), un.objects[dyfed]!.counters.loyalty]).toEqual([[false, false, true], 2]);

    g = game(['Stadium Vendors']);
    mana(g);
    const asked: string[][] = [];
    const sold = say(g, 'Stadium Vendors', {}, option((p) => (asked.push([p.player, ...p.options]), p.options.find((o) => /alice/i.test(o)) ?? p.options.find((o) => /^R$|[Rr]ed/.test(o)) ?? p.options[0]!)));
    expect([asked.length, sold.g.players.alice!.pool.R - (g.players.alice!.pool.R - 1)]).toEqual([2, 2]);

    g = game(["Tresserhorn's Lord, Returned"]);
    mana(g);
    const three = [field(g, 'Bear'), field(g, 'Cat'), field(g, 'Ogre')];
    const n = hand(g, 'bob');
    const lord = say(g, "Tresserhorn's Lord, Returned", {}, { ...to(bob), ...yes, ...pay(true), sacrifice: { kind: 'sacrifice', objects: three } as never });
    expect([zone(lord.g, lord.id), zones(lord.g, ...three), life(lord.g, 'alice'), hand(lord.g, 'bob') - n]).toEqual(['battlefield', ['graveyard', 'graveyard', 'graveyard'], [17], 3]);
    expect(zone(say(g, "Tresserhorn's Lord, Returned", {}, { ...to(bob), ...no, ...pay(false) }).g, lord.id)).not.toBe('battlefield');
  });
});
void [enters, every];
