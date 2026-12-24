import { describe, expect, it } from 'vitest';
import { chars, type ChoiceAnswer, type GameState, type Target } from '../src/index.js';
import { act, give, illegal, makeCard, passRound, start, toStep } from './helpers.js';

// "Other creatures", said by something that isn't a creature, are other than what the sentence is about: the enchanted
// creature, the target, the tokens just created, the land that entered (compiler: grammar/other.ts). Found in December
// 2026 by reading every card of the benchmark's decks against what it compiled to.

const CARDS = [
  makeCard({ name: "Chandra's Ignition", type_line: 'Sorcery', mana_cost: '{3}{R}{R}', cmc: 5, oracle_text: 'Target creature you control deals damage equal to its power to each other creature and each opponent.' }),
  makeCard({ name: 'Martial Coup', type_line: 'Sorcery', mana_cost: '{X}{W}{W}', cmc: 2, oracle_text: 'Create X 1/1 white Soldier creature tokens. If X is 5 or more, destroy all other creatures.' }),
  makeCard({ name: 'Valakut, the Molten Pinnacle', type_line: 'Land', mana_cost: '', cmc: 0, oracle_text: 'This land enters tapped.\nWhenever a Mountain you control enters, if you control at least five other Mountains, you may have this land deal 3 damage to any target.\n{T}: Add {R}.' }),
  makeCard({ name: 'Paladin Class', type_line: 'Enchantment — Class', mana_cost: '{W}', cmc: 1, oracle_text: '(Gain the next level as a sorcery to add its ability.)\nSpells your opponents cast during your turn cost {1} more to cast.\n{2}{W}: Level 2\nCreatures you control get +1/+1.\n{4}{W}: Level 3\nWhenever you attack, until end of turn, target attacking creature gets +1/+1 for each other attacking creature and gains double strike.' }),
  makeCard({ name: 'Bravado', type_line: 'Enchantment — Aura', mana_cost: '{1}{R}', cmc: 2, oracle_text: 'Enchant creature\nEnchanted creature gets +1/+1 for each other creature you control.' }),
  makeCard({ name: 'Vampirism', type_line: 'Enchantment — Aura', mana_cost: '{1}{B}', cmc: 2, oracle_text: "Enchant creature\nWhen this Aura enters, draw a card at the beginning of the next turn's upkeep.\nEnchanted creature gets +1/+1 for each other creature you control.\nOther creatures you control get -1/-1." }),
  makeCard({ name: "In Oketra's Name", type_line: 'Instant', mana_cost: '{1}{W}', cmc: 2, oracle_text: 'Zombies you control get +2/+1 until end of turn. Other creatures you control get +1/+1 until end of turn.' }),
  makeCard({ name: 'Intimidation Bolt', type_line: 'Instant', mana_cost: '{1}{R}{W}', cmc: 3, oracle_text: "Intimidation Bolt deals 3 damage to target creature. Other creatures can't attack this turn." }),
  makeCard({ name: 'Run', type_line: 'Instant', mana_cost: '{3}{R}{G}', cmc: 5, oracle_text: 'Attacking creatures you control get +1/+0 until end of turn for each other attacking creature.' }),
  makeCard({ name: 'Command the Stage', type_line: 'Sorcery', mana_cost: '{2}{R}', cmc: 3, oracle_text: 'Create a 2/2 colorless Wizard Soldier creature token named Cadet, then put a +1/+1 counter on each other Wizard token you control.' }),
  makeCard({ name: 'Invent', type_line: 'Instant', mana_cost: '{4}{U}{R}', cmc: 6, oracle_text: 'Search your library for an instant card and/or a sorcery card, reveal them, put them into your hand, then shuffle.' }),
  // --- helpers ---
  makeCard({ name: 'Bear', type_line: 'Creature — Bear', mana_cost: '{1}{G}', cmc: 2, power: '2', toughness: '2', oracle_text: 'Haste' }),
  makeCard({ name: 'Ogre', type_line: 'Creature — Ogre', mana_cost: '{4}', cmc: 4, power: '5', toughness: '5' }),
  makeCard({ name: 'Ghoul', type_line: 'Creature — Zombie', mana_cost: '{1}{B}', cmc: 2, power: '2', toughness: '2' }),
  makeCard({ name: 'Peak', type_line: 'Basic Land — Mountain', mana_cost: '', cmc: 0, oracle_text: '({T}: Add {R}.)' }),
  makeCard({ name: 'Trick', type_line: 'Instant', mana_cost: '{0}', cmc: 0, oracle_text: 'You gain 1 life.' }),
  makeCard({ name: 'Rite', type_line: 'Sorcery', mana_cost: '{0}', cmc: 0, oracle_text: 'You gain 1 life.' }),
];

