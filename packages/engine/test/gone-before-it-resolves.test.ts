import { describe, expect, it } from 'vitest';
import type { ChoiceAnswer, GameState, Target } from '../src/index.js';
import { act, give, makeCard, passRound, start, toStep } from './helpers.js';

// An ability goes on without its source (CR 113.7a). What it asks about the source — was it kicked, is it tapped, how many
// counters are on it, what was it attacking, what is it attached to, which type was chosen for it — is answered as it last
// existed on the battlefield (CR 608.2h), and an intervening "if" is checked the same way (CR 603.4). Found in December 2026
// by resolving every ability of every fully automatic card twice, once with its source gone (scripts/in-response.ts).

const CARDS = [
  makeCard({ name: 'Gatekeeper of Malakir', type_line: 'Creature — Vampire Warrior', mana_cost: '{B}{B}', cmc: 2, power: '2', toughness: '2', oracle_text: 'Kicker {B} (You may pay an additional {B} as you cast this spell.)\nWhen this creature enters, if it was kicked, target player sacrifices a creature of their choice.' }),
  makeCard({ name: 'Rocco, Cabaretti Caterer', type_line: 'Legendary Creature — Elf Druid', mana_cost: '{X}{R}{G}{W}', cmc: 3, power: '3', toughness: '1', oracle_text: 'When Rocco enters, if you cast it, you may search your library for a creature card with mana value X or less, put it onto the battlefield, then shuffle.' }),
  makeCard({ name: 'Howling Mine', type_line: 'Artifact', mana_cost: '{2}', cmc: 2, oracle_text: "At the beginning of each player's draw step, if this artifact is untapped, that player draws an additional card." }),
  makeCard({ name: 'Archfiend of the Dross', type_line: 'Creature — Phyrexian Demon', mana_cost: '{2}{B}{B}', cmc: 4, power: '6', toughness: '6', oracle_text: 'Flying\nThis creature enters with four oil counters on it.\nAt the beginning of your upkeep, remove an oil counter from this creature. Then if it has no oil counters on it, you lose the game.\nWhenever a creature an opponent controls dies, its controller loses 2 life.' }),
  makeCard({ name: 'Scorch Spitter', type_line: 'Creature — Elemental Lizard', mana_cost: '{R}', cmc: 1, power: '1', toughness: '1', oracle_text: "Whenever this creature attacks, it deals 1 damage to the player or planeswalker it's attacking." }),
  makeCard({ name: 'Heart-Piercer Bow', type_line: 'Artifact — Equipment', mana_cost: '{2}', cmc: 2, oracle_text: 'Whenever equipped creature attacks, this Equipment deals 1 damage to target creature defending player controls.\nEquip {1} ({1}: Attach to target creature you control. Equip only as a sorcery.)' }),
  makeCard({ name: 'Kindred Boon', type_line: 'Enchantment', mana_cost: '{2}{W}{W}', cmc: 4, oracle_text: 'As this enchantment enters, choose a creature type.\n{1}{W}: Put a divinity counter on target creature you control of the chosen type.\nEach creature you control with a divinity counter on it has indestructible.' }),
  makeCard({ name: 'Dance with Devils', type_line: 'Instant', mana_cost: '{3}{R}', cmc: 4, oracle_text: "Create two 1/1 red Devil creature tokens. They have \"When this token dies, it deals 1 damage to any target.\"" }),
  makeCard({ name: 'Moon-Circuit Hacker', type_line: 'Enchantment Creature — Human Ninja', mana_cost: '{1}{U}', cmc: 2, power: '2', toughness: '1', oracle_text: 'Ninjutsu {U} ({U}, Return an unblocked attacker you control to hand: Put this card onto the battlefield from your hand tapped and attacking.)\nWhenever this creature deals combat damage to a player, you may draw a card. If you do, discard a card unless this creature entered this turn.' }),
  makeCard({ name: 'Blazing Sunsteel', type_line: 'Artifact — Equipment', mana_cost: '{1}{R}', cmc: 2, oracle_text: 'Equipped creature gets +1/+0 for each opponent you have.\nWhenever equipped creature is dealt damage, it deals that much damage to any target.\nEquip {4}' }),
  makeCard({ name: 'Binding Agony', type_line: 'Enchantment — Aura', mana_cost: '{1}{B}', cmc: 2, oracle_text: "Enchant creature\nWhenever enchanted creature is dealt damage, this Aura deals that much damage to that creature's controller." }),
  makeCard({ name: 'Gimli, Counter of Kills', type_line: 'Legendary Creature — Dwarf Warrior', mana_cost: '{3}{R}', cmc: 4, power: '4', toughness: '3', oracle_text: "Trample\nWhenever a creature an opponent controls dies, Gimli deals 1 damage to that creature's controller." }),
  makeCard({ name: 'Hangarback Walker', type_line: 'Artifact Creature — Construct', mana_cost: '{X}{X}', cmc: 0, power: '0', toughness: '0', oracle_text: 'This creature enters with X +1/+1 counters on it.\nWhen this creature dies, create a 1/1 colorless Thopter artifact creature token with flying for each +1/+1 counter on this creature.\n{1}, {T}: Put a +1/+1 counter on this creature.' }),
  makeCard({ name: 'Arcbound Worker', type_line: 'Artifact Creature — Construct', mana_cost: '{1}', cmc: 1, power: '0', toughness: '0', oracle_text: 'Modular 1 (This creature enters with a +1/+1 counter on it. When it dies, you may put its +1/+1 counters on target artifact creature.)' }),
  // --- helpers ---
  makeCard({ name: 'Undo', type_line: 'Instant', mana_cost: '{0}', cmc: 0, oracle_text: 'Destroy target permanent.' }),
  makeCard({ name: 'Bear', type_line: 'Creature — Bear', mana_cost: '{1}{G}', cmc: 2, power: '2', toughness: '2', oracle_text: 'Haste' }),
  makeCard({ name: 'Blast', type_line: 'Instant', mana_cost: '{0}', cmc: 0, oracle_text: 'Blast deals 6 damage to target creature.' }),
  makeCard({ name: 'Pup', type_line: 'Creature — Dog', mana_cost: '{0}', cmc: 0, power: '1', toughness: '1' }),
];

