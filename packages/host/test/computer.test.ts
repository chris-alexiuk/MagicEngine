import { describe, expect, it } from 'vitest';
import { apply, createGame, Player, type Action, type GameState, type PlayerId } from '@mtg/engine';
import { act, CARDS, give, makeCard, start, toStep } from '../../engine/test/helpers.js';
import { COMPUTER_STOPS, decider, step, type Ctx } from '../src/index.js';

const vanilla = (name: string, power: number, toughness: number, extra: object = {}) => makeCard({ name, type_line: 'Creature — Bear', mana_cost: '{2}', cmc: 2, power: String(power), toughness: String(toughness), ...extra });
const EXTRA = [
  vanilla('Small', 1, 1),
  vanilla('Middle', 3, 3),
  vanilla('Large', 6, 6),
  vanilla('Bird', 2, 2, { oracle_text: 'Flying', keywords: ['Flying'] }),
  makeCard({ name: 'Slay', type_line: 'Instant', mana_cost: '{0}', oracle_text: 'Destroy target creature.' }),
  makeCard({ name: 'Grow', type_line: 'Enchantment — Aura', mana_cost: '{0}', oracle_text: 'Enchant creature\nEnchanted creature gets +2/+2.' }),
  makeCard({ name: 'No', type_line: 'Instant', mana_cost: '{0}', oracle_text: 'Counter target spell.' }),
  makeCard({ name: 'Costly', type_line: 'Sorcery', mana_cost: '{0}', cmc: 6, oracle_text: 'Draw three cards.' }),
  makeCard({ name: 'Marsh', type_line: 'Land', oracle_text: '{T}, Pay 1 life, Sacrifice this land: Search your library for a Plains or Forest card, put it onto the battlefield, then shuffle.' }),
  makeCard({ name: 'Flood', type_line: 'Sorcery', mana_cost: '{0}', oracle_text: 'Destroy all creatures.' }),
];
const forests = Array.from({ length: 40 }, () => 'Forest');
/** Alice's first main phase, nothing but Forests in anybody's deck. */
const board = (): GameState => {
  const g = toStep(start({ decks: { alice: forests, bob: forests } }), 'main1', 'alice');
  g.cards = { ...g.cards, ...Object.fromEntries(EXTRA.map((c) => [c.name, c])) };
  return g;
};
const computer = () => new Player('computer', 'test');
/** What the computer does with a seat until the game waits for somebody else, or is somewhere else. */
function plays(g: GameState, seat: PlayerId, while_: (g: GameState) => boolean = () => true): { g: GameState; did: Action[] } {
  const brain = computer();
  const did: Action[] = [];
  while (decider(g) === seat && while_(g) && did.length < 50) {
    const a = brain.move(g)!.action;
    did.push(a);
    g = act(g, a);
    if (a.type === 'pass') break;
  }
  return { g, did };
}
/** On to Alice's declaration of attackers. */
const toAttack = (g: GameState): GameState => {
  while (g.pending?.kind !== 'declare_attackers') g = act(g, { type: 'pass', player: g.priority! });
  return g;
};
/** Bob, attacked with these, and with these of his own to block with. */
function attacked(life: number, attackers: string[], blockers: string[]): { blocks: number; g: GameState } {
  let g = board();
  const a = attackers.map((n) => give(g, 'alice', n, 'battlefield'));
  for (const n of blockers) give(g, 'bob', n, 'battlefield');
  g.players.bob!.life = life;
  g = toAttack(g);
  g = act(g, { type: 'choose', player: 'alice', answer: { kind: 'declare_attackers', attacks: a.map((attacker) => ({ attacker, target: { kind: 'player', player: 'bob' } })) } });
  while (g.pending?.kind !== 'declare_blockers') g = act(g, { type: 'pass', player: g.priority! });
  const r = plays(g, 'bob', (x) => x.pending?.kind === 'declare_blockers');
  return { blocks: Object.keys(r.g.combat!.blockers).length, g: r.g };
}