const obj = (object: string): Target => ({ kind: 'object', object });
const bob: Target = { kind: 'player', player: 'bob' };
/** Alice has mana enough. */
const rich = (g: GameState): GameState => ({ ...g, players: { ...g.players, alice: { ...g.players.alice!, pool: { W: 20, U: 20, B: 20, R: 20, G: 20, C: 20 } } } });
const setup = (): GameState => {
  const g = toStep(start({ extra: CARDS }), 'main1', 'alice');
  return rich(g);
};
/** Everyone passes until the stack is empty; a trigger is aimed at `aim`. */
function settle(g: GameState, aim: Target = bob, answer: (g: GameState) => ChoiceAnswer | undefined = () => undefined): GameState {
  for (let i = 0; i < 80 && (g.stack.length || g.pending); i++) {
    const p = g.pending;
    if (!p) g = act(g, { type: 'pass', player: g.priority! });
    else g = act(g, { type: 'choose', player: p.player, answer: answer(g) ?? (p.kind === 'trigger_targets' ? { kind: 'trigger_targets', targets: [[aim]] } : p.kind === 'may' ? { kind: 'may', yes: true } : { kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 1) }) });
  }
  return g;
}
const cast = (g: GameState, name: string, targets: string[] = [], x?: number): GameState =>
  settle(act((g = rich(g)), { type: 'cast', player: 'alice', object: give(g, 'alice', name, 'hand'), autoTap: true, ...(x === undefined ? {} : { x }), ...(targets.length ? { targets: targets.map((t) => [obj(t)]) } : {}) }));
const pt = (g: GameState, id: string): string => `${chars(g, g.objects[id]!).power}/${chars(g, g.objects[id]!).toughness}`;
const attack = (g: GameState, ids: string[]) => ({ type: 'choose' as const, player: 'alice', answer: { kind: 'declare_attackers' as const, attacks: ids.map((attacker) => ({ attacker, target: { kind: 'player' as const, player: 'bob' } })) } });
const inPlay = (g: GameState, name: string): string[] => g.zones.battlefield.filter((id) => chars(g, g.objects[id]!).name === name);