const obj = (object: string): Target => ({ kind: 'object', object });
const bob: Target = { kind: 'player', player: 'bob' };
const setup = (step: 'main1' | 'upkeep' = 'main1'): GameState => rich(toStep(start({ extra: CARDS }), step, 'alice'));
/** Alice has mana enough. */
function rich(g: GameState): GameState {
  return { ...g, players: { ...g.players, alice: { ...g.players.alice!, pool: { W: 20, U: 20, B: 20, R: 20, G: 20, C: 20 } } } };
}
const usual = (g: GameState, aim: Target): ChoiceAnswer => {
  const p = g.pending!;
  if (p.kind === 'trigger_targets') return { kind: 'trigger_targets', targets: [[aim]] };
  if (p.kind === 'may') return { kind: 'may', yes: true };
  if (p.kind === 'search') return { kind: 'search', objects: aim.kind === 'object' ? [aim.object] : [] };
  return { kind: 'choose_objects', objects: (p as { candidates: string[] }).candidates.slice(0, 1) };
};
/** Passes until the stack holds no more than `down` things. */
function settle(g: GameState, aim: Target = bob, down = 0): GameState {
  for (let i = 0; i < 80 && (g.stack.length > down || g.pending); i++) g = g.pending ? act(g, { type: 'choose', player: g.pending.player, answer: usual(g, aim) }) : act(g, { type: 'pass', player: g.priority! });
  return g;
}
/** The top spell resolves and its triggers go on the stack, aimed at `aim`. */
function entered(g: GameState, aim: Target = bob): GameState {
  const n = g.stack.length;
  g = act(act(g, { type: 'pass', player: g.priority! }), { type: 'pass', player: g.priority === 'alice' ? 'bob' : 'alice' });
  while (g.pending) g = act(g, { type: 'choose', player: g.pending.player, answer: usual(g, aim) });
  expect(g.stack).toHaveLength(n);
  return g;
}
/** Alice destroys `what` in response, and everything still on the stack then resolves. */
function without(g: GameState, what: string, aim: Target = bob): GameState {
  const waiting = g.stack.length;
  expect(waiting).toBeGreaterThan(0);
  if (g.priority !== 'alice') g = act(g, { type: 'pass', player: g.priority! });
  g = act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Undo', 'hand'), targets: [[obj(what)]] });
  g = settle(g, aim, waiting);
  expect(g.objects[what]?.zone).not.toBe('battlefield');
  return settle(g, aim);
}
const attack = (ids: string[]) => ({ type: 'choose' as const, player: 'alice', answer: { kind: 'declare_attackers' as const, attacks: ids.map((attacker) => ({ attacker, target: { kind: 'player' as const, player: 'bob' } })) } });
const hand = (g: GameState, p: string): number => (g.zones.hand as Record<string, string[]>)[p]!.length;

