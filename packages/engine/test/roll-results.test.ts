import { describe, expect, it } from 'vitest';
import type { Action, GameEvent, GameState } from '../src/index.js';
import { act, actWithEvents, give } from './helpers.js';
import { vanilla } from './cedh.js';
import { free, game, onTop, tokens, use, zone, type Kinds } from './printed.js';

/** Which result is meant, what is added, and what a roll sets off (CR 706), on the cards as printed. */
type Rolled = Extract<GameEvent, { type: 'die_rolled' }>;
const rolls = (l: GameEvent[]) => l.filter((e): e is Rolled => e.type === 'die_rolled').map((e) => e.result);
/** Played to the end, with every event on the way. */
function play(g: GameState, action: Action, replies: Kinds = {}): { g: GameState; events: GameEvent[]; rolls: number[] } {
  const events: GameEvent[] = [];
  const step = (a: Action) => {
    const r = actWithEvents(g, a);
    events.push(...r.events);
    g = r.state;
  };
  step(action);
  for (let i = 0; i < 100 && (g.stack.length || g.pending); i++) {
    const p = g.pending;
    if (!p) step({ type: 'pass', player: g.priority! });
    else {
      const r = replies[p.kind];
      if (!r) throw new Error(`asked for ${p.kind}: ${JSON.stringify(p).slice(0, 300)}`);
      step({ type: 'choose', player: p.player, answer: typeof r === 'function' ? r(p, g) : r } as Action);
    }
  }
  return { g, events, rolls: rolls(events) };
}
const cast = (g: GameState, name: string, more: object = {}): Action => ({ type: 'cast', player: 'alice', object: give(g, 'alice', name, 'hand'), autoTap: true, ...more }) as Action;
const nth = (n: number): Kinds => ({ choose_option: (p) => ({ kind: 'choose_option', choice: (p as { options: string[] }).options[n]! }) as never });
const seeds = (names: Parameters<typeof game>[0], n: number, f: (g: GameState) => void) => {
  for (let seed = 1; seed <= n; seed++) {
    const g = game(names);
    g.rng = seed * 7919;
    f(g);
  }
};

describe('two results, one of them chosen', () => {
  it('Grave Endeavor: the chosen one is counters, the other one life', () => {
    seeds([free('Grave Endeavor')], 4, (g) => {
      const bear = give(g, 'alice', 'Bear', 'graveyard');
      const first = play(g, cast(g, 'Grave Endeavor'), { ...nth(0), choose_objects: { kind: 'choose_objects', objects: [bear] } });
      expect(first.rolls).toHaveLength(2);
      const chosen = first.g.objects[bear]!.counters['+1/+1'];
      expect(first.rolls).toContain(chosen);
      const other = first.rolls[0]! + first.rolls[1]! - chosen!;
      expect([first.g.players.alice!.life, first.g.players.bob!.life]).toEqual([20 + other, 20 - other]);
    });
  });

  it('Valiant Endeavor: creatures at least that big, and Knights for the other', () => {
    seeds([free('Valiant Endeavor')], 4, (g) => {
      const all = [give(g, 'bob', 'Cat', 'battlefield'), give(g, 'bob', 'Ogre', 'battlefield'), give(g, 'alice', 'Giant', 'battlefield')];
      const r = play(g, cast(g, 'Valiant Endeavor'), nth(1));
      const knights = tokens(r.g, 'alice', 'Knight').length;
      const chosen = r.rolls[0]! + r.rolls[1]! - knights;
      expect(r.rolls).toContain(chosen);
      expect(all.map((x) => zone(r.g, x))).toEqual([1, 3, 5].map((p) => (p >= chosen ? 'graveyard' : 'battlefield')));
    });
  });
});

describe('results that are counted', () => {
  it('Circuits Act: a token for each different result; Pixie Guide rolls one more and ignores the lowest', () => {
    seeds([free('Circuits Act'), 'Pixie Guide', 'Brazen Dwarf'], 6, (g) => {
      const spell = cast(g, 'Circuits Act');
      const plain = play(structuredClone(g), spell);
      expect(plain.rolls).toHaveLength(3);
      expect(tokens(plain.g, 'alice', 'Clown Robot')).toHaveLength(new Set(plain.rolls).size);
      // "Whenever you roll one or more dice": once for the three of them.
      const dwarf = structuredClone(g);
      give(dwarf, 'alice', 'Brazen Dwarf', 'battlefield');
      expect(play(dwarf, spell).g.players.bob!.life).toBe(19);
      const more = structuredClone(g);
      give(more, 'alice', 'Pixie Guide', 'battlefield');
      const helped = play(more, spell);
      expect(helped.rolls).toHaveLength(3);
      expect(Math.min(...helped.rolls)).toBeGreaterThanOrEqual(Math.min(...plain.rolls));
    });
  });

  it('Luck Bobblehead: a die for each Bobblehead, a tapped Treasure for each even one', () => {
    seeds(['Luck Bobblehead'], 4, (g) => {
      const [one] = [give(g, 'alice', 'Luck Bobblehead', 'battlefield'), give(g, 'alice', 'Luck Bobblehead', 'battlefield'), give(g, 'alice', 'Luck Bobblehead', 'battlefield')];
      g.players.alice!.pool.C = 1;
      const events: GameEvent[] = [];
      let s = use(g, 'alice', one!, /Roll X/);
      while (s.stack.length) {
        const r = actWithEvents(s, { type: 'pass', player: s.priority! });
        events.push(...r.events);
        s = r.state;
      }
      expect(rolls(events)).toHaveLength(3);
      const treasures = tokens(s, 'alice', 'Treasure');
      expect(treasures).toHaveLength(rolls(events).filter((r) => r % 2 === 0).length);
      expect(treasures.every((t) => s.objects[t]!.tapped)).toBe(true);
      expect(s.over).toBeFalsy();
    });
  });
});

