import { describe, expect, it } from 'vitest';
import { bandProblem, type Action, type GameState } from '../src/index.js';
import { act } from './helpers.js';
import { settle } from './cedh.js';
import { DISCARD, type Kinds } from './printed.js';
import { activate, aim, attack, card, counters, game, has, obj, refused, say, zones } from './saying.js';
import { field, hand, life, mana, player, size, to, until, wear } from './scenes.js';

const free = (name: string, type: string, text = '', more: object = {}) => card(name, type, '{0}', text, more);
type Hit = [attacker: string, target: object];
/** On to the declaration of attackers, with bands, and then blocks; `stop`: where to look. */
const go = (g: GameState, attacks: Hit[], bands: string[][], blocks: [string, string][] = [], replies: Kinds = {}, stop: (x: GameState) => boolean = (x) => x.step === 'main2') => {
  let s = settle(g, replies, (x) => x.pending?.kind === 'declare_attackers');
  s = act(s, { type: 'choose', player: s.pending!.player, answer: { kind: 'declare_attackers', attacks: attacks.map(([attacker, target]) => ({ attacker, target })), bands } } as Action);
  const declare: Kinds = { declare_blockers: (p) => ({ kind: 'declare_blockers', blocks: blocks.filter(([b]) => (p as { blockers: string[] }).blockers.includes(b)).map(([blocker, attacker]) => ({ blocker, attacker })) }) };
  return settle(s, { ...DISCARD, ...declare, ...replies }, stop);
};
/** Whoever is asked puts all of it on this one. */
const allOn = (id: string, asked: string[] = []): Kinds => ({
  assign_combat_damage: (p) => {
    const q = p as { player: string; choices: { attacker: string; power: number }[] };
    asked.push(q.player);
    return { kind: 'assign_combat_damage', assignments: Object.fromEntries(q.choices.map((c) => [c.attacker, [{ to: { kind: 'permanent', object: id }, amount: c.power }]])) } as never;
  },
});
const blocked = (g: GameState, ...ids: string[]) => ids.map((id) => g.combat?.attackers[id]?.blocked);
const bob = player('bob');
const blocksDone = (x: GameState) => x.step === 'declare_blockers' && !x.pending && !x.stack.length;

