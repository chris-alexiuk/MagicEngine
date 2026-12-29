import { describe, expect, it } from 'vitest';
import { chars, legalActions, power, toughness, type Action, type GameState } from '../src/index.js';
import { act, give } from './helpers.js';
import { on, settle, vanilla } from './cedh.js';
import { cast, DISCARD, game, use, yes, zone, type Kinds } from './printed.js';

/** What things are made into (CR 613), put together from what is said of them: the cards as printed. */
const calm: Kinds = { ...DISCARD, declare_attackers: { kind: 'declare_attackers', attacks: [] }, declare_blockers: { kind: 'declare_blockers', blocks: [] } };
const until = (g: GameState, player: string, step: string): GameState => settle(g, calm, (x) => x.active === player && x.step === step && !x.pending && !x.stack.length);
const mana = (g: GameState, player = 'alice', n = 20) => Object.assign(g.players[player]!.pool, { W: n, U: n, B: n, R: n, G: n, C: n });
const field = (g: GameState, name: string, player = 'alice') => give(g, player, name, 'battlefield');
const is = (g: GameState, id: string) => {
  const c = chars(g, g.objects[id]!);
  return { name: c.name, types: [...c.types].sort(), subtypes: [...c.subtypes].sort(), colors: [...c.colors].sort(), size: [power(g, g.objects[id]!), toughness(g, g.objects[id]!)], has: c.keywords.map((x) => x.id).sort() };
};
const at = (...targets: object[]): Kinds => ({ trigger_targets: { kind: 'trigger_targets', targets: targets.map((t) => [t]) } as never });
const spell = (g: GameState, name: string, more: object = {}, replies: Kinds = {}) => settle(cast(g, 'alice', give(g, 'alice', name, 'hand'), more), replies);
const nth = (g: GameState, object: string, ability: number, more: object = {}) => settle(act(g, { type: 'activate', player: 'alice', object, ability, autoTap: true, ...more } as Action));

describe('a creature that becomes something more', () => {
  it('Figure of Destiny grows only from what it is, and stays so', () => {
    let g = game(['Figure of Destiny']);
    mana(g);
    const figure = field(g, 'Figure of Destiny');
    g = nth(g, figure, 1);
    expect(is(g, figure).size).toEqual([1, 1]);
    g = nth(g, figure, 0);
    expect(is(g, figure)).toMatchObject({ size: [2, 2], subtypes: ['Kithkin', 'Spirit'] });
    g = nth(g, figure, 1);
    expect(is(g, figure)).toMatchObject({ size: [4, 4], subtypes: ['Kithkin', 'Spirit', 'Warrior'] });
    g = nth(g, figure, 2);
    g = until(g, 'bob', 'main1');
    expect(is(g, figure)).toMatchObject({ size: [8, 8], subtypes: ['Avatar', 'Kithkin', 'Spirit', 'Warrior'], has: ['first_strike', 'flying'] });
  });

  it('Evolved Sleeper: a counter and a change, both only of a Cleric', () => {
    let g = game(['Evolved Sleeper']);
    mana(g);
    const sleeper = field(g, 'Evolved Sleeper');
    g = nth(g, sleeper, 1);
    expect([is(g, sleeper).size, g.objects[sleeper]!.counters]).toEqual([[1, 1], {}]);
    g = nth(nth(g, sleeper, 0), sleeper, 1);
    expect(is(g, sleeper)).toMatchObject({ size: [3, 3], subtypes: ['Cleric', 'Human', 'Phyrexian'], has: ['deathtouch'] });
  });

  it('Master of Winds: 4/1 or 1/4, as you choose', () => {
    let g = game(['Master of Winds', vanilla('Opt', 'Instant', '{0}', 'You gain 1 life.')]);
    const sphinx = field(g, 'Master of Winds');
    g = spell(g, 'Opt', {}, { ...yes, choose_option: { kind: 'choose_option', choice: '1/4' } as never });
    expect(is(g, sphinx).size).toEqual([1, 4]);
    g = until(g, 'alice', 'end');
    expect(is(until(g, 'bob', 'main1'), sphinx).size).toEqual([1, 1].map((_, i) => Number(g.cards['Master of Winds']!.faces[0]![i ? 'toughness' : 'power'])));
  });

  it('Mercurial Transformation: a Frog or an Octopus, without its abilities, until the turn ends', () => {
    const flier = vanilla('Angel', 'Creature — Angel', '{W}', 'Flying', { power: '4', toughness: '4' });
    for (const [n, size, type] of [[0, [1, 1], 'Frog'], [1, [4, 4], 'Octopus']] as const) {
      let g = game(['Mercurial Transformation', flier]);
      mana(g);
      const angel = field(g, 'Angel', 'bob');
      g = spell(g, 'Mercurial Transformation', { targets: [[on(angel)]] }, { choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options[n]! }) });
      expect(is(g, angel)).toMatchObject({ size, subtypes: [type], colors: ['U'], has: [] });
      expect(is(until(g, 'bob', 'main1'), angel)).toMatchObject({ size: [4, 4], subtypes: ['Angel'], has: ['flying'] });
    }
  });
});