describe('what is added, and the natural result (CR 706.2)', () => {
  it('Diviner’s Portent: the cards in hand are added; the natural result is what the die showed', () => {
    seeds([free("Diviner's Portent"), 'Critical Hit', 'Netherese Puzzle-Ward'], 5, (g) => {
      const spell = cast(g, "Diviner's Portent", { x: 0 });
      const hand = g.zones.hand.alice!.length - 1;
      const r = play(g, spell);
      const roll = r.events.find((e): e is Rolled => e.type === 'die_rolled')!;
      expect(roll.result).toBe(roll.natural + hand);
      expect(roll.natural).toBeGreaterThanOrEqual(1);
      expect(roll.natural).toBeLessThanOrEqual(20);
    });
  });

  it('Critical Hit comes back for a natural 20 only', () => {
    let twenties = 0;
    seeds([vanilla('Gamble', 'Sorcery', '{0}', 'Roll a d20 and add the number of lands you control.\n1—40 | You gain 1 life.'), 'Critical Hit'], 60, (g) => {
      for (let i = 0; i < 4; i++) give(g, 'alice', 'Mountain', 'battlefield');
      const hit = give(g, 'alice', 'Critical Hit', 'graveyard');
      const r = play(g, cast(g, 'Gamble'));
      const natural = r.events.find((e): e is Rolled => e.type === 'die_rolled')!.natural;
      twenties += Number(natural === 20);
      expect(zone(r.g, hit)).toBe(natural === 20 ? 'hand' : 'graveyard');
    });
    expect(twenties).toBeGreaterThan(0);
  });

  it('Farideh: one trigger for the roll, and a card if any result was 10 or higher', () => {
    seeds([vanilla('Handful', 'Sorcery', '{0}', 'Roll three d12.'), "Farideh, Devil's Chosen"], 8, (g) => {
      give(g, 'alice', "Farideh, Devil's Chosen", 'battlefield');
      const a = cast(g, 'Handful');
      const before = g.zones.hand.alice!.length - 1;
      const r = play(g, a);
      expect(r.rolls).toHaveLength(3);
      expect(r.g.zones.hand.alice!.length - before).toBe(Math.max(...r.rolls) >= 10 ? 1 : 0);
    });
  });
});

describe('tables and mana', () => {
  it('Swarming Goblins: "two of those tokens" are the Goblins of the first row', () => {
    seeds([free('Swarming Goblins')], 8, (g) => {
      const r = play(g, cast(g, 'Swarming Goblins'));
      const n = r.rolls[0]! >= 20 ? 3 : r.rolls[0]! >= 10 ? 2 : 1;
      expect(tokens(r.g, 'alice', 'Goblin')).toHaveLength(n);
    });
  });

  it('Vexing Puzzlebox: a mana ability that rolls; the charge counters are the result', () => {
    let g = game(['Vexing Puzzlebox']);
    const box = give(g, 'alice', 'Vexing Puzzlebox', 'battlefield');
    const r = actWithEvents(g, { type: 'activate_mana', player: 'alice', object: box, ability: 0, choice: 'G' } as Action);
    g = r.state;
    expect(g.players.alice!.pool.G).toBe(1);
    while (g.stack.length) g = act(g, { type: 'pass', player: g.priority! });
    expect(g.objects[box]!.counters.charge).toBe(rolls(r.events)[0]);
  });

  it('Bag of Tricks: the first creature card whose mana value is the result', () => {
    seeds(['Bag of Tricks'], 5, (g) => {
      const bag = give(g, 'alice', 'Bag of Tricks', 'battlefield');
      const top = onTop(g, 'alice', 'Cat', 'Bear', 'Ogre', 'Giant');
      g.players.alice!.pool.G = 5;
      const found = use(g, 'alice', bag, /Roll a d8/);
      let s = found;
      const events: GameEvent[] = [];
      while (s.stack.length) {
        const r = actWithEvents(s, { type: 'pass', player: s.priority! });
        events.push(...r.events);
        s = r.state;
      }
      const values: Record<string, number> = { Cat: 1, Bear: 2, Ogre: 3, Giant: 5 };
      const roll = rolls(events)[0]!;
      const at = top.map((id) => values[s.cards[s.objects[id]!.card]!.name]!).indexOf(roll);
      expect(top.map((id) => zone(s, id) === 'battlefield')).toEqual(top.map((_, i) => i === at));
    });
  });
});