describe('the source is gone before its ability resolves', () => {
  it('Gatekeeper of Malakir was kicked', () => {
    let g = setup();
    const bear = give(g, 'bob', 'Bear', 'battlefield');
    const keeper = give(g, 'alice', 'Gatekeeper of Malakir', 'hand');
    g = entered(act(g, { type: 'cast', player: 'alice', object: keeper, extras: ['kicker'], autoTap: true }));
    g = without(g, keeper);
    expect(g.objects[bear]!.zone).toBe('graveyard');
  });

  it('Rocco was cast, for that X', () => {
    let g = setup();
    const rocco = give(g, 'alice', 'Rocco, Cabaretti Caterer', 'hand');
    const bear = give(g, 'alice', 'Bear', 'library');
    g = entered(act(g, { type: 'cast', player: 'alice', object: rocco, x: 2, autoTap: true }));
    g = without(g, rocco, obj(bear));
    expect(g.objects[bear]!.zone).toBe('battlefield');
  });

  it('Howling Mine was untapped as it left — or tapped', () => {
    for (const tapped of [false, true]) {
      let g = setup('upkeep');
      const mine = give(g, 'alice', 'Howling Mine', 'battlefield');
      while (g.step !== 'draw') g = act(g, { type: 'pass', player: g.priority! });
      expect(g.stack).toHaveLength(1);
      const before = hand(g, 'alice');
      if (tapped) g = { ...g, objects: { ...g.objects, [mine]: { ...g.objects[mine]!, tapped: true } } };
      g = without(g, mine);
      expect(hand(g, 'alice') - before).toBe(tapped ? 0 : 1);
    }
  });

  it('Archfiend of the Dross still had oil counters', () => {
    let g = toStep(start({ extra: CARDS }), 'end', 'bob');
    const fiend = give(g, 'alice', 'Archfiend of the Dross', 'battlefield');
    g = { ...g, objects: { ...g.objects, [fiend]: { ...g.objects[fiend]!, counters: { oil: 4 } } } };
    g = toStep(g, 'upkeep', 'alice');
    expect(g.stack).toHaveLength(1);
    g = without(g, fiend);
    expect(g.players.alice!.lost).toBeFalsy();
  });

  it('Scorch Spitter was attacking Bob', () => {
    let g = setup();
    const spitter = give(g, 'alice', 'Scorch Spitter', 'battlefield');
    g = act(passRound(toStep(g, 'beginning_of_combat')), attack([spitter]));
    g = without(g, spitter);
    expect(g.players.bob!.life).toBe(19);
  });

  it('Heart-Piercer Bow: the defending player is still the one the equipped creature attacked — with the Bow gone, or the creature', () => {
    for (const gone of ['bow', 'bear'] as const) {
      let g = setup();
      const it = { bear: give(g, 'alice', 'Bear', 'battlefield'), bow: give(g, 'alice', 'Heart-Piercer Bow', 'battlefield') };
      const pup = give(g, 'bob', 'Pup', 'battlefield');
      g = { ...g, objects: { ...g.objects, [it.bow]: { ...g.objects[it.bow]!, attachedTo: { id: it.bear, zcc: g.objects[it.bear]!.zcc } } } };
      g = act(passRound(toStep(g, 'beginning_of_combat')), attack([it.bear]));
      while (g.pending) g = act(g, { type: 'choose', player: g.pending.player, answer: usual(g, obj(pup)) });
      g = without(g, it[gone], obj(pup));
      expect(g.objects[pup]!.zone).toBe('graveyard');
    }
  });

  it('Kindred Boon: the type chosen as it entered is still the chosen type', () => {
    let g = setup();
    const bear = give(g, 'alice', 'Bear', 'battlefield');
    const boon = give(g, 'alice', 'Kindred Boon', 'battlefield');
    g = { ...g, objects: { ...g.objects, [boon]: { ...g.objects[boon]!, chosen: { creatureType: 'Bear' } } } };
    g = act(rich(g), { type: 'activate', player: 'alice', object: boon, ability: 0, targets: [[obj(bear)]], autoTap: true });
    g = without(g, boon);
    expect(g.objects[bear]!.counters.divinity).toBe(1);
  });

  it('Moon-Circuit Hacker entered this turn, so nothing is discarded', () => {
    let g = setup();
    const hacker = give(g, 'alice', 'Moon-Circuit Hacker', 'battlefield');
    g = act(passRound(toStep(g, 'beginning_of_combat')), attack([hacker]));
    g = { ...g, turnLog: { ...g.turnLog, entered: { alice: [hacker] } } };
    for (let i = 0; i < 20 && !g.stack.length; i++) g = g.pending ? act(g, { type: 'choose', player: g.pending.player, answer: { kind: 'declare_blockers', blocks: [] } }) : act(g, { type: 'pass', player: g.priority! });
    const before = hand(g, 'alice');
    g = without(g, hacker);
    expect(hand(g, 'alice') - before).toBe(1);
  });

  it('A Devil token has died and ceased to exist (CR 704.5d): it deals its damage all the same', () => {
    let g = setup();
    g = settle(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Dance with Devils', 'hand'), autoTap: true }));
    const devil = g.zones.battlefield.find((id) => g.objects[id]!.token)!;
    g = act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Undo', 'hand'), targets: [[obj(devil)]] });
    g = settle(g);
    expect(g.objects[devil]).toBeUndefined();
    expect(g.players.bob!.life).toBe(19);
  });

  it('"Whenever equipped creature is dealt damage, it …": the creature it was on, dead of that damage', () => {
    for (const [name, aim] of [['Blazing Sunsteel', bob], ['Binding Agony', undefined]] as const) {
      let g = setup();
      const bear = give(g, 'bob', 'Bear', 'battlefield');
      const it = give(g, 'alice', name, 'battlefield');
      g = { ...g, objects: { ...g.objects, [it]: { ...g.objects[it]!, attachedTo: { id: bear, zcc: g.objects[bear]!.zcc } } } };
      g = settle(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Blast', 'hand'), targets: [[obj(bear)]] }), aim);
      expect(g.objects[bear]!.zone).toBe('graveyard');
      expect(g.players.bob!.life).toBe(14);
    }
  });

  it('"Whenever a creature dies, its controller …": who controlled it as it died — a token, or a stolen creature', () => {
    // A token has ceased to exist by the time the ability resolves.
    let g = setup();
    give(g, 'alice', 'Gimli, Counter of Kills', 'battlefield');
    const token = give(g, 'bob', 'Bear', 'battlefield');
    g = { ...g, objects: { ...g.objects, [token]: { ...g.objects[token]!, token: true } }, fleeting: [...(g.fleeting ?? []), token] };
    g = settle(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Undo', 'hand'), targets: [[obj(token)]] }));
    expect(g.objects[token]).toBeUndefined();
    expect(g.players.bob!.life).toBe(19);
    // Alice's card, under Bob's control as it dies: it goes to Alice's graveyard, and Bob controlled it.
    g = setup();
    give(g, 'alice', 'Gimli, Counter of Kills', 'battlefield');
    const stolen = give(g, 'alice', 'Bear', 'battlefield');
    g = { ...g, objects: { ...g.objects, [stolen]: { ...g.objects[stolen]!, controller: 'bob', baseController: 'bob' } } };
    g = settle(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Undo', 'hand'), targets: [[obj(stolen)]] }));
    expect(g.zones.graveyard.alice).toContain(stolen);
    expect([g.players.alice!.life, g.players.bob!.life]).toEqual([20, 19]);
  });

  it('a token copy of Hangarback Walker, or of a modular creature, still had its counters as it died', () => {
    let g = setup();
    const worker = give(g, 'alice', 'Arcbound Worker', 'battlefield');
    const [walker, heir] = [give(g, 'alice', 'Hangarback Walker', 'battlefield'), give(g, 'alice', 'Hangarback Walker', 'battlefield')];
    const token = (id: string, n: number) => ({ ...g.objects[id]!, token: true as const, counters: { '+1/+1': n } });
    g = { ...g, objects: { ...g.objects, [worker]: token(worker, 1), [walker]: token(walker, 3), [heir]: { ...g.objects[heir]!, counters: { '+1/+1': 1 } } }, fleeting: [...(g.fleeting ?? []), worker, walker] };
    const before = g.zones.battlefield.length;
    g = settle(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Undo', 'hand'), targets: [[obj(walker)]] }));
    expect(g.objects[walker]).toBeUndefined();
    expect(g.zones.battlefield).toHaveLength(before - 1 + 3);
    g = settle(act(g, { type: 'cast', player: 'alice', object: give(g, 'alice', 'Undo', 'hand'), targets: [[obj(worker)]] }), obj(heir));
    expect(g.objects[heir]!.counters['+1/+1']).toBe(2);
  });
});