describe('other things that become creatures', () => {
  it('Bello: artifacts that are no Equipment and enchantments that are no Aura, on your turn', () => {
    const [idol, dear, aura] = [vanilla('Idol', 'Artifact', '{5}'), vanilla('Hymnal', 'Enchantment', '{4}'), vanilla('Cheap Idol', 'Artifact', '{2}')];
    let g = game(['Bello, Bard of the Brambles', idol, dear, aura, vanilla('Great Sword', 'Artifact — Equipment', '{6}', 'Equip {1}')]);
    field(g, 'Bello, Bard of the Brambles');
    const [a, b, c, d] = [field(g, 'Idol'), field(g, 'Hymnal'), field(g, 'Cheap Idol'), field(g, 'Great Sword')];
    expect(is(g, a)).toMatchObject({ size: [4, 4], types: ['Artifact', 'Creature'], subtypes: ['Elemental'], has: ['ability', 'haste', 'indestructible'] });
    expect(is(g, b).types).toEqual(['Creature', 'Enchantment']);
    expect([is(g, c).types, is(g, d).types]).toEqual([['Artifact'], ['Artifact']]);
    g = until(g, 'bob', 'main1');
    expect(is(g, a).types).toEqual(['Artifact']);
  });

  it('Awakening of Vitu-Ghazi: a legendary land creature with a name of its own (CR 704.5j)', () => {
    let g = game(['Awakening of Vitu-Ghazi']);
    mana(g);
    const [one, two] = [field(g, 'Forest'), field(g, 'Forest')];
    g = spell(g, 'Awakening of Vitu-Ghazi', { targets: [[on(one)]] });
    expect(is(g, one)).toMatchObject({ name: 'Vitu-Ghazi', size: [9, 9], types: ['Creature', 'Land'], subtypes: ['Elemental', 'Forest'], has: ['haste'] });
    g = spell(g, 'Awakening of Vitu-Ghazi', { targets: [[on(two)]] }, { legend_rule: { kind: 'legend_rule', keep: two } as never });
    expect([zone(g, one), zone(g, two)]).toEqual(['graveyard', 'battlefield']);
  });

  it('Zur, Eternal Schemer: an enchantment as big as its mana value; Donatello: a Robot only if it was no creature', () => {
    let g = game(['Zur, Eternal Schemer', 'Donatello, Mutant Mechanic', vanilla('Hymnal', 'Enchantment', '{2}{W}'), vanilla('Golem', 'Artifact Creature — Golem', '{2}', '', { power: '2', toughness: '2' })]);
    mana(g);
    const [zur, don, hymnal, sword, golem] = ['Zur, Eternal Schemer', 'Donatello, Mutant Mechanic', 'Hymnal', 'Sword', 'Golem'].map((x) => field(g, x)) as [string, string, string, string, string];
    Object.assign(g.objects[don]!, { sick: false });
    g = settle(use(g, 'alice', zur, /becomes a creature/, { targets: [[on(hymnal)]] }));
    expect(is(g, hymnal)).toMatchObject({ size: [3, 3], types: ['Creature', 'Enchantment'] });
    g = settle(use(g, 'alice', don, /Robot/, { targets: [[on(sword)]] }));
    expect(is(g, sword)).toMatchObject({ size: [3, 3], types: ['Artifact', 'Creature'], subtypes: ['Equipment', 'Robot'] });
    Object.assign(g.objects[don]!, { tapped: false });
    g = settle(use(g, 'alice', don, /Robot/, { targets: [[on(golem)]] }));
    expect(is(g, golem)).toMatchObject({ size: [5, 5], subtypes: ['Golem'] });
  });

  it('Answered Prayers is an Angel, not the creature that entered; Sylvan Awakening lasts until your next turn', () => {
    let g = game(['Answered Prayers', 'Sylvan Awakening']);
    mana(g);
    const [prayers, land] = [field(g, 'Answered Prayers'), field(g, 'Forest')];
    g = spell(g, 'Ogre');
    const [ogre] = g.zones.battlefield.filter((x) => g.objects[x]!.card === 'Ogre');
    expect([is(g, prayers).size, is(g, ogre!).size, is(g, ogre!).subtypes]).toEqual([[3, 3], [3, 3], ['Ogre']]);
    g = spell(g, 'Sylvan Awakening');
    g = until(g, 'bob', 'main1');
    expect([is(g, prayers).types, is(g, land)]).toMatchObject([['Enchantment'], { size: [2, 2], types: ['Creature', 'Land'], has: ['haste', 'indestructible', 'reach'] }]);
    expect(is(until(g, 'alice', 'main1'), land).types).toEqual(['Land']);
  });
});