describe('the computer as an opponent', () => {
  it('blocks where that kills something for nothing, or saves its life, and not to lose a creature for nothing', () => {
    expect(attacked(40, ['Middle'], ['Large']).blocks).toBe(1);
    expect(attacked(40, ['Large'], ['Small']).blocks).toBe(0);
    expect(attacked(6, ['Large'], ['Small']).blocks).toBe(1);
    // Two at nearly dead: both are stopped, though it costs two creatures.
    expect(attacked(6, ['Large', 'Large'], ['Small', 'Small']).blocks).toBe(2);
  });

  it('attacks whoever that kills with everything, and doesn’t attack into what would eat it', () => {
    const attack = (life: number, mine: string[], theirs: string[]): number => {
      let g = board();
      for (const n of mine) give(g, 'alice', n, 'battlefield');
      for (const n of theirs) give(g, 'bob', n, 'battlefield');
      g.players.bob!.life = life;
      g = toAttack(g);
      const a = computer().move(g)!.action;
      return a.type === 'choose' && a.answer.kind === 'declare_attackers' ? a.answer.attacks.length : -1;
    };
    expect(attack(6, ['Middle', 'Middle', 'Middle'], ['Large'])).toBe(3);
    expect(attack(40, ['Small'], ['Large'])).toBe(0);
    expect(attack(40, ['Bird'], ['Large'])).toBe(1);
  });

  it('aims harm at others and help at itself', () => {
    let g = board();
    const mine = give(g, 'alice', 'Large', 'battlefield');
    const theirs = give(g, 'bob', 'Middle', 'battlefield');
    give(g, 'alice', 'Slay', 'hand');
    give(g, 'alice', 'Grow', 'hand');
    const r = plays(g, 'alice', (x) => !x.stack.length || decider(x) === 'alice');
    const targets = r.did.flatMap((a) => (a.type === 'cast' && a.targets ? [[g.objects[a.object]!.card, a.targets.flat().map((t) => (t.kind === 'object' ? t.object : t.kind))]] : []));
    expect(targets).toContainEqual(['Slay', [theirs]]);
    g = board();
    const own = give(g, 'alice', 'Large', 'battlefield');
    give(g, 'bob', 'Middle', 'battlefield');
    give(g, 'alice', 'Grow', 'hand');
    const grown = plays(g, 'alice').did.find((a) => a.type === 'cast');
    expect(grown).toMatchObject({ targets: [[{ kind: 'object', object: own }]] });
    expect(mine).toBeTruthy();
  });

  it('counters what is worth it, and never its own', () => {
    const answer = (spell: string): string => {
      let g = board();
      g.players.alice!.pool.C = 2;
      const s = give(g, 'alice', spell, 'hand');
      const no = give(g, 'bob', 'No', 'hand');
      g = act(g, { type: 'cast', player: 'alice', object: s });
      g = act(g, { type: 'pass', player: 'alice' });
      const a = computer().move(g)!.action;
      expect(g.objects[no]!.zone).toBe('hand');
      return a.type;
    };
    expect(answer('Costly')).toBe('cast');
    expect(answer('Large')).toBe('pass');
    let g = board();
    give(g, 'alice', 'Costly', 'hand');
    give(g, 'alice', 'No', 'hand');
    const r = plays(g, 'alice');
    expect(r.did.filter((a) => a.type === 'cast')).toHaveLength(1);
    g = r.g;
  });

  it('wipes the board when it is behind on it, not when it is ahead', () => {
    const wipes = (mine: string[], theirs: string[]): boolean => {
      const g = board();
      for (const n of mine) give(g, 'alice', n, 'battlefield');
      for (const n of theirs) give(g, 'bob', n, 'battlefield');
      const f = give(g, 'alice', 'Flood', 'hand');
      return plays(g, 'alice').did.some((a) => a.type === 'cast' && a.object === f);
    };
    expect(wipes([], ['Large', 'Large', 'Large'])).toBe(true);
    expect(wipes(['Large', 'Large'], ['Small'])).toBe(false);
  });

  it('gives up a land that finds another, whatever kinds it names', () => {
    const g = board();
    const marsh = give(g, 'alice', 'Marsh', 'battlefield');
    const r = plays(g, 'alice');
    expect(r.did.some((a) => a.type === 'activate' && a.object === marsh)).toBe(true);
  });

  it('plays a whole table to the end by itself, with nothing it does refused', () => {
    const deck = [...Array.from({ length: 24 }, () => 'Forest'), ...Array.from({ length: 10 }, () => 'Llanowar Elves'), ...Array.from({ length: 16 }, () => 'Grizzly Bears'), ...Array.from({ length: 10 }, () => 'Large')];
    const ids = ['a', 'b', 'c', 'd'];
    const cards = { ...CARDS, ...Object.fromEntries(EXTRA.map((c) => [c.name, c])) };
    let g = createGame({ players: ids.map((id) => ({ id, name: id, deck })), cards, format: 'constructed', seed: 5 }).state;
    const ctx: Ctx = { stops: Object.fromEntries(ids.map((p) => [p, COMPUTER_STOPS])), passUntil: null, dummies: new Set() };
    const brains = new Map(ids.map((p) => [p, new Player('computer', p)]));
    let n = 0;
    while (!g.over && n++ < 6000) {
      const a = brains.get(decider(g)!)!.move(g)!.action;
      const r = step(g, a, ctx);
      if (!r.ok) throw new Error(`${JSON.stringify(a)}: ${r.error}`);
      g = r.applied.state;
    }
    expect(g.over).toBe(true);
    expect(apply(g, { type: 'pass', player: 'a' }).ok).toBe(false);
  }, 60_000);
});