describe('"other" than what the sentence is about', () => {
  it("Chandra's Ignition: the creature deals no damage to itself", () => {
    let g = setup();
    const ogre = give(g, 'alice', 'Ogre', 'battlefield');
    const bears = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'bob', 'Bear', 'battlefield')];
    g = cast(g, "Chandra's Ignition", [ogre]);
    expect(g.objects[ogre]!.damage).toBe(0);
    expect(bears.map((b) => g.objects[b]!.zone)).toEqual(['graveyard', 'graveyard']);
    expect(g.players.bob!.life).toBe(15);
  });

  it('Martial Coup: the Soldiers it created stay', () => {
    let g = setup();
    const ogre = give(g, 'bob', 'Ogre', 'battlefield');
    g = cast(g, 'Martial Coup', [], 5);
    expect(g.objects[ogre]!.zone).toBe('graveyard');
    expect(g.zones.battlefield.filter((id) => g.objects[id]!.token)).toHaveLength(5);
  });

  it('Valakut: five Mountains besides the one that enters', () => {
    const life = (others: number): number => {
      let g = setup();
      give(g, 'alice', 'Valakut, the Molten Pinnacle', 'battlefield');
      for (let i = 0; i < others; i++) give(g, 'alice', 'Peak', 'battlefield');
      g = settle(act(g, { type: 'play_land', player: 'alice', object: give(g, 'alice', 'Peak', 'hand') }));
      return g.players.bob!.life;
    };
    expect(life(4)).toBe(20);
    expect(life(5)).toBe(17);
  });

  it('Auras: Bravado and Vampirism count, and shrink, those besides the enchanted creature', () => {
    let g = setup();
    const [bear, ogre] = [give(g, 'alice', 'Bear', 'battlefield'), give(g, 'alice', 'Ogre', 'battlefield')];
    give(g, 'alice', 'Ghoul', 'battlefield');
    g = cast(g, 'Bravado', [bear]);
    expect(pt(g, bear)).toBe('4/4');
    g = cast(g, 'Vampirism', [bear]);
    expect([pt(g, bear), pt(g, ogre)]).toEqual(['6/6', '4/4']);
  });

  it('attackers: Paladin Class and Run count the others', () => {
    let g = setup();
    const three = ['Bear', 'Bear', 'Ogre'].map((n) => give(g, 'alice', n, 'battlefield'));
    const paladin = give(g, 'alice', 'Paladin Class', 'battlefield');
    g.objects[paladin]!.classLevel = 3;
    g = act(passRound(toStep(g, 'beginning_of_combat')), attack(g, three));
    g = settle(g, obj(three[0]!));
    // (Level 2 gives each of them +1/+1.)
    expect(three.map((id) => pt(g, id))).toEqual(['5/5', '3/3', '6/6']);
    g = cast(g, 'Run');
    expect(three.map((id) => pt(g, id))).toEqual(['7/5', '5/3', '8/6']);
  });

  it("In Oketra's Name: a Zombie gets one bonus, not both", () => {
    let g = setup();
    const [ghoul, bear] = [give(g, 'alice', 'Ghoul', 'battlefield'), give(g, 'alice', 'Bear', 'battlefield')];
    g = cast(g, "In Oketra's Name");
    expect([pt(g, ghoul), pt(g, bear)]).toEqual(['4/3', '3/3']);
  });

  it("Intimidation Bolt: what it dealt damage to can attack; the others can't, nor can one that enters later (CR 611.2c)", () => {
    let g = setup();
    const [ogre, bear] = [give(g, 'alice', 'Ogre', 'battlefield'), give(g, 'alice', 'Bear', 'battlefield')];
    g = cast(g, 'Intimidation Bolt', [ogre]);
    const late = give(g, 'alice', 'Bear', 'battlefield');
    g = passRound(toStep(g, 'beginning_of_combat'));
    for (const b of [bear, late]) expect(illegal(g, attack(g, [b]))).toBeTruthy();
    expect(act(g, attack(g, [ogre])).combat?.attackers[ogre]).toBeTruthy();
  });

  it('Command the Stage: the counters go on the Wizards that were there', () => {
    let g = setup();
    g = cast(cast(g, 'Command the Stage'), 'Command the Stage');
    expect(inPlay(g, 'Cadet').map((id) => pt(g, id)).sort()).toEqual(['2/2', '3/3']);
  });

  it('Invent: an instant card and a sorcery card', () => {
    let g = setup();
    const both = ['Trick', 'Rite'].map((n) => give(g, 'alice', n, 'library'));
    g = settle(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Invent', 'hand'), autoTap: true }), bob, (s) =>
      s.pending!.kind === 'search' ? { kind: 'search', objects: both } : undefined);
    expect(both.map((id) => g.objects[id]!.zone)).toEqual(['hand', 'hand']);
  });
});