describe('what an Aura or a static ability makes of it', () => {
  it('Deep Freeze: defender is the one ability it has; blue besides its color', () => {
    let g = game(['Deep Freeze', vanilla('Angel', 'Creature — Angel', '{W}', 'Flying', { power: '4', toughness: '4' })]);
    mana(g);
    const angel = field(g, 'Angel', 'bob');
    g = spell(g, 'Deep Freeze', { targets: [[on(angel)]] });
    expect(is(g, angel)).toMatchObject({ size: [0, 4], subtypes: ['Angel', 'Wall'], colors: ['U', 'W'], has: ['defender'] });
  });

  it('Ultima, Origin of Oblivion: the land makes {C} and nothing else while it has a blight counter', () => {
    let g = game(['Ultima, Origin of Oblivion']);
    const ultima = field(g, 'Ultima, Origin of Oblivion');
    Object.assign(g.objects[ultima]!, { sick: false });
    const forest = field(g, 'Forest', 'bob');
    let s = settle(g, at(on(forest)), (x) => x.pending?.kind === 'declare_attackers');
    s = act(s, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: [{ attacker: ultima, target: { kind: 'player', player: 'bob' } }] } } as Action);
    s = settle(s, { ...at(on(forest)), ...calm });
    expect([is(s, forest).subtypes, is(s, forest).has]).toEqual([[], ['ability']]);
    s = until(s, 'bob', 'main1');
    const made = legalActions(s, 'bob').filter((a) => a.type === 'activate_mana' && a.object === forest);
    expect(made).toHaveLength(1);
    expect(act(s, made[0]!).players.bob!.pool).toMatchObject({ C: 1, G: 0 });
  });

  it("Puca's Eye is the color chosen as it entered", () => {
    let g = game(["Puca's Eye"]);
    mana(g);
    g = spell(g, "Puca's Eye", {}, { choose_option: { kind: 'choose_option', choice: 'R' } as never });
    const [eye] = g.zones.battlefield.filter((x) => g.objects[x]!.card === "Puca's Eye");
    expect(is(g, eye!).colors).toEqual(['R']);
  });

  it("Shade's Breath: each creature has the ability for itself", () => {
    let g = game(["Shade's Breath"]);
    mana(g);
    const [bear, cat] = [field(g, 'Bear'), field(g, 'Cat')];
    g = spell(g, "Shade's Breath");
    const pump = legalActions(g, 'alice').find((a) => a.type === 'activate' && a.object === bear)!;
    g = settle(act(g, pump));
    expect([is(g, bear), is(g, cat)]).toMatchObject([{ size: [3, 3], subtypes: ['Shade'], colors: ['B'] }, { size: [1, 1], subtypes: ['Shade'] }]);
  });
});

describe('Nissa, Steward of Elements', () => {
  it('enters with X loyalty (CR 306.5b), and her lands are 5/5 until the turn ends', () => {
    let g = game(['Nissa, Steward of Elements']);
    mana(g);
    g = settle(cast(g, 'alice', give(g, 'alice', 'Nissa, Steward of Elements', 'hand'), { x: 7 }));
    const nissa = g.zones.battlefield.find((x) => g.objects[x]!.card.startsWith('Nissa'))!;
    expect(g.objects[nissa]!.counters).toEqual({ loyalty: 7 });
    const land = field(g, 'Forest');
    g = nth(g, nissa, 2, { targets: [[on(land)]] });
    expect([is(g, land).size, is(g, land).has, g.objects[nissa]!.counters]).toEqual([[5, 5], ['flying', 'haste'], { loyalty: 1 }]);
    expect(is(until(g, 'bob', 'main1'), land).types).toEqual(['Land']);
  });
});