describe('banding (CR 702.22)', () => {
  it('is declared with banding, and at most one without, attacking the same (CR 702.22c)', () => {
    const g = game(['Benalish Hero', 'Kjeldoran Warrior'], { players: 3 });
    const [hero, warrior, bear, ogre] = [field(g, 'Benalish Hero'), field(g, 'Kjeldoran Warrior'), field(g, 'Bear'), field(g, 'Ogre')];
    const with_ = (ids: string[], bands: string[][], at: Record<string, object> = {}) => () => go(g, ids.map((id): Hit => [id, at[id] ?? bob]), bands, [], {}, (x) => x.step === 'declare_attackers');
    expect(with_([hero, bear], [[hero, bear]])().combat!.attackers[bear]!.band).toBe(0);
    expect(with_([hero, warrior, bear], [[hero, warrior, bear]])().combat!.attackers[hero]!.band).toBe(0);
    expect(with_([hero, warrior], [])().combat!.attackers[hero]!.band).toBeUndefined();
    refused(with_([hero, warrior, bear, ogre], [[hero, warrior, bear, ogre]]));
    refused(with_([bear, ogre], [[bear, ogre]]));
    refused(with_([hero, bear], [[hero, bear]], { [bear]: player('carol') }));
    refused(with_([hero], [[hero, bear]]));
    refused(with_([hero, warrior, bear], [[hero, bear], [warrior, bear]]));
    const attacks = [hero, bear, ogre].map((attacker) => ({ attacker, target: { kind: 'player' as const, player: 'bob' } }));
    expect([bandProblem(g, attacks, [hero, bear]), bandProblem(g, attacks, [bear, ogre])]).toEqual([null, expect.any(String)]);
  });

  it('is blocked as a group, and its own player divides what the blocker deals (CR 702.22h, 702.22j)', () => {
    const g = game(['Mesa Pegasus']);
    const [horse, giant, ogre] = [field(g, 'Mesa Pegasus'), field(g, 'Giant'), field(g, 'Ogre', 'bob')];
    const at: Hit[] = [[horse, bob], [giant, bob]];
    // (The Ogre could never block what flies: it blocks the other, and with it the band.)
    expect(blocked(go(g, at, [[horse, giant]], [[ogre, giant]], {}, blocksDone), horse, giant)).toEqual([true, true]);
    expect(blocked(go(g, at, [], [[ogre, giant]], {}, blocksDone), horse, giant)).toEqual([false, true]);
    const asked: string[] = [];
    const s = go(g, at, [[horse, giant]], [[ogre, giant]], allOn(giant, asked));
    expect([asked, zones(s, horse, giant, ogre), life(s, 'bob')]).toEqual([['alice'], ['battlefield', 'battlefield', 'graveyard'], [20]]);
    expect(zones(go(g, at, [[horse, giant]], [[ogre, giant]], allOn(horse)), horse, giant)).toEqual(['graveyard', 'battlefield']);
    // A band of two with one that doesn't band: what it is stays so for the combat, whatever becomes of banding (CR 702.22e).
    const lost = go(g, at, [[horse, giant]], [], {}, (x) => x.step === 'declare_attackers' && !x.stack.length);
    expect(lost.combat!.attackers[giant]!.band).toBe(lost.combat!.attackers[horse]!.band);
  });

  it('among blockers, their player divides what the attacker deals (CR 702.22k)', () => {
    const g = game(['Wall of Shields']);
    const [giant, wall, cat] = [field(g, 'Giant'), field(g, 'Wall of Shields', 'bob'), field(g, 'Cat', 'bob')];
    const blocks: [string, string][] = [[wall, giant], [cat, giant]];
    const asked: string[] = [];
    const s = go(g, [[giant, bob]], [], blocks, allOn(cat, asked));
    expect([asked, zones(s, wall, cat)]).toEqual([['bob'], ['battlefield', 'graveyard']]);
  });

  it('Cathedral of Serra and its kin, Master of the Hunt, Shelkin Brownie, Tolaria: "bands with other"', () => {
    const [QUEEN, KING] = [free('Queen', 'Legendary Creature — Human', '', { power: '2', toughness: '2', colors: ['W'] }), free('King', 'Legendary Creature — Human', '', { power: '2', toughness: '2', colors: ['R'] })];
    const kin: [string, string][] = [['Cathedral of Serra', 'W'], ['Mountain Stronghold', 'R'], ["Adventurers' Guildhouse", 'G'], ["Seafarer's Quay", 'U'], ['Unholy Citadel', 'B']];
    for (const [land, color] of kin) {
      const g = game([land, QUEEN, KING]);
      const [queen, king, bear] = [field(g, 'Queen'), field(g, 'King'), field(g, 'Bear')];
      const together = (...ids: string[]) => () => go(g, ids.map((id): Hit => [id, bob]), [ids], [], {}, (x) => x.step === 'declare_attackers');
      refused(together(queen, king));
      field(g, land);
      if (color === 'W' || color === 'R') {
        expect(has(g, color === 'W' ? queen : king, 'bands_with_other')).toBe(true);
        expect(together(queen, king)().combat!.attackers[king]!.band).toBe(0);
        refused(together(queen, bear));
      } else expect([queen, king].some((id) => has(g, id, 'bands_with_other'))).toBe(false);
    }
    let g = game(['Master of the Hunt', 'Shelkin Brownie', 'Tolaria']);
    mana(g);
    const master = field(g, 'Master of the Hunt');
    for (let i = 0; i < 2; i++) g = activate(g, master, /Wolves/);
    const wolves = g.zones.battlefield.filter((id) => g.objects[id]!.token);
    expect(wolves.map((id) => has(g, id, 'bands_with_other'))).toEqual([true, true]);
    for (const id of wolves) g.objects[id]!.sick = false;
    const pack = go(g, wolves.map((id): Hit => [id, bob]), [wolves], [], {}, (x) => x.step === 'declare_attackers');
    expect(pack.combat!.attackers[wolves[1]!]!.band).toBe(0);
    const brownie = field(g, 'Shelkin Brownie');
    expect(has(activate(g, brownie, /bands/, aim(wolves[0]!)), wolves[0]!, 'bands_with_other')).toBe(false);
    const land = field(g, 'Tolaria');
    refused(() => activate(g, land, /loses/, aim(wolves[0]!)));
    const up = until(until(g, 'bob', 'main1'), 'alice', 'upkeep');
    expect(has(activate(up, land, /loses/, aim(wolves[0]!)), wolves[0]!, 'bands_with_other')).toBe(false);
  });

  it('what gives banding: Baton of Morale, Helm of Chatzuk, Formation, Cooperation, Fortified Area, and those that give it to themselves', () => {
    let g = game(['Baton of Morale', 'Helm of Chatzuk', 'Formation', 'Cooperation', 'Fortified Area', free('Rampart', 'Creature — Wall', '', { power: '0', toughness: '4' })]);
    mana(g);
    const [bear, wall] = [field(g, 'Bear'), field(g, 'Rampart')];
    const bands = (s: GameState, id = bear) => has(s, id, 'banding');
    expect(bands(g)).toBe(false);
    expect(bands(activate(g, field(g, 'Baton of Morale'), /banding/, aim(bear)))).toBe(true);
    expect(bands(activate(g, field(g, 'Helm of Chatzuk'), /banding/, aim(bear)))).toBe(true);
    const f = say(g, 'Formation', aim(bear)).g;
    const n = hand(f);
    expect([bands(f), bands(until(f, 'bob', 'draw')), hand(until(f, 'bob', 'draw')) - n]).toEqual([true, false, 1]);
    wear(g, 'Cooperation', bear);
    expect([bands(g), bands(g, wall)]).toEqual([true, false]);
    field(g, 'Fortified Area');
    expect([bands(g, wall), size(g, wall)]).toEqual([true, [1, 4]]);

    g = game(['Beast Walkers', 'Icatian Infantry', "Urza's Avenger", 'Dire Wolves', 'Soraya the Falconer', 'Errand of Duty', free('Robin', 'Creature — Bird', 'Flying', { power: '1', toughness: '1' })]);
    mana(g);
    for (const name of ['Beast Walkers', 'Icatian Infantry']) {
      const id = field(g, name);
      expect([bands(g, id), bands(activate(g, id, /banding/), id)]).toEqual([false, true]);
    }
    const avenger = field(g, "Urza's Avenger");
    const a = activate(g, avenger, /choice of banding/, {}, { choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options[0]! }) });
    expect([bands(a, avenger), size(a, avenger)]).toEqual([true, [3, 3]]);
    const wolves = field(g, 'Dire Wolves');
    expect(bands(g, wolves)).toBe(false);
    field(g, 'Mountain');
    expect(bands(g, wolves)).toBe(false);
    const bird = field(g, 'Robin');
    const soraya = field(g, 'Soraya the Falconer');
    expect([size(g, bird), bands(activate(g, soraya, /banding/, aim(bird)), bird)]).toEqual([[2, 2], true]);
    refused(() => activate(g, soraya, /banding/, aim(wolves)));
    const e = say(g, 'Errand of Duty').g;
    expect(e.zones.battlefield.filter((id) => e.objects[id]!.token).map((id) => bands(e, id))).toEqual([true]);
  });

  it('Icatian Skirmishers, Urza’s Engine, Camel: creatures banded with it', () => {
    let g = game(['Icatian Skirmishers', "Urza's Engine", 'Camel', free('Mirage', 'Land — Desert', '{T}: Mirage deals 1 damage to target attacking creature.')]);
    mana(g, 'alice');
    const [men, bear, ogre] = [field(g, 'Icatian Skirmishers'), field(g, 'Bear'), field(g, 'Ogre')];
    const s = go(g, [[men, bob], [bear, bob], [ogre, bob]], [[men, bear]], [], {}, (x) => x.step === 'declare_attackers' && !x.stack.length);
    expect([has(s, bear, 'first_strike'), has(s, ogre, 'first_strike')]).toEqual([true, false]);

    g = game(["Urza's Engine"]);
    const [engine, cat, giant] = [field(g, "Urza's Engine"), field(g, 'Cat'), field(g, 'Giant')];
    mana(g);
    g = activate(g, engine, /gains banding/);
    let x = go(g, [[engine, bob], [cat, bob], [giant, bob]], [[engine, cat]], [], {}, (y) => y.step === 'declare_attackers' && !y.stack.length);
    mana(x);
    x = activate(x, engine, /Attacking creatures banded/);
    expect([has(x, cat, 'trample'), has(x, giant, 'trample')]).toEqual([true, false]);

    g = game(['Camel', free('Mirage', 'Land — Desert', '{T}, Pay 1 life: Mirage deals 1 damage to target attacking creature.')]);
    const [camel, kitten, other, desert] = [field(g, 'Camel'), field(g, 'Cat'), field(g, 'Cat'), field(g, 'Mirage', 'bob')];
    const c = go(g, [[camel, bob], [kitten, bob], [other, bob]], [[camel, kitten]], [], {}, (y) => y.step === 'declare_attackers' && !y.stack.length && !y.pending);
    const shot = (id: string) => zones(activate(act(c, { type: 'pass', player: 'alice' } as Action), desert, /damage/, aim(id), {}, 'bob'), id);
    expect([shot(camel), shot(kitten), shot(other)]).toEqual([['battlefield'], ['battlefield'], ['graveyard']]);
  });

  it('Curtain of Light, Dazzling Beauty, Trap Runner, Choking Vines, Fog Patch: becoming blocked by an effect, and the band with it (CR 509.1h, 702.22i)', () => {
    const SPIKE = free('Spike', 'Creature — Beast', 'Whenever Spike becomes blocked, you gain 3 life.', { power: '2', toughness: '2' });
    const g = game(['Curtain of Light', 'Dazzling Beauty', 'Trap Runner', 'Choking Vines', 'Fog Patch', 'Benalish Hero', SPIKE]);
    const [hero, spike, bear, runner] = [field(g, 'Benalish Hero'), field(g, 'Spike'), field(g, 'Bear'), field(g, 'Trap Runner', 'bob')];
    const s = go(g, [[hero, bob], [spike, bob], [bear, bob]], [[hero, spike]], [], {}, blocksDone);
    expect(blocked(s, hero, spike, bear)).toEqual([false, false, false]);
    const theirs = act(s, { type: 'pass', player: 'alice' } as Action);
    mana(theirs, 'bob');
    const cast = (name: string, more: object = {}) => say(theirs, name, more, {}, 'hand', 'bob').g;
    const n = hand(theirs, 'bob');
    const c = cast('Curtain of Light', aim(hero));
    expect([blocked(c, hero, spike, bear), life(c, 'alice'), hand(c, 'bob') - n]).toEqual([[true, true, false], [23], 1]);
    expect(blocked(cast('Dazzling Beauty', aim(bear)), hero, spike, bear)).toEqual([false, false, true]);
    expect(blocked(activate(theirs, runner, /becomes blocked/, aim(spike), {}, 'bob'), hero, spike, bear)).toEqual([true, true, false]);
    expect(blocked(cast('Fog Patch'), hero, spike, bear)).toEqual([true, true, true]);
    const v = cast('Choking Vines', { x: 2, targets: [[obj(hero), obj(bear)]] });
    expect([blocked(v, spike, bear), zones(v, hero, spike), v.objects[bear]!.damage]).toEqual([[true, true], ['graveyard', 'battlefield'], 1]);
    // One already blocked isn't a target, and all three deal nothing to the player they attack.
    refused(() => say(c, 'Curtain of Light', aim(hero), {}, 'hand', 'bob'));
    expect(life(until(cast('Fog Patch'), 'alice', 'main2'), 'bob')).toEqual([20]);
    expect(life(until(c, 'alice', 'main2'), 'bob')).toEqual([18]);
  });

  it('Hezrou, Battering Ram, Benalish Infantry and the rest with banding of their own', () => {
    let g = game(['Hezrou // Demonic Stench']);
    const [frog, bear, cat, giant] = [field(g, 'Hezrou // Demonic Stench'), field(g, 'Bear'), field(g, 'Cat', 'bob'), field(g, 'Giant', 'bob')];
    const s = go(g, [[frog, bob], [bear, bob]], [], [[cat, frog], [giant, bear]], {}, blocksDone);
    // (Once for all of them.)
    expect([zones(s, cat), size(s, giant)]).toEqual([['graveyard'], [4, 4]]);

    g = game(['Battering Ram', free('Rampart', 'Creature — Wall', 'Defender', { power: '0', toughness: '9' })]);
    const [ram, ogre, wall] = [field(g, 'Battering Ram'), field(g, 'Ogre'), field(g, 'Rampart', 'bob')];
    expect(has(g, ram, 'banding')).toBe(false);
    const r = go(g, [[ram, bob], [ogre, bob]], [[ram, ogre]], [[wall, ogre]]);
    expect([zones(r, ram, ogre, wall), has(r, ram, 'banding')]).toEqual([['battlefield', 'battlefield', 'graveyard'], false]);

    const more = ['Benalish Infantry', 'Icatian Phalanx', 'Kjeldoran Escort', 'Kjeldoran Knight', 'Kjeldoran Phalanx', 'Kjeldoran Skycaptain', 'Kjeldoran Skyknight', "Mishra's War Machine", 'Nalathni Dragon', 'Noble Elephant', 'Pikemen', 'Shield Bearer', 'Teremko Griffin', 'Timber Wolves', 'Volunteer Reserves', 'War Elephant', 'Ayesha Tanaka'];
    g = game(more);
    expect(more.filter((name) => !has(g, field(g, name), 'banding'))).toEqual([]);
    expect(['Pikemen', 'Kjeldoran Phalanx', 'Kjeldoran Skycaptain'].every((n) => has(g, g.zones.battlefield.find((id) => g.cards[g.objects[id]!.card]!.name === n)!, 'first_strike'))).toBe(true);
  });

  it('Ayesha Tanaka: an artifact’s ability is countered unless {W} is paid', () => {
    const g = game(['Ayesha Tanaka', free('Gem', 'Artifact', '{T}: You gain 2 life.')]);
    const [ayesha, gem] = [field(g, 'Ayesha Tanaka'), field(g, 'Gem', 'bob')];
    let s = act(g, { type: 'pass', player: 'alice' } as Action);
    s = act(s, { type: 'activate', player: 'bob', object: gem, ability: 0 } as Action);
    s = act(s, { type: 'pass', player: 'bob' } as Action);
    const top = (s.stack[0] as { id: string }).id;
    const target = { targets: [[{ kind: 'ability', entry: top }]] };
    s.players.bob!.pool.W = 1;
    expect(life(activate(s, ayesha, /Counter/, target, { pay: { kind: 'pay', pay: false } as never }), 'bob')).toEqual([20]);
    expect(life(activate(s, ayesha, /Counter/, target, { pay: { kind: 'pay', pay: true } as never }), 'bob')).toEqual([22]);
  });
});
void [attack, counters, to];
